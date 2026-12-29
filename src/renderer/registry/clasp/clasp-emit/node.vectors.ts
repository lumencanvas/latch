/** Stories on a scripted relay (tests/helpers/claspStory.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, relay } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay', address: '/event' }
const on = (t: number, net: Parameters<typeof at>[1], inputs: Record<string, unknown>, controls: Record<string, unknown> = {}) =>
  at(t, net, inputs, { ...C, ...controls })

export default defineVectors({
  net: [
    // The timestamp is the relay's clock: the WELCOME set the offset.
    [
      on(1, [relay(), accept(0)], { payload: { hit: 1 }, trigger: true }),
      on(1.1, [], { payload: { hit: 1 }, trigger: true }),
      on(1.2, [], { trigger: false }),
      on(1.3, [], { trigger: true }),
      on(1.4, [], { payload: 'x'.repeat(70000), trigger: false }),
      on(1.5, [], { payload: 'x'.repeat(70000), trigger: true }),
    ],
    [on(1, [], { trigger: true }, { connectionId: '' }), on(1.1, [relay()], { trigger: true }, { connectionId: 'nowhere' })],
  ],
})
