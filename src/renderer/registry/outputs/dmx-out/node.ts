import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { holdEngineAwake } from '@/services/engineAwake'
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

type Port = WebSerialPort & { setSignals?(signals: { break?: boolean }): Promise<void> }

/** The port each node chose this session (resourceKey → port), kept across Stop and Play. */
const chosen = new Map<string, Port>()
/** Ports still closing (Stop's blackout, then close): a reopen waits for these. */
const closing = new Map<Port, Promise<void>>()

const RETRY_MS = 2000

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
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** One frame on the wire: Open DMX makes its own break first (the Pro widgets make theirs). */
async function writeFrame(port: Port, writer: WritableStreamDefaultWriter<Uint8Array>, kind: DmxInterface, universe: Uint8Array): Promise<void> {
  if (kind === 'open-dmx') {
    if (!port.setSignals) throw new Error("This browser can't send a serial break, which Open DMX needs")
    await port.setSignals({ break: true })
    await sleep(1)
    await port.setSignals({ break: false })
  }
  await writer.write(frameFor(kind, universe))
}

/** Close the port: a blackout frame first when asked, then release and close. Never throws. */
function shut(st: DmxState, blackout: boolean): void {
  const { port, writer, kind } = st
  st.port = null
  st.writer = null
  st.awake?.()
  st.awake = null
  if (!port) return
  const done = (async () => {
    if (writer) {
      if (blackout) await writeFrame(port, writer, kind, new Uint8Array(CHANNELS)).catch(() => {})
      try {
        writer.releaseLock()
      } catch {
        /* already released */
      }
    }
    await port.close().catch(() => {})
  })()
  closing.set(port, done)
  void done.finally(() => {
    if (closing.get(port) === done) closing.delete(port)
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
  }
}

async function open(nodeId: string, st: DmxState, port: Port): Promise<void> {
  st.opening = true
  try {
    await closing.get(port)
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
    const release = await holdEngineAwake('DMX Out')
    if (st.writer && dmxState.get(nodeId) === st) st.awake = release
    else release()
  } catch (e) {
    st.error = `Couldn't open the interface: ${e instanceof Error ? e.message : String(e)}`
    st.retryAt = performance.now() + RETRY_MS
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
    { id: 'address', type: 'number', label: 'Start address', default: 1, props: { min: 1, max: 512, step: 1 } },
    { id: 'range', type: 'select', label: 'Levels', default: '255', props: { options: [{ value: '255', label: '0–255' }, { value: '1', label: '0–1' }] } },
    { id: 'rate', type: 'number', label: 'Frames per second', default: 40, props: { min: 1, max: 44, step: 1 } },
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

  const serial = typeof navigator !== 'undefined' ? (navigator as Navigator & { serial?: WebSerial }).serial : undefined
  const key = resourceKey(ctx.nodeId)
  const port = key ? chosen.get(key) : undefined
  if (st.port && st.port !== port) shut(st, false) // another interface chosen
  const now = performance.now()

  if (!serial) st.error = 'This browser has no Web Serial: use Chrome or Edge, or the desktop app'
  else if (!port) st.error = 'Choose the interface (Choose interface…)'
  else if (!st.port && !st.opening && now >= st.retryAt) void open(ctx.nodeId, st, port)

  const rate = Math.max(1, Math.min(44, Number(ctx.controls.get('rate')) || 40))
  if (st.port && st.writer && !st.busy && now - st.last >= 1000 / rate) {
    st.busy = true
    st.last = now
    const { port: p, writer } = st
    void writeFrame(p, writer, st.kind, st.universe)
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
      const serial = typeof navigator !== 'undefined' ? (navigator as Navigator & { serial?: WebSerial }).serial : undefined
      if (!serial) return 'This browser has no Web Serial: use Chrome or Edge, or the desktop app'
      const key = await resourceKeyAsync(nodeId)
      if (!key) return "Couldn't tell which flow this node is in"
      for (const k of [...chosen.keys()]) if (!resourceAlive(k)) chosen.delete(k)
      try {
        const port = (await serial.requestPort()) as Port
        chosen.set(key, port)
        const { usbVendorId: v, usbProductId: p } = port.getInfo()
        return v !== undefined ? `Chose USB ${hex(v)}:${hex(p ?? 0)}` : 'Chose the interface'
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
