/** Stories on a scripted relay (tests/helpers/claspStory.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, relay } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay', address: '/param' }
const on = (t: number, net: Parameters<typeof at>[1], inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) =>
  at(t, net, inputs, { ...C, ...controls })

export default defineVectors({
  net: [
    [
      on(1, [relay(), accept(0)], { value: 0.5, trigger: true }),
      on(1.1, [], { value: 0.5, trigger: true }),
      on(1.2, [], { value: { a: [1, 'b'] }, trigger: 1 }),
      on(1.3, [], { trigger: true }),
      on(1.4, [], { value: null, trigger: true, address: '/wired' }),
      on(1.5, [], { value: 'x'.repeat(70000), trigger: true }),
      on(1.6, [], { value: 'off', trigger: false }),
    ],
    [on(1, [], { value: 1, trigger: true }, { connectionId: '' }), on(1.1, [relay()], { value: 1, trigger: true }, { connectionId: 'nowhere' })],
  ],
})
