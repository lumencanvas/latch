/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), whose Audio Code worklet compiles what it's sent and
 * runs it every 128 samples as the clock moves on, posting back what it compiled to and threw.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; remove?: string[]; dt?: number; stop?: boolean }

const mic = { $audio: 'mic' }

/** Frames `dt` apart (0.1 s unless one says); controls carry on until a frame changes or removes them. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 1
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    for (const k of f.remove ?? []) delete now[k]
    const dt = f.dt ?? 0.1
    t = Math.round((t + dt) * 1e6) / 1e6
    return { inputs: { audio: mic, ...f.inputs }, controls: now, stop: f.stop, dt, t }
  })
}

const wait = (n: number): Frame[] => Array.from({ length: n }, () => ({}))

const gain = 'function process(input, output, params) {\n  for (let ch = 0; ch < 2; ch++) for (let i = 0; i < 128; i++) output[ch][i] = input[ch][i] * params.p1\n}'
/** Throws once the audio clock passes `at` seconds (a little after it's sent: it runs clean first). */
const throwsAt = (at: number, what: string) => `function process(input, output, params) {\n  if (params.time > ${at}) ${what}\n}`

export default defineVectors({
  net: [
    // The starter, then: P1–P4 wired, typed, not numbers, unchanged (not set again); code that
    // doesn't compile, that defines no process, a number for code; code that throws as it runs
    // (an Error, a string, a TypeError), stopping until the code changes, and an edit landing with
    // a throw's report; empty code (stops it, nothing to report); the input swapped, not audio,
    // unplugged; Stop and on again.
    story({}, [
      ...wait(3),
      { inputs: { p1: 0.5 }, controls: { p2: 0.25 } },
      { inputs: { p1: 0.5, p3: 'abc' }, controls: { p2: 0.25, p4: '0.75' } },
      { inputs: { p1: null, p3: NaN }, controls: { p2: 0.25, p4: Infinity } },
      { controls: { code: gain } },
      ...wait(2),
      { controls: { code: 'function process(input, output, params) {' } },
      ...wait(2),
      { controls: { code: 'const x = 1' } },
      ...wait(2),
      { controls: { code: 42 } },
      ...wait(2),
      { controls: { code: throwsAt(3.05, "throw new Error('too loud')") } },
      ...wait(4),
      // Edited in the frame its throw is reported: the edit clears it.
      { controls: { code: throwsAt(3.55, "throw 'plain'") } },
      ...wait(1),
      { controls: { code: throwsAt(3.75, 'params.state.missing.x = 1') } },
      ...wait(3),
      { controls: { code: '' } },
      ...wait(2),
      { inputs: { audio: { $audio: 'synth' } } },
      { inputs: { audio: 'A' } },
      { inputs: { audio: null } },
      { controls: { code: gain }, stop: true },
      ...wait(3),
    ]),
    // Imported from a file and not yet reviewed: its code never sent, the warning shown; enabled
    // (the flag removed), its code sent and run; a syntax error left over from before Stop shown
    // again after it.
    story({ _codeDisabled: true, code: gain }, [
      ...wait(3),
      { inputs: { p1: 1 } },
      { remove: ['_codeDisabled'] },
      ...wait(2),
      { controls: { code: 'function process(' } },
      ...wait(2),
      { stop: true },
      ...wait(3),
    ]),
  ],
})
