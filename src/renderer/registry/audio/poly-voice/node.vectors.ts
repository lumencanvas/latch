/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), as Bellows Instrument's are. A chord on one voice.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; t?: number }

/** Frames 0.1 s apart from 1 s (unless one says its time), controls carried over, wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = f.t ?? Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop, t }
  })
}

const chord = (notes: unknown, velocity?: number) => ({ inputs: { trigger: true, notes, ...(velocity === undefined ? {} : { velocity }) } })
const rest = (notes: unknown = [60, 64, 67]) => ({ inputs: { trigger: false, notes } })

export default defineVectors({
  net: [
    // A preset's chords on the trigger: what isn't a note is dropped, the rest rounded into 0–127;
    // an empty chord or no list plays nothing; velocity 0–1 and 0–127.
    story({ preset: 'kalimba' }, [
      chord([60, 64, 67]),
      rest(),
      chord([59.6, 200, -5, '64', NaN, null, Infinity, 71.4], 0.5),
      rest(),
      chord([], 127),
      chord('60,64,67'),
      chord({ 0: 60 }),
      chord([48, 55, 60, 64, 67, 72], 300),
      rest(),
    ]),
    // The gate holds the chord it rose with (once the kernel is up); a new chord while it's high
    // waits for the next rise; low lets every note go. A gate rising with no notes holds nothing.
    // A Send Level is ignored: the sound goes only down the wire.
    story({ preset: '', engine: 'additive', sendLevel: 0.5 }, [
      { inputs: { gate: false, notes: [57, 60, 64] } },
      { inputs: { gate: true, notes: [57, 60, 64] } },
      { inputs: { gate: true, notes: [57, 60, 64] } },
      { inputs: { gate: true, notes: [55, 59, 62] } },
      { inputs: { gate: false, notes: [55, 59, 62] } },
      { inputs: { gate: true, notes: [] } },
      { inputs: { gate: true, notes: [50, 53] } },
      { inputs: { gate: false, notes: [50, 53] } },
      { inputs: { gate: true, notes: [62, 65, 69], velocity: 0.2 }, controls: { p_additive_morph: 0.8 } },
      { inputs: { gate: false, notes: [62, 65, 69] }, controls: { engine: 'fm' } },
    ]),
    // Unwired it goes to the silent output; Stop and Play boots a second kernel; a held chord
    // across an engine swap.
    story({ preset: 'cello' }, [
      chord([48, 52]),
      { ...rest([48, 52]), wired: [] },
      { ...chord([50, 53]), wired: [] },
      { ...chord([52, 55]), stop: true },
      rest([52, 55]),
      { inputs: { gate: true, notes: [40, 47] }, controls: { preset: '', engine: 'va' } },
      { inputs: { gate: true, notes: [40, 47] }, controls: { engine: 'pluck' } },
      { inputs: { gate: false, notes: [40, 47] } },
    ]),
  ],
})
