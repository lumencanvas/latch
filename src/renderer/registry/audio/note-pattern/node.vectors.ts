/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): stepped
 * through patterns that reach each part of the mini-notation (utils/patternParser.ts), and the
 * texts it refuses.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown> }

/** Frames 0.1 s apart, controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  return frames.map((f, i) => {
    now = { ...now, ...f.controls }
    return { inputs: f.inputs ?? {}, controls: now, t: 1 + i * 0.1 }
  })
}

/** `n` steps: the Step input high then low, each pair one step. */
const steps = (n: number, extra: Frame = {}): Frame[] =>
  Array.from({ length: n }, () => [
    { ...extra, inputs: { ...extra.inputs, step: true } },
    { ...extra, inputs: { ...extra.inputs, step: false } },
  ]).flat()

/** Each text set, then stepped twice: what it parses to (or its error) and where it starts. */
const texts = (list: unknown[]): Frame[] => list.flatMap((pattern) => [{ controls: { pattern } }, ...steps(2)])

export default defineVectors({
  sequences: [
    // The parser's refusals, each with its column, and texts it takes that look odd.
    story({ steps: 0 }, texts([
      '', '   ', 'c4 ]', 'c4 >', ',c4', '[c4 e4', '[c4, e4', '<c4 e4', '<>', '[]', '[c4,]', 'c4 x9', 'h4', 'c4*', 'c4*0',
      'c4*65', 'c4*1.5', 'c4/0', 'c4/x', '*c4', '?', '128', '-1', '127', '0', '-0', '60.5', '1e2', 'c4*64*64*2', 'c*64*64',
      'c4 😀', 'é', 'C4 Eb3 f#5 cs2 bf1 b-1 g9 c', 'c4 e4\tg4\ng4', 'c4 ~ ~ e4', 'x'.repeat(2001), 'c4 '.repeat(667),
      60, null,
    ])),
    // The default melody stepped through two cycles; a reset goes back to the start.
    story({ pattern: 'c4 e4 g4 [c5 b4]' }, [...steps(18), { inputs: { reset: true } }, ...steps(3, { inputs: { reset: true } }), ...steps(2)]),
    // Chords, rests, repeats and stretches: steps worked out, a chord's notes, the duration of a
    // stretched note, and the cycle each lands in.
    story({ pattern: '[c4,e4,g4] ~ c4*3 e4/2' }, steps(14)),
    story({ pattern: '<c4 <e4 g4> [a4 b4]> c5/3 [c4 d4 e4]*2' }, steps(30)),
    story({ pattern: '[c4 e4, g4 a4 b4] <c5 ~>' }, steps(14)),
    // `?` draws only for marked notes, against the chance (held to 0–1).
    story({ pattern: 'c4? e4 [g4?, b4?] c5', chance: 0.5 }, [...steps(8), ...steps(4, { controls: { chance: 2 } }), ...steps(4, { controls: { chance: -1 } })]),
    // Steps fixed (rounded, at most 64; 0 or less, or not a number, works it out again).
    story({ pattern: 'c4 e4 g4', steps: 4.4 }, [...steps(6), ...steps(3, { controls: { steps: 100 } }), ...steps(3, { controls: { steps: -2 } }), ...steps(3, { controls: { steps: 'x' } })]),
    // A mistake keeps the last good pattern playing (and its cycle's events); a new good one
    // takes over mid-cycle; the wired text replaces the control's.
    story({ pattern: 'c4 d4 e4 f4' }, [
      ...steps(2),
      { controls: { pattern: 'c4 d4 [' } },
      ...steps(3),
      { controls: { pattern: 'g4 a4' } },
      ...steps(3),
      ...steps(2, { inputs: { pattern: 'c5 ~ ~ ~' } }),
      ...steps(2, { inputs: { pattern: 72 } }),
    ]),
    // No step before a pattern parses: nothing plays, and steps don't count.
    story({ pattern: '' }, [...steps(2), { controls: { pattern: 'e4' } }, ...steps(2)]),
  ],
})
