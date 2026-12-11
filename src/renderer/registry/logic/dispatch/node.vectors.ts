/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

export default defineVectors({
  extra: [
    { inputs: { value: 0.7 }, controls: { conditions: '[{"operator":">","value":"0.5"},{"operator":"<","value":"0.9"},{"operator":"otherwise"}]', checkAll: true } },
    { inputs: { value: { a: { b: 'apple' } } }, controls: { conditions: '[{"operator":"matches regex","value":"^ap"},{"operator":"contains","value":"pl"}]', property: 'a.b', checkAll: true } },
    { inputs: { value: 'B' }, controls: { conditions: '[{"operator":"<","value":"a"},{"operator":"is type","value":"string"}]', checkAll: true } },
    { inputs: { value: [] }, controls: { conditions: '[{"operator":"is empty"},{"operator":"==","value":"0"}]', checkAll: true } },
    { inputs: { value: 1 }, controls: { conditions: '[{"operator":"==","value":true}]' } },
    { inputs: { value: 1 }, controls: { conditions: '[{"operator":"==","value":1,"type":"number"}]' } },
    { inputs: { value: { a: 1 } }, controls: { conditions: '[{"operator":"is true"}]', property: 5 } },
  ],
})
