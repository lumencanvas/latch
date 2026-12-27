/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): every chord
 * type on several roots, octaves and inversions past the clamps, the root input over the control,
 * and types the app's guard lets through to fail in bellows.
 */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

const TYPES = [
  'maj', 'min', '7', 'maj7', 'm7', 'dim', 'aug', 'sus2', 'sus4', 'dim7', 'm7b5', 'mMaj7', '6', 'm6', 'add9', 'maj9', 'm9', '9',
  '11', '13', '7b9', '7#9', '7#11', 'aug7', 'maj7#5',
  // Not a type: major. An Object.prototype name passes the guard and fails building the notes.
  'bogus', 'constructor', 'valueOf',
]

export default defineVectors({
  prepare: __loadTheoryForTest,
  extra: [
    ...TYPES.flatMap((type) => ['C', 'F#', 'Bb', 'b'].map((rootPc) => ({ inputs: {}, controls: { rootPc, type, octave: 4, inversion: 0 } }))),
    ...[1, 4, 7, 0, 9, 3.6, '5', null].flatMap((octave) =>
      [-3, -2, -1, 0, 1, 2, 3, 5, -7, 1.5].map((inversion) => ({ inputs: {}, controls: { rootPc: 'A', type: '9', octave, inversion } })),
    ),
    ...[60, 61.5, 62.5, -1, 0, 127, 200, -13, '64', NaN, Infinity, null].map((root) => ({ inputs: { root, trigger: 1 }, controls: { rootPc: 'D', type: 'm7', octave: 3, inversion: 1 } })),
    // Roots the parser rejects (the root input, when there's one, isn't parsed).
    ...['H', '', 'C4', 'cb', 'E##'].flatMap((rootPc) => [{ inputs: {}, controls: { rootPc, type: 'maj' } }, { inputs: { root: 65 }, controls: { rootPc, type: 'maj' } }]),
  ],
  sequences: [
    // Built once per root, type, octave and inversion; the trigger passes through.
    steps({ rootPc: 'G', type: '7', octave: 4, inversion: 0 }, [{ trigger: 1 }, { trigger: 1 }, { trigger: 0, root: 50 }, { trigger: 1, root: 50 }, { trigger: 1 }]),
  ],
})
