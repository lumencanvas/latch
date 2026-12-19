/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, steps } from '../../../../../tests/helpers/vectorScenarios'

// What counts as a change: the value itself, or an object's JSON, compared with `!==`.
const values = [
  { value: 1 }, { value: 1 }, { value: '1' }, { value: -0 }, { value: 0 },
  { value: NaN }, { value: NaN },
  { value: [1, 2] }, { value: [1, 2] }, { value: '[1,2]' }, { value: { a: 1 } }, { value: { a: 1 } },
  { value: null }, { value: null }, {}, { value: undefined }, { value: null },
  { value: true }, { value: 'true' }, { value: { b: [null, 'x'] } },
]

export default defineVectors({
  sequences: [
    steps({ label: 'Score', logOnChange: true }, values),
    // Off (or anything falsy): every frame with a value prints.
    steps({ label: 'Every', logOnChange: false }, values),
    steps({ label: 'Zero', logOnChange: 0 }, [{ value: 2 }, { value: 2 }]),
    steps({ label: 'Text', logOnChange: 'false' }, [{ value: 2 }, { value: 2 }]),
    // Labels as a template literal makes them; a missing one is 'Log'.
    steps({ label: 7, logOnChange: true }, [{ value: 'a' }]),
    steps({ label: '', logOnChange: true }, [{ value: 'a' }]),
    steps({ label: null, logOnChange: null }, [{ value: 'a' }, { value: 'a' }]),
    steps({ logOnChange: undefined }, [{ value: 'a' }, { value: 'a' }]),
  ],
})
