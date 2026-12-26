import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { holdEngineAwake } from '@/services/engineAwake'
import { isKioskRunning } from '@/services/kiosk'
import { resourceAlive, resourceKey, resourceKeyAsync } from '@/services/flowOfNode'
import type { WebSerial, WebSerialPort } from '../../connectivity/shared'
import { CHANNELS, INTERFACES, SERIAL_OPTIONS, address, frameFor, isInterface, universeFrom, type DmxInterface } from './dmx'

/**
 * DMX Out (installations plan, 1.12.0): lights over a USB DMX interface through Web Serial, in the
 * browser and the desktop app. Channels go out as one universe at the chosen rate, again and again
 * (fixtures expect a steady stream), whether or not they changed. Stop sends a blackout first,
 * unless that's turned off.
 *
 * The interface is chosen with the node's button (a click: the browser asks). The choice is kept
 * for this node in this flow for the session, so Stop and Play reopen it without asking; after a
 * reload it's chosen again, so a flow opened from elsewhere never drives someone's lights by itself.
 */

export type Port = WebSerialPort & { setSignals?(signals: { break?: boolean }): Promise<void> }

/** The port each node chose this session (resourceKey → port), kept across Stop and Play. */
const chosen = new Map<string, Port>()

/**
 * Every open and close of a port runs in turn, so a Stop and Play while it is still opening (or
 * still sending Stop's blackout) can't collide ("already open", "open in progress").
 */
const queues = new Map<Port, Promise<unknown>>()
function onPort<T>(port: Port, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(port) ?? Promise.resolve()).catch(() => {}).then(job)
  const tail = run.catch(() => {})
  queues.set(port, tail)
  void tail.then(() => {
    if (queues.get(port) === tail) queues.delete(port)
  })
  return run
}

/** The port the node's Choose interface… button chose, for the Rust core's DMX Out. */
export function chosenPort(nodeId: string): Port | undefined {
  const key = resourceKey(nodeId)
  return key ? chosen.get(key) : undefined
}

const RETRY_MS = 2000
/** Kiosk mode: how often to look for the remembered interface while none is chosen. */
const KIOSK_LOOK_MS = 3000
/** A frame (or Stop's blackout) that hasn't gone after this long means the interface is stuck. */
const WRITE_TIMEOUT_MS = 1000
/** Open DMX's frame takes ~23 ms on the wire; faster, the next break would cut the last bytes. */
const OPEN_DMX_MAX_RATE = 30

interface DmxState {
  port: Port | null
  writer: WritableStreamDefaultWriter<Uint8Array> | null
  kind: DmxInterface
  opening: boolean
  busy: boolean
  last: number
  retryAt: number
  universe: Uint8Array
  blackoutOnStop: boolean
  error: string | null
  awake: (() => void) | null
  /** Kiosk mode: when it last looked for the remembered interface. */
  lookedAt: number
}

/** `p`, or a rejection after `ms`. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('the interface stopped answering')), ms)
  })
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}

/** A real clock for the break, which has to last real time. */
const clock = performance.now.bind(performance)

/**
 * Hold the line in break for at least `us` microseconds. A spin, not a timer: a hidden page runs
 * timers about once a second, and DMX's break is 88 µs at least, 1 s at most.
 */
export function holdBreak(us = 200): void {
  const until = clock() + us / 1000
  while (clock() < until) {
    /* spin */
  }
}

/** One frame on the wire: Open DMX makes its own break first (the Pro widgets make theirs). */
async function writeFrame(port: Port, writer: WritableStreamDefaultWriter<Uint8Array>, kind: DmxInterface, universe: Uint8Array): Promise<void> {
  if (kind === 'open-dmx') {
    if (!port.setSignals) throw new Error("This browser can't send a serial break, which Open DMX needs")
    await port.setSignals({ break: true })
    holdBreak()
    await port.setSignals({ break: false })
  }
  await writer.write(frameFor(kind, universe))
}

/**
 * Close the port: Stop's blackout first when asked, flushed (`writer.close()` waits until it has
 * gone; `port.close()` alone discards what is still queued), then close. A stuck interface is
 * aborted after a second rather than holding the port forever. Never throws.
 */
function shut(st: DmxState, blackout: boolean): void {
  const { port, writer, kind } = st
  st.port = null
  st.writer = null
  st.awake?.()
  st.awake = null
  if (!port) return
  void onPort(port, async () => {
    if (writer) {
      try {
        if (blackout) await within(writeFrame(port, writer, kind, new Uint8Array(CHANNELS)), WRITE_TIMEOUT_MS)
        await within(writer.close(), WRITE_TIMEOUT_MS)
      } catch {
        await writer.abort().catch(() => {})
      }
      try {
        writer.releaseLock()
      } catch {
        /* already released */
      }
    }
    await port.close().catch(() => {})
  })
}

export const dmxState = defineNodeState<DmxState>({
  label: 'dmx-out',
  dispose: (st) => shut(st, st.blackoutOnStop),
})

function fresh(): DmxState {
  return {
    port: null,
    writer: null,
    kind: 'enttec-pro',
    opening: false,
    busy: false,
    last: -Infinity,
    retryAt: 0,
    universe: new Uint8Array(CHANNELS),
    blackoutOnStop: true,
    error: null,
    awake: null,
    lookedAt: -Infinity,
  }
}

function serialApi(): WebSerial | undefined {
  return typeof navigator !== 'undefined' ? (navigator as Navigator & { serial?: WebSerial }).serial : undefined
}

/**
 * The same interface after it was unplugged and plugged back in: the browser may hand out a new
 * port for it. Only a port this page was already allowed, with the same USB ids, and only when
 * exactly one matches (two identical interfaces can't be told apart: choose again).
 */
async function replugged(port: Port): Promise<Port | null> {
  const { usbVendorId: v, usbProductId: p } = port.getInfo()
  if (v === undefined) return null
  const same = ((await serialApi()?.getPorts().catch(() => [])) ?? []).filter((q) => {
    const i = q.getInfo()
    return q !== port && i.usbVendorId === v && i.usbProductId === p
  }) as Port[]
  return same.length === 1 ? same[0] : null
}

/** "0403:6001" for a port's USB ids, or null. */
function usbOf(port: Port): string | null {
  const { usbVendorId: v, usbProductId: p } = port.getInfo()
  return v === undefined ? null : `${hex(v)}:${hex(p ?? 0)}`
}

/**
 * Kiosk mode only (main grants the devices remembered from the chooser while it runs): reopen this
 * node's interface without a click after a restart. The allowed port with the USB ids saved when
 * it was chosen; with none saved, the only allowed port. Never one another node already uses, and
 * never a guess between two. Outside kiosk mode an interface is always chosen with a click, so a
 * flow from someone else never drives the lights by itself.
 */
async function adoptInKiosk(key: string, saved: unknown): Promise<void> {
  const ports = ((await serialApi()?.getPorts().catch(() => [])) ?? []) as Port[]
  const want = typeof saved === 'string' && /^[0-9a-f]{4}:[0-9a-f]{4}$/.test(saved) ? saved : null
  // Only the interface this node was given before: never a guess, so never a port that some other
  // node (Serial, Firmata) was given. Not one already open in this page either, nor another DMX
  // node's.
  if (!want) return // (nothing would match; said outright)
  const taken = new Set(chosen.values())
  const match = ports.filter((p) => !taken.has(p) && !p.writable && !p.readable && usbOf(p) === want)
  if (match.length === 1 && !chosen.has(key) && resourceAlive(key)) chosen.set(key, match[0])
}

async function open(nodeId: string, st: DmxState, port: Port): Promise<void> {
  st.opening = true
  try {
    await onPort(port, async () => {
      await port.open({ ...SERIAL_OPTIONS })
      // Stopped, or another port chosen, while it opened: let it go again.
      if (dmxState.get(nodeId) !== st || chosen.get(resourceKey(nodeId) ?? '') !== port || !port.writable) {
        await port.close().catch(() => {})
        return
      }
      st.port = port
      st.writer = port.writable.getWriter()
      st.error = null
      st.last = -Infinity
    })
    if (st.port !== port) return
    const release = await holdEngineAwake('DMX Out')
    if (st.port === port && dmxState.get(nodeId) === st) st.awake = release
    else release()
  } catch (e) {
    st.error = `Couldn't open the interface: ${e instanceof Error ? e.message : String(e)}`
    st.retryAt = performance.now() + RETRY_MS
    const key = resourceKey(nodeId)
    const again = key && chosen.get(key) === port ? await replugged(port) : null
    if (again && key) chosen.set(key, again)
  } finally {
    st.opening = false
  }
}

const definition: NodeDefinition = {
  id: 'dmx-out',
  name: 'DMX Out',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['connectivity'],
  description: 'Lights over a USB DMX interface (ENTTEC, DMXKing): one universe of 512 channels.',
  icon: 'lightbulb',
  platforms: ['web', 'electron'],
  requires: ['serial'],
  inputs: [
    { id: 'channels', type: 'array', label: 'Channels', description: 'Levels from Start address on, or a whole universe from DMX Fixture' },
    { id: 'blackout', type: 'boolean', label: 'Blackout', description: 'While on, every channel is 0' },
  ],
  outputs: [
    { id: 'connected', type: 'boolean', label: 'Connected' },
    { id: 'universe', type: 'array', label: 'Universe', description: 'The 512 levels being sent' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'interface', type: 'select', label: 'Interface', default: 'enttec-pro', props: { options: INTERFACES } },
    { id: 'address', type: 'number', label: 'Start Address', default: 1, props: { min: 1, max: 512, step: 1 } },
    { id: 'range', type: 'select', label: 'Levels', default: '255', props: { options: [{ value: '255', label: '0–255' }, { value: '1', label: '0–1' }] } },
    { id: 'rate', type: 'number', label: 'Frames per Second', default: 40, props: { min: 1, max: 44, step: 1 }, description: 'Up to 44; Open DMX sends at most 30' },
    { id: 'blackoutOnStop', type: 'toggle', label: 'Blackout on Stop', default: true },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'choose', label: 'Choose interface…' }] },
      { widgets: [{ type: 'select', bind: 'interface', label: 'Interface' }] },
      { widgets: [{ type: 'number', bind: 'address', label: 'Start' }, { type: 'select', bind: 'range', label: 'Levels' }] },
      { widgets: [{ type: 'number', bind: 'rate', label: 'Rate' }, { type: 'toggle', bind: 'blackoutOnStop', label: 'Blackout on Stop' }] },
      { widgets: [{ type: 'readout', bind: 'connected', source: 'output', label: 'Connected' }] },
    ],
  },
  tags: ['dmx', 'dmx512', 'lighting', 'lights', 'enttec', 'dmxking', 'fixture', 'stage', 'installation', 'serial', 'usb'],
  info: {
    overview:
      'Sends one DMX universe through a USB DMX interface: an ENTTEC DMX USB Pro or a compatible one, a DMXKing ultraDMX Pro (either port), or an ENTTEC Open DMX. Press Choose interface… once; the choice lasts until the page reloads. Levels go out at the chosen rate whether or not they change, as fixtures expect, and Stop sends a blackout.',
    tips: [
      'Wire DMX Fixture nodes in a chain (Universe to Universe) into Channels to light several fixtures by colour and dimmer instead of channel numbers.',
      'A list of numbers lands from Start address on: [255, 0, 0] at address 1 is channel 1 full, 2 and 3 off.',
      'Choose Levels 0–1 to wire sliders and LFOs straight in.',
      'Chrome and Edge have Web Serial; so does the desktop app. Safari and Firefox do not.',
    ],
    pairsWith: ['dmx-fixture', 'slider', 'lfo', 'color'],
  },
}

function executor(ctx: ExecutionContext): Map<string, unknown> {
  const out = new Map<string, unknown>()
  const st = dmxState.getOrCreate(ctx.nodeId, fresh)
  const kind = ctx.controls.get('interface')
  st.kind = isInterface(kind) ? kind : 'enttec-pro'
  st.blackoutOnStop = ctx.controls.get('blackoutOnStop') !== false
  const unit = String(ctx.controls.get('range') ?? '255') === '1'
  st.universe = ctx.inputs.get('blackout') === true
    ? new Uint8Array(CHANNELS)
    : universeFrom(ctx.inputs.get('channels'), address(ctx.controls.get('address')), unit)

  const serial = serialApi()
  const key = resourceKey(ctx.nodeId)
  const port = key ? chosen.get(key) : undefined
  if (st.port && st.port !== port) shut(st, false) // another interface chosen
  const now = performance.now()

  if (!serial) st.error = 'This browser has no Web Serial: use Chrome or Edge, or the desktop app'
  else if (!port) {
    st.error = 'Choose the interface (Choose interface…)'
    if (key && isKioskRunning() && now - st.lookedAt >= KIOSK_LOOK_MS) {
      st.lookedAt = now
      void adoptInKiosk(key, ctx.controls.get('usb'))
    }
  }
  else if (!st.port && !st.opening && now >= st.retryAt) void open(ctx.nodeId, st, port)

  const rate = Math.max(1, Math.min(st.kind === 'open-dmx' ? OPEN_DMX_MAX_RATE : 44, Number(ctx.controls.get('rate')) || 40))
  const interval = 1000 / rate
  if (st.port && st.writer && !st.busy && now - st.last >= interval) {
    st.busy = true
    // The schedule moves on by the interval, not to now: frames at 60 Hz ticks then average the
    // rate asked for (stepping to now sent every second tick, 30 fps, for any rate over 30).
    st.last = st.last === -Infinity ? now : Math.max(st.last + interval, now - interval)
    const { port: p, writer } = st
    void within(writeFrame(p, writer, st.kind, st.universe), WRITE_TIMEOUT_MS)
      .catch((e) => {
        // Unplugged, or the device failed: close, and try again shortly.
        if (st.port !== p) return
        st.error = `The interface stopped: ${e instanceof Error ? e.message : String(e)}`
        shut(st, false)
        st.retryAt = performance.now() + RETRY_MS
      })
      .finally(() => {
        st.busy = false
      })
  }

  out.set('connected', !!st.writer)
  out.set('universe', Array.from(st.universe))
  out.set('error', st.writer ? null : st.error)
  return out
}

export default defineNode({
  definition,
  executor,
  actions: {
    choose: async (nodeId) => {
      const serial = serialApi()
      if (!serial) return 'This browser has no Web Serial: use Chrome or Edge, or the desktop app'
      const key = await resourceKeyAsync(nodeId)
      if (!key) return "Couldn't tell which flow this node is in"
      for (const k of [...chosen.keys()]) if (!resourceAlive(k)) chosen.delete(k)
      try {
        const port = (await serial.requestPort()) as Port
        chosen.set(key, port)
        const usb = usbOf(port)
        // Saved with the node, so kiosk mode can find this interface again after a restart.
        if (usb) {
          try {
            const { useFlowsStore } = await import('@/stores/flows')
            useFlowsStore().updateNodeData(nodeId, { usb })
          } catch {
            /* kept for this session regardless */
          }
        }
        return usb ? `Chose USB ${usb}` : 'Chose the interface'
      } catch {
        return 'No interface chosen'
      }
    },
  },
})

const hex = (n: number) => n.toString(16).padStart(4, '0')

/** Tests only. */
export function __chooseForTest(key: string, port: unknown): void {
  chosen.set(key, port as Port)
}

/** Tests only. */
export function __forgetChosenForTest(): void {
  chosen.clear()
}
