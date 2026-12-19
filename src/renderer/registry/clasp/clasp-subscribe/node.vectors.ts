/**
 * Stories on a scripted relay (tests/helpers/claspStory.ts), recorded by
 * tests/unit/vectors/net.test.ts for the native replay.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, drop, hangUp, ping, publish, refuse, relay, set, snapshot } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay', pattern: '/a/**', deliver: 'latest' }
const on = (t: number, net: Parameters<typeof at>[1] = [], controls: Record<string, unknown> = {}) => at(t, net, {}, { ...C, ...controls })

export default defineVectors({
  net: [
    // Subscribed once welcomed; only matching addresses arrive; a PING is answered; a snapshot
    // fills in; the relay drops, and a second later the connection dials again and resubscribes.
    [
      on(1, [relay(), accept(0)]),
      on(1.1, [set(0, '/a/x', 1), set(0, '/b', 2)]),
      on(1.2, [publish(0, '/a/e', { k: 1 }), ping(0)]),
      on(1.3, [snapshot(0, [['/a/s', 'v'], ['/z', 0]])]),
      on(1.4, [...drop(0), accept(1)]),
      on(1.5),
      on(2.5),
      on(2.6, [set(1, '/a/x', 3)]),
      on(2.7),
    ],
    // Every message delivered; one wildcard segment; the pattern changes (unsubscribe, subscribe).
    [
      on(1, [relay(), accept(0)], { deliver: 'all', pattern: '/a/*' }),
      on(1.1, [set(0, '/a/1', 1), set(0, '/a/2', 2), set(0, '/a/1/deep', 3)], { deliver: 'all', pattern: '/a/*' }),
      on(1.2, [set(0, '/b/1', 4)], { deliver: 'all', pattern: '/b/*' }),
      on(1.3, [set(0, '/b/1', 5), set(0, '/a/1', 6)], { deliver: 'all', pattern: '/b/*' }),
    ],
    // A pattern that isn't a valid expression once rewritten: subscribing works, matching throws,
    // and nothing after it in the message is heard.
    [
      on(1, [relay(), accept(0)], { pattern: '/a(' }),
      on(1.1, [set(0, '/a(', 1)], { pattern: '/a(' }),
      on(1.2, [set(0, '/x', 2)], { pattern: '/**' }),
    ],
    // Refused, then reconnected after the delay; closed before WELCOME; no connection; an unknown one.
    [on(1, [relay(), refuse(0), accept(1)]), on(1.5), on(2.1), on(2.2, [set(1, '/a/q', 'q')])],
    [on(1, [relay(), hangUp(0)]), on(1.1)],
    [on(1, [], { connectionId: '' }), on(1.1, [], { connectionId: 'nowhere' })],
    // Deliveries before the frame that reads them are kept (latest only).
    [on(1, [relay(), accept(0)]), on(1.1, [set(0, '/a/1', 1)]), on(1.2, [set(0, '/a/2', 2), set(0, '/a/3', 3)])],
  ],
})
