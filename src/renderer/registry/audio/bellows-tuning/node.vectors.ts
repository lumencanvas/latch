/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): each kind
 * of tuning with notes through it (whole, fractional, far out of range), the settings clamped, and
 * the Scala files bellowsjs refuses, each with its message. No kernel runs here, so nothing is
 * applied: the flows that play through a tuning (rule-110-garden) check that.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

const NOTES = [69, 60, 61, 60.5, 0, -13, 127, 200, 1e6, 1e17, -0.25, NaN]
const each = (controls: Record<string, unknown>): Step[] => NOTES.map((note) => ({ inputs: { note }, controls }))

const SCL = '! example.scl\n!\n Pythagorean-ish  \n 5\n!\n 9/8\n 81/64\n\n 701.955 cents\n 27/16\n 2/1\n'
const scala = (scl: string) => ({ mode: 'scala', root: 'D', scl })

export default defineVectors({
  prepare: __loadTheoryForTest,
  sequences: [
    // Equal divisions: notes per octave rounded and held to 5–72, the reference to 380–480 Hz.
    [
      ...each({ mode: 'edo', edo: 19 }),
      ...each({ mode: 'edo', edo: 5, reference: 432 }),
      ...each({ mode: 'edo', edo: 4.6, reference: 300 }),
      ...each({ mode: 'edo', edo: 100, reference: 500 }),
      ...each({ mode: 'edo', edo: 'x', reference: 'y' }),
      ...each({ mode: 'other', edo: 24 }),
      ...each({ mode: '12', reference: 442 }),
    ],
    // Just intonation on each root (an unknown one is C).
    [...each({ mode: 'ji', root: 'C' }), ...each({ mode: 'ji', root: 'F#' }), ...each({ mode: 'ji', root: 'H', reference: 415 })],
    // A Scala file: comments, blanks, cents and ratios, its description the name; an empty
    // description names it "Scala tuning"; the same text again isn't parsed again.
    [
      ...each(scala(SCL)),
      ...each(scala(SCL)),
      ...each(scala('!\n\n 3\n 100.\n +.5e0x\n 2/1\n')),
      ...each(scala('\n 3\n 200.0\n 5/4\n 1200.0\n')),
      ...each(scala('\n 2\n 0x10\n 2\n')),
    ],
    // What bellowsjs refuses, each with its message, the last good name kept.
    [
        '',
        '   \n  ',
        '! only a comment',
        'desc',
        'desc\n x',
        'desc\n -1',
        'desc\n 1.5',
        'desc\n 0x3\n 1/1\n 3/2\n 2/1\n',
        'desc\n 2e0\n 3/2\n 2/1\n',
        'desc\n 0',
        'desc\n 5000000000',
        'desc\n 3\n 3/2',
        'desc\n 2\n 1.2.3\n 2/1',
        'desc\n 2\n abc\n 2/1',
        'desc\n 2\n 0/5\n 2/1',
        'desc\n 2\n 5/0\n 2/1',
        'desc\n 2\n 3/2\n -100.0',
        'desc\n 2\n 3/2\n 0/1',
        `desc\n 2\n 1${'0'.repeat(400)}.0\n 2/1`,
        `desc\n 2\n 3/2\n 1${'0'.repeat(400)}.0`,
        'desc\r\n 2\r\n 3/2\r\n 2/1\r\n',
        'desc\n 1\n 2/1 trailing words',
    ].map((scl): Step => ({ inputs: { note: 64 }, controls: scala(scl) })),
  ],
})
