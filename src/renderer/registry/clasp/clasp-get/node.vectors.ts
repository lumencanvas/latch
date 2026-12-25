/** Stories on a scripted relay (tests/helpers/claspStory.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, acceptCorrelated, at, drop, error, relay, set, snapshot } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay', address: '/p' }
const on = (t: number, net: Parameters<typeof at>[1] = [], trigger = false, controls: Record<string, unknown> = {}) =>
  at(t, net, { trigger }, { ...C, ...controls })

export default defineVectors({
  net: [
    // Asked on the rising edge; the snapshot answers (and caches it); a cached value is read at once.
    [on(1, [relay(), accept(0)]), on(1.1, [], true), on(1.2, [], true), on(1.3, [snapshot(0, [['/p', 42]])]), on(1.4), on(1.5, [], true)],
    // No answer: five seconds later, "Timeout"; a SET for the address then fills the cache.
    [on(1, [relay(), accept(0)], true), on(1.1), on(5.9), on(6.1), on(6.2, [set(0, '/p', 'late')])],
    // Asked twice: the one answer ends both.
    [on(1, [relay(), accept(0)], true), on(1.1), on(1.2, [], true), on(1.3, [snapshot(0, [['/p', 'b']])]), on(6.5)],
    // The connection drops with a get waiting: the answer never applies.
    [on(1, [relay(), accept(0)], true), on(1.1, [...drop(0)]), on(1.2), on(6.5)],
    [on(1, [], true, { connectionId: '' }), on(1.1, [relay()], true, { connectionId: 'nowhere' })],
    // Nothing at the address (ERROR 201): "No value at /p" at once, not five seconds later.
    [on(1, [relay(), accept(0)], true), on(1.1, [error(0, 201, 'Address not found', { address: '/p' })]), on(1.2), on(6.5)],
    // A router that echoes GET ids: each GET carries one and is ended by the reply with it; one
    // for another address is answered with nothing; a refusal with its id ends it with the reason.
    [
      on(1, [relay(), acceptCorrelated(0)], true),
      on(1.1, [snapshot(0, [['/other', 1]], 9)]),
      on(1.2, [snapshot(0, [['/p', 'mine']], 1)]),
      on(1.3, [], false, { address: '/q' }),
      on(1.4, [], true, { address: '/q' }),
      on(1.5, [snapshot(0, [['/p', 'x']], 2)], false, { address: '/q' }),
      on(1.6, [], false, { address: '/r' }),
      on(1.7, [], true, { address: '/r' }),
      on(1.8, [error(0, 301, 'Not allowed', { correlationId: 3 })], false, { address: '/r' }),
      on(1.9, [], false, { address: '/r' }),
    ],
  ],
})
