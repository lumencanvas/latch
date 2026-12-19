/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), where the real bellowsjs main thread and
 * bellows-voice's Singer post their kernel messages and LATCH's graph is logged. The voice's plugin
 * and the pronouncing dictionary load in the first frame's settle, so a first-frame line waits for
 * them and goes out as they land.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; t?: number; before?: Step['before'] }

/** Frames 0.1 s apart from 1 s (unless one says its time), controls carried over, wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = f.t ?? Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop, t, before: f.before }
  })
}

const sing = (inputs: Record<string, unknown> = {}) => ({ inputs: { trigger: true, ...inputs } })
const idle = (n: number, f: Frame = {}): Frame[] => Array.from({ length: n }, () => f)
/** A Bellows Tuning run first in the frame, on these controls. */
const tuned = (controls: Record<string, unknown>) => ({ before: { node: 'bellows-tuning', controls } })

export default defineVectors({
  net: [
    // A tune looped to fit the words, sung as the voice loads and heard out to Done; as written,
    // the extra words dropped; a made-up melody in D dorian (stopping the last line); Stop halfway.
    story({ bpm: 240, lyrics: 'twinkle twinkle little star', notes: 'C4 C4 G4 G4 A4 A4 G4:2' }, [
      sing(), ...idle(22),
      { ...sing(), controls: { melodyMode: 'fixed', lyrics: 'twinkle twinkle little star how I wonder what you are' } }, ...idle(4),
      { ...sing({ stop: true }), controls: { melodyMode: 'improvise', improvKey: 'D', improvScale: 'dorian', improvOctave: 3, lyrics: 'Up above the world so high, like a diamond in the sky.' } },
      ...idle(3), { inputs: { stop: true } }, ...idle(2),
    ]),
    // A wired melody: a list of numbers, names, rests and { note, beats }; text with beats, commas,
    // rests and junk; one number; nothing to sing (no notes, no words); rests only, looped and
    // improvised over (each after a Stop, so none waits behind the last); half notes; a bass in
    // another accent, through a Bellows Tuning's 19-EDO once the kernel is up.
    story({ voice: 'bass', accent: 'irish', noteLength: 2, bpm: 300 }, [
      { ...sing({ lyrics: 'row row row your boat', notes: [48, 'E3', null, { note: 'G3', beats: 0.5 }, { beats: 2 }, 'r', -3, 'x', 52.6, true] }), ...tuned({ mode: 'edo', edo: 19 }) },
      ...idle(5, tuned({ mode: 'edo', edo: 19 })),
      { ...sing({ lyrics: 'gently down the stream', notes: 'C3:1, D3:0.5 - E3:: F3:x  zz 55 Bb2 c#3:3' }), ...tuned({ mode: 'edo', edo: 19 }) },
      ...idle(6),
      sing({ stop: true, lyrics: 'merrily', notes: 50 }), ...idle(3),
      sing({ stop: true, lyrics: 'nothing', notes: '' }), {},
      sing({ lyrics: '  ', notes: 'C3' }), {},
      sing({ lyrics: 'life is but a dream', notes: '- r _ .' }), {},
      { ...sing({ stop: true, lyrics: 'life is but a dream', notes: '- r _ .' }), controls: { melodyMode: 'improvise', improvScale: 'blues', improvKey: 'nope' } },
      ...idle(3),
    ]),
  ],
})
