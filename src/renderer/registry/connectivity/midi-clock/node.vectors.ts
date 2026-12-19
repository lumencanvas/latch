/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const synth: NetEvent = { midiPlug: 's', name: 'Synth', kind: 'output' }
const box: NetEvent = { midiPlug: 'b', name: 'Box', kind: 'output' }
const drums: NetEvent = { midiPlug: 'd', name: 'Drums', kind: 'input' }
const daw: NetEvent = { midiPlug: 'w', name: 'DAW', kind: 'input' }

type Frame = { inputs?: Record<string, unknown>; net?: NetEvent[]; controls?: Record<string, unknown>; perfNow?: number }

/** Frames on the scripted MIDI, 100 ms apart unless a frame says when it is. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let t = 1000
  return frames.map((f) => {
    t = f.perfNow ?? t + 100
    return { inputs: f.inputs ?? {}, controls: { ...controls, ...f.controls }, net: f.net ?? [], perfNow: t }
  })
}

/** `n` messages from input `id`, `every` ms apart from `from`. */
const run = (id: string, bytes: number[], n: number, from: number, every: number): NetEvent[] =>
  Array.from({ length: n }, (_, i) => ({ midiIn: id, bytes, timeStamp: from + i * every }))

const TICK = [0xf8]
const tick120 = 60_000 / (120 * 24)

export default defineVectors({
  net: [
    // Sending: Start on Play waits for the port, ticks go out ahead with their times, beats come
    // as their times pass; BPM from the input (clamped, and a word), Stop, a restart while ticks
    // are still queued (Start goes out after them), a late frame restarting the grid.
    story({ mode: 'send', outDevice: '', bpm: 120 }, [
      {},
      { net: [synth] },
      {},
      { inputs: { bpm: 140 } },
      { inputs: { bpm: 400 } },
      { inputs: { bpm: 10, stop: 1 } },
      { inputs: { stop: 0, start: 1 } },
      { inputs: { start: 0 } },
      { inputs: { start: 1 } },
      { inputs: { start: 0 }, perfNow: 1900 },
      { perfNow: 2400 },
      { inputs: { bpm: 'fast' } },
      { inputs: { bpm: 90 } },
      { net: [{ midiUnplug: 's' }] },
      {},
      { net: [{ midiPlug: 's', name: 'Synth', kind: 'output' }] },
      { inputs: { bpm: 133.3 } },
    ]),
    // A named port, Start on Play off: nothing until Start; another device; back to following.
    story({ mode: 'send', outDevice: 'Box', bpm: 100, autoStart: false }, [
      { net: [synth] },
      { inputs: { start: true } },
      { net: [box], inputs: { start: false } },
      { inputs: { start: true } },
      { inputs: { start: false } },
      { controls: { outDevice: 'Synth' } },
      { controls: { outDevice: 'Synth', autoStart: true } },
      { controls: { mode: 'follow' } },
    ]),
    // Following: the tempo from the ticks' spacing (gaps ignored, smoothed over a beat), Start as
    // a downbeat, beats and phase, song position, Continue and Stop; another input's ticks are
    // not heard.
    story({ mode: 'follow', inDevice: 'Drums' }, [
      { net: [drums, daw] },
      { net: [...run('d', TICK, 3, 1100, tick120), { midiIn: 'd', bytes: [0xfa], timeStamp: 1170 }] },
      { net: run('d', TICK, 30, 1180, tick120) },
      { net: [...run('d', TICK, 10, 1830, 25), ...run('w', TICK, 10, 1830, 5)] },
      { net: run('d', TICK, 20, 2400, 25) },
      { net: [{ midiIn: 'd', bytes: [0xfc], timeStamp: 2950 }, { midiIn: 'd', bytes: [0xf2, 16, 0], timeStamp: 2960 }] },
      { net: [...run('d', TICK, 4, 3000, 25)] },
      { net: [{ midiIn: 'd', bytes: [0xfb], timeStamp: 3200 }, ...run('d', TICK, 7, 3210, 25)] },
      { net: [{ midiIn: 'd', bytes: [0x90, 60, 100], timeStamp: 3400 }, { midiIn: 'd', bytes: [0xf2, 0x7f, 0x7f], timeStamp: 3401 }] },
      { controls: { inDevice: '' }, net: run('w', TICK, 2, 3500, 20) },
      { controls: { inDevice: '' }, net: [{ midiIn: 'w', bytes: [0xfa], timeStamp: 3600 }, ...run('w', TICK, 25, 3610, 20)] },
      { controls: { inDevice: '' }, net: [{ midiUnplug: 'w' }] },
    ]),
    story({ mode: 'send' }, [{ net: [{ midiRefuse: 'NotAllowedError' }] }, {}, {}]),
    story({ mode: 'follow' }, [{ net: [{ midiRefuse: 'AbortError' }] }, {}]),
  ],
})
