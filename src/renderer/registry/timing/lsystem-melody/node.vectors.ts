/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): grown
 * strings clocked through, rules and mappings written loosely or wrongly, growth past the 4096
 * symbols kept, letters outside the Basic Multilingual Plane, degrees far off the scale, and
 * settings changed or rejected mid-run.
 */
import { defineVectors, timed, on } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

const base = { axiom: 'A', rules: 'A=AB, B=CA, C=B-', generations: 4, mapping: 'A=0, B=2, C=4, -=rest', root: 'C', scaleName: 'minor pentatonic', octave: 4 }

/** `n` frames, the clock rising every other one. */
const run = (n: number, controls: Record<string, unknown>, at: (f: number) => { inputs?: Record<string, unknown>; controls?: Record<string, unknown> } = () => ({})) =>
  timed(n, 0.1, controls, (f) => {
    const s = at(f)
    return { inputs: { clock: f % 2, ...s.inputs }, controls: s.controls }
  })

export default defineVectors({
  prepare: __loadTheoryForTest,
  sequences: [
    run(40, base),
    ...[0, 1, 2, 8, 9, -1, 3.5].map((generations) => run(16, { ...base, generations })),
    // Growth past what's kept: 2^8 and 4^8 symbols (cut at 4096, shown cut at 256).
    run(8, { ...base, rules: 'A=AA', generations: 8 }),
    run(8, { ...base, rules: 'A=AABA, B=BA', generations: 8 }),
    // Rules written loosely: spaces, empty right sides, a key twice, a two-letter key (ignored),
    // no '=', a newline inside a right side (that part doesn't match), punctuation and digits.
    ...[
      ' A = A B ,B= , C =B- ', 'A=AB, A=BA', 'AB=C, A=B, B=A', 'A, B=AB', 'A=A\nB, B=AB', 'A=AB,,, B=A',
      '1=12, 2=A1, A=2', 'A=[B]+A, B=-', '', 'A=é🎵A, é=B',
    ].map((rules) => run(14, { ...base, rules, mapping: 'A=0, B=2, 1=4, 2=5, é=3, -=rest, +=rest' })),
    // Mappings: rest any case, fractions rounded, negatives, hex, exponents, words (ignored),
    // a degree far off the scale (no note), and nothing mapped at all.
    ...[
      'A=0, B=REST, C=Rest', 'A=1.6, B=-2.5, C=0x3', 'A=1e1, B=-0, C=abc', 'A=1e20, B=2, C=-1e20', 'X=1', '',
      ' A =  3 , B= 4 5 , C=7',
    ].map((mapping) => run(14, { ...base, mapping })),
    // Axioms: empty, longer, with letters no rule or mapping knows, and outside the BMP.
    ...['', 'CAB', 'xyz', '🎵A🎵B', 'A'.repeat(300)].map((axiom) => run(12, { ...base, axiom, generations: axiom.length > 100 ? 0 : 3 })),
    // Scale and octave: other scales, roots, octaves past the clamp; a root bellows rejects
    // throws every frame while the step still moves.
    ...[['major', 'D', 2], ['chromatic', 'F#', 7], ['blues', 'Bb', 9], ['bogus', 'C', 0], ['constructor', 'C', 4]].map(([scaleName, root, octave]) =>
      run(12, { ...base, scaleName, root, octave }),
    ),
    run(16, base, (f) => ({ controls: f >= 5 && f < 11 ? { root: 'H' } : {} })),
    // Resets, and settings changed mid-run (a new string starts over).
    run(30, base, (f) => ({ inputs: { reset: on([9, 10, 19])(f) } })),
    run(24, base, (f) => ({ controls: f >= 11 ? { rules: 'A=BA, B=C, C=A' } : {} })),
    run(24, base, (f) => ({ controls: f >= 11 ? { root: 'E', scaleName: 'dorian', octave: 3 } : {} })),
  ],
})
