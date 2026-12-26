/** Stories on a scripted relay (tests/helpers/claspStory.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, drop, relay } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay', address: '/stream' }
const on = (t: number, net: Parameters<typeof at>[1], inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) =>
  at(t, net, inputs, { ...C, ...controls })

export default defineVectors({
  net: [
    [
      on(1, [relay(), accept(0)], { value: 0.1 }),
      on(1.1, [], { value: [1, 2, 3] }),
      on(1.2, [], {}),
      on(1.3, [], { value: 0.3 }, { enabled: false }),
      on(1.4, [], { value: null }),
      on(1.5, [], { value: 'x'.repeat(70000) }),
      on(1.6, [...drop(0)], { value: 0.6 }),
    ],
    [on(1, [], { value: 1 }, { connectionId: '' })],
  ],
})
