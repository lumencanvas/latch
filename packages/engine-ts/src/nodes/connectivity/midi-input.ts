import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import {
  bendToUnit,
  listenMidi,
  midiSupported,
  type MidiListener,
  type MidiMessage,
} from '@/services/midi/midi'
import declaration from '@/registry/connectivity/midi-input/node'

interface MidiInState {
  device: string | null
  listener: MidiListener | null
  /** Read live by the listener, so changing Channel applies at once. */
  channel: number
  note: number | null
  velocity: number
  held: Map<number, number>
  /** Notes played, and how many of them Note hit has fired for. */
  hits: number
  hitsSent: number
  cc: number | null
  ccValue: number
  bend: number
  program: number | null
  pressure: number
  lastChannel: number | null
  message: MidiMessage | null
}

const state = defineNodeState<MidiInState>({ label: 'midi-input', dispose: (st) => st.listener?.close() })

function receive(st: MidiInState, m: MidiMessage): void {
  if ('channel' in m) {
    if (st.channel >= 0 && m.channel !== st.channel) return
    st.lastChannel = m.channel
  }
  st.message = m
  switch (m.type) {
    case 'noteon':
      st.note = m.note
      st.velocity = m.velocity / 127
      st.held.set(m.note, m.velocity)
      st.hits++
      break
    case 'noteoff':
      st.held.delete(m.note)
      if (m.note === st.note) st.velocity = 0
      break
    case 'cc':
      st.cc = m.controller
      st.ccValue = m.value / 127
      break
    case 'bend': st.bend = bendToUnit(m.value); break
    case 'program': st.program = m.program; break
    case 'pressure': st.pressure = m.value / 127; break
  }
}

const executor = (ctx: ExecutionContext) => {
  const st = state.getOrCreate(ctx.nodeId, () => ({
    device: null, listener: null, channel: -1, note: null, velocity: 0, held: new Map(), hits: 0, hitsSent: 0,
    cc: null, ccValue: 0, bend: 0, program: null, pressure: 0, lastChannel: null, message: null,
  }))
  st.channel = Math.round(ctx.num('channel', -1))
  const enabled = ctx.bool('enabled', true)
  const device = enabled ? ctx.str('device', '') : null
  if (device !== st.device) {
    st.listener?.close()
    st.listener = device === null || !midiSupported() ? null : listenMidi(device, (m) => receive(st, m))
    st.device = device
    st.held.clear()
  }
  const hit = st.hits > st.hitsSent
  st.hitsSent = st.hits
  const out = new Map<string, unknown>([
    ['note', st.note],
    ['velocity', st.velocity],
    ['noteOn', st.held.size > 0],
    ['hit', hit ? TRIGGER : 0],
    ['cc', st.cc],
    ['ccValue', st.ccValue],
    ['bend', st.bend],
    ['program', st.program],
    ['pressure', st.pressure],
    ['held', [...st.held.keys()].sort((a, b) => a - b)],
    ['channel', st.lastChannel],
    ['message', st.message],
    ['connected', (st.listener?.ports ?? 0) > 0],
  ])
  if (enabled && !midiSupported()) out.set('_error', 'Web MIDI is not available in this browser (Safari has none): use Chrome, Edge, Firefox or the desktop app')
  else if (st.listener?.error) out.set('_error', st.listener.error)
  return out
}

export default defineNode({ ...declaration, executor })
