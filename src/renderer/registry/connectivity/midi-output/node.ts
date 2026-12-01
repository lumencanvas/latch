import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { encodeMidi, midiSender, midiSupported, unitToBend, type MidiSender } from '@/services/midi/midi'

interface MidiOutState {
  device: string | null
  sender: MidiSender | null
  channel: number
  /** Last trigger / gate level, for edges. */
  trig: boolean
  gate: boolean
  /** The note the gate holds down, if any, and the channel it went out on. */
  gatedNote: number | null
  gatedChannel: number
  /** What was last sent per message kind, so values go out only when they change. */
  last: Map<string, number>
}

/** Let go of a note the gate holds, on the port and channel it was played on (or it rings on the synth). */
function releaseGated(st: MidiOutState): void {
  if (st.gatedNote !== null) st.sender?.send(encodeMidi({ type: 'noteoff', channel: st.gatedChannel, note: st.gatedNote, velocity: 0 }))
  st.gatedNote = null
  st.gate = false
}

const state = defineNodeState<MidiOutState>({
  label: 'midi-output',
  dispose: (st) => {
    releaseGated(st)
    st.sender?.close()
  },
})

const NOTE = { messages: 'note' }

const definition: NodeDefinition = {
  id: 'midi-output',
  name: 'MIDI Output',
  version: '1.0.0',
  category: 'connectivity',
  alsoIn: ['outputs'],
  description: 'Plays notes and sends knobs, pitch bend and program changes to MIDI synths and software.',
  icon: 'music',
  platforms: ['web', 'electron'],
  requires: ['midi'],
  inputs: [
    { id: 'note', type: 'number', label: 'Note', description: 'MIDI note, 0–127 (60 = middle C)', when: NOTE },
    { id: 'velocity', type: 'number', label: 'Velocity', description: '0–1 (0.8 when not wired)', when: NOTE },
    { id: 'trigger', type: 'trigger', label: 'Send', description: 'Plays the note for Length; for Program, sends it now', when: { messages: { in: ['note', 'program'] } } },
    { id: 'gate', type: 'boolean', label: 'Gate', description: 'Holds the note down while on', when: NOTE },
    { id: 'value', type: 'number', label: 'Value', description: '0–1, sent when it changes', when: { messages: { in: ['cc', 'pressure'] } } },
    { id: 'bend', type: 'number', label: 'Pitch bend', description: '−1…1, sent when it changes', when: { messages: 'bend' } },
    { id: 'program', type: 'number', label: 'Program', description: '0–127, sent when it changes', when: { messages: 'program' } },
  ],
  outputs: [
    { id: 'connected', type: 'boolean', label: 'Connected', description: 'A matching device is plugged in' },
    { id: 'device', type: 'string', label: 'Sending to', description: "The device's name" },
  ],
  controls: [
    { id: 'device', type: 'select', label: 'Device', default: '', description: 'Which synth or app to send to; First MIDI output takes the first one', props: { deviceType: 'midi-output' } },
    { id: 'channel', type: 'number', label: 'Channel (0–15)', default: 0, props: { min: 0, max: 15, step: 1 } },
    {
      id: 'messages', type: 'select', label: 'Send', default: 'note', description: 'What to send',
      props: { options: [
        { value: 'note', label: 'Notes' },
        { value: 'cc', label: 'CC (knob or fader)' },
        { value: 'bend', label: 'Pitch bend' },
        { value: 'program', label: 'Program change' },
        { value: 'pressure', label: 'Aftertouch' },
      ] },
    },
    { id: 'length', type: 'number', label: 'Length (ms)', default: 100, description: 'How long Send holds a note', when: NOTE, props: { min: 1, max: 60000, step: 1 } },
    { id: 'controller', type: 'number', label: 'CC number', default: 1, description: '0–127 (1 = mod wheel, 7 = volume, 74 = brightness)', when: { messages: 'cc' }, props: { min: 0, max: 127, step: 1 } },
  ],
  tags: ['midi', 'output', 'send', 'synth', 'cc', 'notes', 'pitch bend', 'program change', 'aftertouch', 'midiout', 'noteout', 'ctlout', 'midi out chop', 'music', 'hardware'],
  info: {
    overview: 'Sends MIDI to synths, drum machines, lighting desks and other software. Notes play from Send (for Length) or are held while Gate is on; CC, pitch bend and aftertouch go out whenever their value changes; program changes when the number changes or on Send. Pick a Device, or send to the first one.',
    tips: [
      'A Step Sequencer or Euclidean into Send and a Scale Quantize into Note plays a hardware synth.',
      'An LFO into Value with Send set to CC sweeps a synth\'s filter (CC 74 on many synths).',
      'Channel is zero-based: 0 here is "Channel 1" on most hardware.',
      'Web MIDI is unavailable in Safari: use Chrome, Edge, Firefox or the desktop app.',
    ],
    pairsWith: ['midi-input', 'step-sequencer', 'scale-quantize', 'lfo', 'euclidean'],
  },
}

const b7 = (v: unknown, fallback = 0) => {
  const n = Number(v)
  return Math.max(0, Math.min(127, Math.round(Number.isFinite(n) ? n : fallback)))
}
const isHigh = (v: unknown) => v === true || (typeof v === 'number' && v > 0)

const executor = (ctx: ExecutionContext) => {
  const st = state.getOrCreate(ctx.nodeId, () => ({ device: null, sender: null, channel: 0, trig: false, gate: false, gatedNote: null, gatedChannel: 0, last: new Map() }))
  const device = ctx.str('device', '')
  if (device !== st.device) {
    releaseGated(st)
    st.sender?.close()
    st.sender = midiSupported() ? midiSender(device) : null
    st.device = device
    st.last.clear()
  }
  const out = st.sender
  const channel = Math.max(0, Math.min(15, Math.floor(ctx.num('channel', 0)) || 0))
  const messages = ctx.str('messages', 'note')
  if (st.gatedNote !== null && (channel !== st.gatedChannel || messages !== 'note')) releaseGated(st)
  st.channel = channel
  const send = (bytes: number[], at?: number) => out?.send(bytes, at) ?? false
  /** Send `key`'s value only when it changed since it was last sent (and was sent). */
  const sendChanged = (key: string, value: number, bytes: number[]) => {
    if (st.last.get(key) === value) return
    if (send(bytes)) st.last.set(key, value)
  }

  const trig = isHigh(ctx.inputs.get('trigger'))
  const rising = trig && !st.trig
  st.trig = trig

  switch (messages) {
    case 'note': {
      const noteIn = ctx.inputs.get('note')
      const note = typeof noteIn === 'number' && Number.isFinite(noteIn) ? b7(noteIn) : null
      const velocity = b7(Number(ctx.inputs.get('velocity') ?? 0.8) * 127, 100)
      if (rising && note !== null) {
        send(encodeMidi({ type: 'noteon', channel, note, velocity }))
        // Timed by the browser, so a Stop or delete can't leave it hanging.
        send(encodeMidi({ type: 'noteoff', channel, note, velocity: 0 }), performance.now() + Math.max(1, ctx.num('length', 100)))
      }
      const gate = isHigh(ctx.inputs.get('gate'))
      if (gate && note !== null && (!st.gate || note !== st.gatedNote)) {
        if (st.gatedNote !== null) send(encodeMidi({ type: 'noteoff', channel: st.gatedChannel, note: st.gatedNote, velocity: 0 }))
        send(encodeMidi({ type: 'noteon', channel, note, velocity }))
        st.gatedNote = note
        st.gatedChannel = channel
      } else if (!gate && st.gatedNote !== null) {
        releaseGated(st)
      }
      st.gate = gate
      break
    }
    case 'cc': {
      const controller = b7(ctx.num('controller', 1))
      const value = ctx.inputs.get('value')
      if (value !== undefined) {
        const v = b7(Number(value) * 127)
        sendChanged(`cc:${channel}:${controller}`, v, encodeMidi({ type: 'cc', channel, controller, value: v }))
      }
      break
    }
    case 'bend': {
      const bend = ctx.inputs.get('bend')
      if (bend !== undefined) {
        const v = unitToBend(Number(bend))
        sendChanged(`bend:${channel}`, v, encodeMidi({ type: 'bend', channel, value: v }))
      }
      break
    }
    case 'program': {
      const program = ctx.inputs.get('program')
      if (program !== undefined) {
        const p = b7(program)
        if (rising) st.last.delete(`program:${channel}`)
        sendChanged(`program:${channel}`, p, encodeMidi({ type: 'program', channel, program: p }))
      }
      break
    }
    case 'pressure': {
      const value = ctx.inputs.get('value')
      if (value !== undefined) {
        const v = b7(Number(value) * 127)
        sendChanged(`pressure:${channel}`, v, encodeMidi({ type: 'pressure', channel, value: v }))
      }
      break
    }
  }

  const result = new Map<string, unknown>([
    ['connected', !!out?.name],
    ['device', out?.name ?? ''],
  ])
  if (!midiSupported()) result.set('_error', 'Web MIDI is not available in this browser (Safari has none): use Chrome, Edge, Firefox or the desktop app')
  else if (out?.error) result.set('_error', out.error)
  return result
}

export default defineNode({ definition, executor })
