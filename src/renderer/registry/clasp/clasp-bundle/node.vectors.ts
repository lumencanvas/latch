/** Stories on a scripted relay (tests/helpers/claspStory.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, relay } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay' }
const on = (t: number, net: Parameters<typeof at>[1], inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) =>
  at(t, net, inputs, { ...C, ...controls })
const two = [{ set: ['/a', 1] }, { emit: ['/b', { x: 1 }] }]

export default defineVectors({
  net: [
    [
      on(1, [relay(), accept(0)], { messages: two, trigger: true }),
      on(1.1, [], { messages: two, trigger: true }),
      on(1.2, [], { messages: two, trigger: false }),
      on(1.3, [], { messages: two, trigger: true, at: 1_800_000_002_000_000 }),
      on(1.4, [], { messages: [], trigger: false }),
      on(1.5, [], { messages: [], trigger: true }),
      on(1.6, [], { messages: [{ nope: 1 }], trigger: false }),
      on(1.7, [], { messages: [{ nope: 1 }], trigger: true }),
      on(1.8, [], { messages: [null], trigger: false }),
      on(1.9, [], { messages: [null], trigger: true }),
      on(2.0, [], { messages: 'ab', trigger: false }),
      on(2.1, [], { messages: 'ab', trigger: true }),
      on(2.2, [], { messages: two, trigger: false }),
      on(2.3, [], { messages: two, trigger: true, at: 1.5 }),
      on(2.4, [], { messages: two, trigger: false }),
      on(2.5, [], { messages: [{ set: ['/s'] }, { emit: 'xy' }], trigger: true }),
    ],
    [on(1, [], { messages: two, trigger: true }, { connectionId: '' })],
  ],
})
