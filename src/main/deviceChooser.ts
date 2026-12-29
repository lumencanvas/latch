/**
 * Device chooser bridge (Web Bluetooth, Web Serial, WebHID, and screen capture).
 *
 * Electron has no built-in chooser UI: `navigator.bluetooth.requestDevice()`,
 * `navigator.serial.requestPort()` and `navigator.hid.requestDevice()` are cancelled
 * unless the app handles 'select-bluetooth-device' / 'select-serial-port' /
 * 'select-hid-device' and calls the callback with a device id. Silently picking the first match is wrong (it connects to whichever
 * device advertised first), so we forward the live device list to a renderer
 * chooser (ElectronDeviceChooser.vue) and wait for the user's pick or cancel.
 *
 * Protocol (main → renderer, channel 'deviceChooser:update'):
 *   { requestId, kind: 'bluetooth' | 'serial' | 'hid' | 'screen', devices: [{ id, name, detail?, thumbnail? }] }
 *   or { requestId, kind, closed: true } when the request ended on the main side.
 * Renderer → main (invoke 'deviceChooser:respond'): (requestId, deviceId | null).
 */
import { bluetoothPicked, devicePicked, type PickedDevice } from './devices'
import { desktopCapturer, session, webContents as webContentsModule, type WebContents, type WebFrameMain } from 'electron'
import { handleTrusted, isTrustedRendererUrl } from './security'

type Kind = 'bluetooth' | 'serial' | 'hid' | 'screen'

/** A Bluetooth device that gives no name: known by its id. */
const UNNAMED = 'Unnamed device'

interface ChooserDevice {
  id: string
  name: string
  detail?: string
  /** Screens and windows: a small PNG data URL of what would be shared. */
  thumbnail?: string
}

interface Pending {
  requestId: number
  kind: Kind
  webContents: WebContents
  devices: Map<string, ChooserDevice>
  /** Serial and HID: what a pick is remembered as (devices.ts). Never sent to the renderer. */
  picks: Map<string, PickedDevice>
  /** `null` cancels; each kind maps that to its own cancel value. */
  callback: (deviceId: string | null) => void
}

let nextRequestId = 1
let pending: Pending | null = null

function send(p: Pending, closed = false): void {
  if (p.webContents.isDestroyed()) return
  p.webContents.send(
    'deviceChooser:update',
    closed
      ? { requestId: p.requestId, kind: p.kind, closed: true }
      : { requestId: p.requestId, kind: p.kind, devices: [...p.devices.values()] }
  )
}

/** Resolve the active request (pick or cancel) and tell the renderer it's closed. */
function settle(deviceId: string | null): void {
  const p = pending
  if (!p) return
  pending = null
  const pick = deviceId ? p.picks.get(deviceId) : undefined
  if (pick && p.devices.has(pick.id)) devicePicked(pick)
  if (deviceId && p.kind === 'bluetooth') {
    const name = p.devices.get(deviceId)?.name
    bluetoothPicked(name && name !== UNNAMED ? name : deviceId)
  }
  try {
    p.callback(deviceId)
  } catch {
    // The underlying Chromium request may already be gone (timeout / page unload).
  }
  send(p, true)
}

/**
 * Start a request, or refresh the active one. Electron re-fires
 * 'select-bluetooth-device' as discovery finds devices (same request, new
 * callback), so an update for the same kind + WebContents keeps the request id.
 */
function upsert(
  kind: Kind,
  webContents: WebContents,
  devices: ChooserDevice[],
  callback: (id: string | null) => void,
  picks: PickedDevice[] = [],
): void {
  if (pending && (pending.kind !== kind || pending.webContents !== webContents)) settle(null)
  if (!pending) {
    pending = { requestId: nextRequestId++, kind, webContents, devices: new Map(), picks: new Map(), callback }
  }
  pending.callback = callback
  for (const d of devices) pending.devices.set(d.id, d)
  for (const p of picks) pending.picks.set(p.id, p)
  send(pending)
}

/** Bluetooth and serial cancel with an empty id. */
const emptyCancels = (callback: (id: string) => void) => (id: string | null) => callback(id ?? '')

function hex4(n: string | number | undefined): string {
  if (n === undefined || n === '') return '????'
  const v = typeof n === 'number' ? n : parseInt(String(n), 10)
  return Number.isFinite(v) ? v.toString(16).padStart(4, '0') : String(n)
}

/** Wire the chooser into a window's WebContents + session. Call once per window. */
export function attachDeviceChooser(webContents: WebContents): void {
  const ses = webContents.session
  // A reload / cross-document navigation / crash ends the page that asked.
  const cancelIfOwner = (): void => {
    if (pending?.webContents === webContents) settle(null)
  }
  webContents.on('did-navigate', cancelIfOwner)
  webContents.on('render-process-gone', cancelIfOwner)
  webContents.once('destroyed', () => {
    if (pending?.webContents === webContents) pending = null
    ses.removeListener('select-serial-port', onSelectSerial)
    ses.removeListener('serial-port-added', onSerialAdded)
    ses.removeListener('serial-port-removed', onSerialRemoved)
    ses.removeListener('select-hid-device', onSelectHid)
    ses.removeListener('hid-device-added', onHidAdded)
    ses.removeListener('hid-device-removed', onHidRemoved)
  })

  webContents.on('select-bluetooth-device', (event, deviceList, callback) => {
    event.preventDefault()
    upsert(
      'bluetooth',
      webContents,
      deviceList.map((d) => ({ id: d.deviceId, name: d.deviceName || UNNAMED, detail: d.deviceId })),
      emptyCancels(callback)
    )
  })

  const onSelectSerial = (
    event: Electron.Event,
    portList: Electron.SerialPort[],
    wc: WebContents,
    callback: (portId: string) => void
  ): void => {
    if (wc !== webContents) return
    event.preventDefault()
    upsert(
      'serial',
      webContents,
      portList.map((p) => ({
        id: p.portId,
        name: p.displayName || p.portName || 'Serial port',
        detail: [p.portName, p.vendorId ? `USB ${hex4(p.vendorId)}:${hex4(p.productId)}` : '']
          .filter(Boolean)
          .join(' · '),
      })),
      emptyCancels(callback),
      portList.map(serialPick)
    )
  }
  const onSerialAdded = (_event: Electron.Event, port: Electron.SerialPort, wc: WebContents): void => {
    if (wc !== webContents || pending?.kind !== 'serial') return
    pending.devices.set(port.portId, { id: port.portId, name: port.displayName || port.portName, detail: port.portName })
    pending.picks.set(port.portId, serialPick(port))
    send(pending)
  }
  const onSerialRemoved = (_event: Electron.Event, port: Electron.SerialPort, wc: WebContents): void => {
    if (wc !== webContents || pending?.kind !== 'serial') return
    pending.devices.delete(port.portId)
    send(pending)
  }
  ses.on('select-serial-port', onSelectSerial)
  ses.on('serial-port-added', onSerialAdded)
  ses.on('serial-port-removed', onSerialRemoved)

  // WebHID (Stream Deck and other HID devices). The session events name the asking frame.
  const ownFrame = (frame: WebFrameMain | null): boolean =>
    !!frame && webContentsModule.fromFrame(frame) === webContents
  const onSelectHid = (
    event: Electron.Event,
    details: Electron.SelectHidDeviceDetails,
    callback: (deviceId?: string | null) => void
  ): void => {
    if (!ownFrame(details.frame)) return
    event.preventDefault()
    // HID cancels with no argument (an empty string would be read as a device id).
    upsert('hid', webContents, details.deviceList.map(hidDevice), (id) => (id === null ? callback() : callback(id)), details.deviceList.map(hidPick))
  }
  const onHidAdded = (_event: Electron.Event, details: Electron.HidDeviceAddedDetails): void => {
    if (!ownFrame(details.frame) || pending?.kind !== 'hid') return
    pending.devices.set(details.device.deviceId, hidDevice(details.device))
    pending.picks.set(details.device.deviceId, hidPick(details.device))
    send(pending)
  }
  const onHidRemoved = (_event: Electron.Event, details: Electron.HidDeviceRemovedDetails): void => {
    if (!ownFrame(details.frame) || pending?.kind !== 'hid') return
    pending.devices.delete(details.device.deviceId)
    send(pending)
  }
  ses.on('select-hid-device', onSelectHid)
  ses.on('hid-device-added', onHidAdded)
  ses.on('hid-device-removed', onHidRemoved)
}

/** Electron gives serial USB ids as decimal strings. */
function decimal(v: string | undefined): number | undefined {
  const n = v ? parseInt(v, 10) : NaN
  return Number.isFinite(n) ? n : undefined
}

function serialPick(p: Electron.SerialPort): PickedDevice {
  return {
    type: 'serial',
    id: p.portId,
    vendorId: decimal(p.vendorId),
    productId: decimal(p.productId),
    serialNumber: p.serialNumber || undefined,
    name: p.displayName || p.portName || 'Serial port',
  }
}

function hidPick(d: Electron.HIDDevice): PickedDevice {
  return { type: 'hid', id: d.deviceId, vendorId: d.vendorId, productId: d.productId, serialNumber: d.serialNumber || undefined, name: d.name || 'HID device' }
}

function hidDevice(d: Electron.HIDDevice): ChooserDevice {
  return {
    id: d.deviceId,
    name: d.name || 'HID device',
    detail: [`USB ${hex4(d.vendorId)}:${hex4(d.productId)}`, d.serialNumber].filter(Boolean).join(' · '),
  }
}

/**
 * Screen capture (`getDisplayMedia`): Electron grants nothing unless the session's handler
 * names a source, so list screens and windows in the renderer chooser and share only the
 * one picked. Only our own top-level frame, during a click, may ask; anything else, or a
 * cancel, shares nothing. System audio is offered only where Electron supports it (Windows).
 */
export function installDisplayMediaPicker(): void {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const deny = () => callback({})
    const frame = request.frame
    if (!frame || frame.parent !== null || !isTrustedRendererUrl(frame.url) || !request.userGesture) return deny()
    const owner = webContentsModule.fromFrame(frame)
    if (!owner || owner.isDestroyed()) return deny()

    desktopCapturer
      .getSources({ types: ['screen', 'window'], thumbnailSize: { width: 240, height: 135 }, fetchWindowIcons: false })
      .then((sources) => {
        const byId = new Map(sources.map((src) => [src.id, src]))
        const audio = request.audioRequested && process.platform === 'win32' ? ('loopback' as const) : undefined
        upsert(
          'screen',
          owner,
          sources.map((src) => ({
            id: src.id,
            name: src.name || (src.display_id ? 'Screen' : 'Window'),
            detail: src.display_id ? 'Screen' : 'Window',
            thumbnail: src.thumbnail.isEmpty() ? undefined : src.thumbnail.toDataURL(),
          })),
          (id) => {
            const src = id === null ? undefined : byId.get(id)
            if (!src) return deny()
            callback(audio ? { video: src, audio } : { video: src })
          }
        )
      })
      .catch(deny)
  })
}

let ipcRegistered = false

export function registerDeviceChooserIpc(): void {
  if (ipcRegistered) return
  ipcRegistered = true
  handleTrusted('deviceChooser:respond', (event, requestId: unknown, deviceId: unknown) => {
    const p = pending
    if (!p || p.requestId !== requestId || p.webContents !== event.sender) return false
    if (deviceId === null) {
      settle(null)
      return true
    }
    // Only ids we actually offered can be chosen. An unknown id (e.g. the port was unplugged
    // as it was clicked) cancels rather than leaving requestPort()/requestDevice() pending
    // forever — the renderer has already closed its chooser.
    if (typeof deviceId !== 'string' || !p.devices.has(deviceId)) {
      settle(null)
      return false
    }
    settle(deviceId)
    return true
  })
}
