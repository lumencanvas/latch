/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const synth: NetEvent = { midiPlug: 's', name: 'Synth', kind: 'output' }
const box: NetEvent = { midiPlug: 'b', name: 'Box', kind: 'output' }

/** Frames on the scripted MIDI, each with its inputs, events and control changes. */
const story = (controls: Record<string, unknown>, frames: Array<{ inputs?: Record<string, unknown>; net?: NetEvent[]; controls?: Record<string, unknown>; perfNow?: number }>): Step[] =>
  frames.map((f, i) => ({ inputs: f.inputs ?? {}, controls: { ...controls, ...f.controls }, net: f.net ?? [], perfNow: f.perfNow ?? 1000 + i * 100 }))

export default defineVectors({
  net: [
    // Notes: Send plays one for Length (its note-off at a time), the gate holds one down and moves
    // with the note; nothing goes out before a port is there.
    story({ device: '', messages: 'note', channel: 3, length: 250 }, [
      { inputs: { note: 60, trigger: 1 } },
      { net: [synth], inputs: { note: 60, trigger: 0 } },
      { inputs: { note: 60, trigger: 1, velocity: 0.5 } },
      { inputs: { note: 61.6, trigger: 0, gate: true } },
      { inputs: { note: 64, gate: 1 } },
      { inputs: { note: 64, gate: 1 }, controls: { channel: 4 } },
      { inputs: { note: 64, gate: 0 } },
      { inputs: { note: 'x', trigger: 1 } },
      { inputs: { note: 200, trigger: 1, velocity: 2 }, controls: { length: 0 } },
      { inputs: { note: 10, gate: true, velocity: 'a' } },
      { inputs: { note: 10, gate: true }, controls: { messages: 'cc' } },
    ]),
    // CC, bend, program and pressure go out when they change.
    story({ device: 'Synth', channel: 0 }, [
      { net: [box, synth], controls: { messages: 'cc', controller: 74 }, inputs: { value: 0.5 } },
      { controls: { messages: 'cc', controller: 74 }, inputs: { value: 0.5 } },
      { controls: { messages: 'cc', controller: 74 }, inputs: { value: 0.75 } },
      { controls: { messages: 'cc', controller: 7 }, inputs: { value: 0.75 } },
      { controls: { messages: 'bend' }, inputs: { bend: -1 } },
      { controls: { messages: 'bend' }, inputs: { bend: 0.25 } },
      { controls: { messages: 'bend' }, inputs: { bend: 0.25 } },
      { controls: { messages: 'program' }, inputs: { program: 12.4 } },
      { controls: { messages: 'program' }, inputs: { program: 12, trigger: 1 } },
      { controls: { messages: 'program' }, inputs: { program: 12, trigger: 0 } },
      { controls: { messages: 'pressure', channel: 20 }, inputs: { value: '0.3' } },
      { controls: { messages: 'pressure', channel: -3 }, inputs: { value: 0.3 } },
    ]),
    // The port comes and goes; First MIDI output follows whichever is plugged in.
    story({ device: '', messages: 'cc', controller: 1 }, [
      { net: [box, synth], inputs: { value: 0.1 } },
      { inputs: { value: 0.2 } },
      { net: [{ midiUnplug: 'b' }], inputs: { value: 0.3 } },
      { inputs: { value: 0.4 } },
      { net: [{ midiPlug: 'b', name: 'Box', kind: 'output' }], inputs: { value: 0.5 } },
      { inputs: { value: 0.6 }, controls: { device: 'Box' } },
      { net: [{ midiUnplug: 'b' }], inputs: { value: 0.7 }, controls: { device: 'Box' } },
      { inputs: { value: 0.8 }, controls: { device: 'Box' } },
    ]),
    story({ device: '' }, [{ net: [{ midiRefuse: 'SecurityError' }] }, {}, {}]),
  ],
})
