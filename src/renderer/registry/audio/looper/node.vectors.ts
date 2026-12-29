/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), whose Looper worklet runs by render quantum as the
 * clock moves on, taking the commands posted since first and reporting where it is.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { press?: Array<'record' | 'overdub' | 'play' | 'clear'>; bar?: boolean; audio?: unknown; controls?: Record<string, unknown>; dt?: number; stop?: boolean }

const mic = { $audio: 'mic' }

/** Frames `dt` apart (0.1 s unless one says); a press is its trigger high for that frame (a rising
 * edge: the same trigger pressed again needs a frame between). */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 1
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    const dt = f.dt ?? 0.1
    t = Math.round((t + dt) * 1e6) / 1e6
    const inputs: Record<string, unknown> = { audio: 'audio' in f ? f.audio : mic }
    for (const p of f.press ?? []) inputs[p] = 1
    if (f.bar) inputs.bar = 1
    return { inputs, controls: now, stop: f.stop, dt, t }
  })
}

const wait = (n: number, f: Frame = {}): Frame[] => Array.from({ length: n }, () => f)
/** Bars every `every` frames for `n` frames, the first on the first. */
const bars = (n: number, every: number, f: Frame = {}): Frame[] => Array.from({ length: n }, (_, i) => ({ ...f, bar: i % every === 0 }))

export default defineVectors({
  net: [
    // Every trigger in every mode: Record pressed while it starts (kept, then taken); a take
    // closed into a loop; overdub on and off from Record and from Overdub; Play stops and plays
    // from the top; Clear; nothing to do when empty; Record and Play in one frame (a loop one frame
    // long); the input swapped, something not audio, unplugged; Stop and on again.
    story({}, [
      { press: ['record'] },
      ...wait(10),
      { press: ['record'] },
      ...wait(4),
      { press: ['overdub'] },
      ...wait(2),
      { press: ['record'] },
      { press: ['play'] },
      ...wait(2),
      { press: ['play'] },
      { press: ['overdub'] },
      {},
      { press: ['overdub'] },
      { press: ['play'] },
      { press: ['record'] },
      { press: ['clear'] },
      { press: ['overdub'] },
      { press: ['play'] },
      { press: ['clear'] },
      { press: ['record', 'play'] },
      ...wait(2),
      { press: ['overdub', 'clear'] },
      { audio: { $audio: 'synth' } },
      { audio: 'A' },
      { audio: null },
      { press: ['record'] },
      ...wait(3),
      { press: ['overdub'], stop: true },
      ...wait(2),
    ]),
    // A Metronome's bars every half second: the take snapped to whole bars; the tempo changing
    // (a third of a second) starts the average over; bars that stop leave takes unsnapped.
    story({}, [
      ...bars(6, 5),
      { press: ['record'], bar: false },
      ...bars(12, 5),
      { press: ['record'] },
      ...wait(3),
      { press: ['clear'] },
      ...bars(9, 3),
      { press: ['record'] },
      ...bars(7, 3),
      { press: ['record'] },
      { press: ['clear'] },
      ...wait(14),
      { press: ['record'] },
      ...wait(7),
      { press: ['record'] },
      ...wait(2),
    ]),
    // A take longer than the memory set aside closes itself; Longest Loop clamped to 1–300 s,
    // anything not a number 60, read when a looper is made (after Stop).
    story({ maxSeconds: 1 }, [
      { press: ['record'] },
      ...wait(14),
      { press: ['play'], stop: true, controls: { maxSeconds: 0.2 } },
      { press: ['record'] },
      ...wait(12),
      { stop: true, controls: { maxSeconds: 500 } },
      { stop: true, controls: { maxSeconds: 'abc' } },
      { press: ['record'], dt: 2 },
      {},
      { press: ['record'] },
      ...wait(2),
    ]),
  ],
})
