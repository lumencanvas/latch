/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), where the real bellowsjs main thread and
 * bellows-voice's Singer post their kernel messages and LATCH's graph is logged. A one-shot's
 * length is timed on `performance.now()`, the frame's time here.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; t?: number }

/** Frames 0.1 s apart from 1 s (unless one says its time), controls and inputs carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let ins: Record<string, unknown> = {}
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    ins = { ...ins, trigger: false, reset: false, ...f.inputs }
    t = f.t ?? Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: ins, controls: now, wired: f.wired ?? wired, stop: f.stop, t, perfNow: t * 1000 }
  })
}

const idle = (n: number): Frame[] => Array.from({ length: n }, () => ({}))

export default defineVectors({
  net: [
    // Lyrics, one syllable a key: a key held as the voice loads (nothing until it's up), a new note
    // while held (a new syllable, the last let go), legato (sung on, bent), let go (the coda); a
    // one-shot timed out; back to the first syllable; new words; the end of the words without loop,
    // then round to the first again with it.
    story({ lyrics: 'twin-kle lit-tle star' }, [
      { inputs: { gate: true, note: 60 } }, {}, { inputs: { note: 62 } }, {},
      { inputs: { note: 64 }, controls: { legato: true } }, { inputs: { note: 65.4, velocity: 64 } }, { inputs: { gate: false } }, {},
      { inputs: { trigger: true }, controls: { length: 0.25 } }, {}, {}, {},
      { inputs: { reset: true, trigger: true }, controls: { length: 9 } }, ...idle(2),
      { inputs: { lyrics: 'oh my darling', gate: true, note: 67 } }, { inputs: { note: 69 } }, { inputs: { gate: false } },
      { inputs: { gate: true }, controls: { loop: false } }, { inputs: { gate: false } }, { inputs: { gate: true } }, { inputs: { gate: false } },
      { inputs: { gate: true } }, { inputs: { gate: false } }, { inputs: { gate: true }, controls: { loop: true } }, {}, { stop: true }, ...idle(2),
    ]),
    // A vowel held and bent (legato), another vowel, velocity both ways; a one-shot while held;
    // the voice swapped as a key is held.
    story({ mode: 'vowel', vowel: 'i', legato: true }, [
      {}, { inputs: { gate: true, note: 57, velocity: 0.5 } }, { inputs: { note: 59 } }, { inputs: { note: 55 }, controls: { vowel: 'u' } },
      { inputs: { gate: false } }, { inputs: { gate: true, note: 48, velocity: 300 }, controls: { vowel: 'aɪ' } }, { inputs: { trigger: true } },
      {}, {}, {}, {}, {}, { controls: { voice: 'tenor' } }, { inputs: { note: 50 } }, { inputs: { gate: false } }, ...idle(2),
    ]),
  ],
})
