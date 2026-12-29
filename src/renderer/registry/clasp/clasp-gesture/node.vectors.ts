/** Stories on a scripted relay (tests/helpers/claspStory.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, drop, gesture, publish, relay } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay', pattern: '/gesture/**' }
const on = (t: number, net: Parameters<typeof at>[1] = [], controls: Record<string, unknown> = {}) => at(t, net, {}, { ...C, ...controls })

export default defineVectors({
  net: [
    [
      on(1, [relay(), accept(0)]),
      on(1.1, [gesture(0, '/gesture/pen', { x: 0.25, y: 0.5, pressure: 0.8, pointerType: 'pen' }, 'start', 7)]),
      on(1.2),
      on(1.3, [gesture(0, '/gesture/pen', { x: 0.3 }, 'move', 7), gesture(0, '/gesture/pen', { y: 'no' }, 'end', 7)]),
      // Not an object, or no payload at all; an event; outside the pattern.
      on(1.4, [publish(0, '/gesture/v', 5, 'stream'), publish(0, '/gesture/e', { x: 9 })]),
      on(1.5, [gesture(0, '/other', { x: 1 }, 'start', 1)]),
      on(1.6, [gesture(0, '/gesture/z', 0, 'start', 2)], { pattern: '/gesture/z' }),
      on(1.7, [...drop(0)]),
      on(1.8),
    ],
    [on(1, [], { connectionId: '' }), on(1.1, [relay(), accept(0)]), on(1.2, [gesture(0, '/gesture/a', { x: 1, y: 2 }, 'cancel', 3)])],
  ],
})
