/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), where the real bellowsjs main thread and
 * bellows-voice's Singer post their kernel messages and LATCH's graph is logged.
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

const play = (inputs: Record<string, unknown> = {}) => ({ inputs: { trigger: true, ...inputs } })
const idle = (n: number): Frame[] => Array.from({ length: n }, () => ({}))

export default defineVectors({
  net: [
    // A preset with hums, faster, looping: played as the voice loads, again each time it ends;
    // Stop halfway, and Play again.
    story({ preset: 'hum-bass', bpm: 200, loop: true }, [play(), ...idle(26), { inputs: { stop: true } }, ...idle(2), { stop: true }, play(), ...idle(3)]),
    // Typed patterns (accents, hums, bars), the pattern's own tempo and swing, then set and clamped;
    // repeats; a wired pattern over the preset; a blank wired one falls back; an unknown preset
    // (the later ones after a Stop, so none waits behind the long line).
    story({ preset: '', pattern: 'B t > Pf . m m:40 | K ^K', vel: 2 }, [
      play(), ...idle(4),
      { ...play(), controls: { bpm: 10, swing: 0.9, repeat: 3.4 } }, ...idle(4),
      { ...play({ stop: true, pattern: '  ' }), controls: { preset: 'psh-groove', bpm: 0, swing: -1, repeat: 1, vel: -1 } }, ...idle(3),
      play({ stop: true, pattern: 'B B ! .' }), ...idle(2),
      { ...play({ stop: true }), controls: { preset: 'nope', pattern: '  kch  ' } }, ...idle(2),
      { ...play({ stop: true }), controls: { pattern: '' } }, ...idle(1),
    ]),
  ],
})
