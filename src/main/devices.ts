import { app, session } from 'electron'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { handleTrusted, isTrustedRendererUrl } from './security'

/**
 * Remembered devices (installations plan, 1.13.0). The desktop app keeps serial and HID grants for
 * the session only, so a kiosk that restarts couldn't reopen its DMX interface or Stream Deck. The
 * serial and HID devices a person picks in the chooser are remembered here (their USB ids, never
 * a port path), listed in Settings → Kiosk where each can be forgotten, and granted again only
 * while the kiosk runs: outside it, nothing changes (no device handler is installed at all, so
 * Electron's own session-only grants apply).
 *
 * While the handler is installed it is the only authority (Electron's docs: "If this handler is
 * not defined, the default device permissions as granted through device selection … will be
 * used"), so it also grants what was picked this session.
 *
 * Play natively gives `latch` the ones picked last this session (`lastPicked`).
 */

export type DeviceKind = 'serial' | 'hid'

export interface RememberedDevice {
  type: DeviceKind
  vendorId: number
  productId: number
  serialNumber?: string
  name: string
}

/** What the chooser knows about a picked device. */
export interface PickedDevice {
  type: DeviceKind
  /** The port's or device's id this session (`portId` / `deviceId`). */
  id: string
  vendorId?: number
  productId?: number
  serialNumber?: string
  name: string
}

const MAX_REMEMBERED = 32

let remembered: RememberedDevice[] | null = null
/** Picked this session: kind + id. */
const picked = new Set<string>()
let file = ''

function storePath(): string {
  if (!file) file = join(app.getPath('userData'), 'remembered-devices.json')
  return file
}

function isDevice(v: unknown): v is RememberedDevice {
  const d = v as RememberedDevice
  return (
    !!d &&
    (d.type === 'serial' || d.type === 'hid') &&
    Number.isInteger(d.vendorId) &&
    Number.isInteger(d.productId) &&
    typeof d.name === 'string' &&
    (d.serialNumber === undefined || typeof d.serialNumber === 'string')
  )
}

export function listRemembered(): RememberedDevice[] {
  if (remembered) return remembered
  try {
    const parsed = JSON.parse(readFileSync(storePath(), 'utf8')) as unknown
    remembered = Array.isArray(parsed) ? parsed.filter(isDevice).slice(0, MAX_REMEMBERED) : []
  } catch {
    remembered = []
  }
  return remembered
}

function save(list: RememberedDevice[]): void {
  remembered = list
  try {
    mkdirSync(dirname(storePath()), { recursive: true })
    writeFileSync(storePath(), JSON.stringify(list, null, 2))
  } catch (e) {
    console.warn('[devices] could not save remembered devices:', e)
  }
}

const same = (a: { type: DeviceKind; vendorId?: number; productId?: number; serialNumber?: string }, b: RememberedDevice) =>
  a.type === b.type &&
  a.vendorId === b.vendorId &&
  a.productId === b.productId &&
  // A remembered serial number must match (two identical interfaces told apart, and a device that
  // reports none isn't taken for it). One remembered without: the USB ids alone.
  (!b.serialNumber || a.serialNumber === b.serialNumber)

/**
 * The chooser picked a device: grant it for this session, and remember it if it has USB ids (a
 * built-in port without them can't be recognised again safely).
 */
export function devicePicked(d: PickedDevice): void {
  picked.add(`${d.type}:${d.id}`)
  if (d.vendorId === undefined || d.productId === undefined) return
  const entry: RememberedDevice = {
    type: d.type,
    vendorId: d.vendorId,
    productId: d.productId,
    ...(d.serialNumber ? { serialNumber: d.serialNumber } : {}),
    name: d.name.slice(0, 120),
  }
  Object.assign(last, named(entry))
  const list = listRemembered().filter((r) => !(same(entry, r) && r.serialNumber === entry.serialNumber))
  save([entry, ...list].slice(0, MAX_REMEMBERED))
}

export function forgetRemembered(index: number): RememberedDevice[] {
  const list = listRemembered()
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return list
  save(list.filter((_, i) => i !== index))
  return listRemembered()
}

/** The hardware picked last this session, as a show's settings name it (`show.rs`). */
export interface LastPicked { serial?: string; streamDeck?: string; bluetooth?: string }
let last: LastPicked = {}

/** The chooser picked a Bluetooth device: its name, or its id if it gives none. */
export function bluetoothPicked(nameOrId: string): void {
  last.bluetooth = nameOrId
}

const ELGATO = 0x0fd9
const hex = (n: number) => n.toString(16).padStart(4, '0')

/** A device as a show's settings name it; a HID device that isn't a Stream Deck, not at all. */
function named(d: RememberedDevice): LastPicked {
  if (d.type === 'serial') return { serial: ['usb', hex(d.vendorId), hex(d.productId), d.serialNumber].filter(Boolean).join(':') }
  return d.vendorId === ELGATO ? { streamDeck: d.serialNumber ?? 'any' } : {}
}

/**
 * What Play natively gives `latch`, which has no chooser to ask with. This session's picks alone,
 * never a remembered device: a flow someone sends can't use the hardware by itself.
 */
export function lastPicked(): LastPicked {
  return { ...last }
}

/** The same from the remembered devices, the last picked of each kind: for kiosk mode alone. */
export function rememberedDevices(): LastPicked {
  // Newest first: the newest is written last.
  return Object.assign({}, ...[...listRemembered()].reverse().map(named))
}

/** Electron's serial ids are decimal strings; HID ids are numbers. */
function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? parseInt(v, 10) : NaN
  return Number.isFinite(n) ? n : undefined
}

/** The decision while the kiosk runs: our page only; this session's picks, and remembered devices. */
export function deviceAllowed(details: { deviceType: string; origin: string; device: unknown }): boolean {
  if (!isTrustedRendererUrl(details.origin)) return false
  if (details.deviceType !== 'serial' && details.deviceType !== 'hid') return false
  const type = details.deviceType
  const raw = details.device as { portId?: string; deviceId?: string; vendorId?: unknown; productId?: unknown; serialNumber?: string }
  const id = type === 'serial' ? raw.portId : raw.deviceId
  if (id && picked.has(`${type}:${id}`)) return true
  const vendorId = num(raw.vendorId)
  const productId = num(raw.productId)
  if (vendorId === undefined || productId === undefined) return false
  return listRemembered().some((r) => same({ type, vendorId, productId, serialNumber: raw.serialNumber || undefined }, r))
}

/** Grant remembered devices (kiosk on), or go back to Electron's session-only grants (off). */
export function setRememberedDevicesGranted(on: boolean): void {
  session.defaultSession.setDevicePermissionHandler(on ? deviceAllowed : null)
}

export function registerDevicesIpc(): void {
  handleTrusted('devices:list', () => listRemembered())
  handleTrusted('devices:forget', (_event, index: unknown) => forgetRemembered(Number(index)))
}

/** Tests only. */
export function resetDevicesForTest(path: string): void {
  remembered = null
  last = {}
  picked.clear()
  file = path
}
