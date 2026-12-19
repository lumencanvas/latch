/** Stories on a scripted relay (tests/helpers/claspStory.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, drop, relay, set, snapshot } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay', address: '/p' }
const on = (t: number, net: Parameters<typeof at>[1] = [], trigger = false, controls: Record<string, unknown> = {}) =>
  at(t, net, { trigger }, { ...C, ...controls })

export default defineVectors({
  net: [
    // Asked on the rising edge; the snapshot answers (and caches it); a cached value is read at once.
    [on(1, [relay(), accept(0)]), on(1.1, [], true), on(1.2, [], true), on(1.3, [snapshot(0, [['/p', 42]])]), on(1.4), on(1.5, [], true)],
    // No answer: five seconds later, "Timeout"; a SET for the address then fills the cache.
    [on(1, [relay(), accept(0)], true), on(1.1), on(5.9), on(6.1), on(6.2, [set(0, '/p', 'late')])],
    // Asked twice (the second takes over the address); the answer comes for the second.
    [on(1, [relay(), accept(0)], true), on(1.1), on(1.2, [], true), on(1.3, [snapshot(0, [['/p', 'b']])]), on(6.5)],
    // The connection drops with a get waiting: the answer never applies.
    [on(1, [relay(), accept(0)], true), on(1.1, [...drop(0)]), on(1.2), on(6.5)],
    [on(1, [], true, { connectionId: '' }), on(1.1, [relay()], true, { connectionId: 'nowhere' })],
  ],
})
