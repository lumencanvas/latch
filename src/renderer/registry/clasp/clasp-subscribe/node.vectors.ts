/**
 * Stories on a scripted relay (tests/helpers/claspStory.ts), recorded by
 * tests/unit/vectors/net.test.ts for the native replay.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, drop, hangUp, logged, ping, publish, refuse, relay, set, snapshot } from '../../../../../tests/helpers/claspStory'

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
    // Brackets in a pattern are literal (4.3 made them part of a regular expression, which threw).
    [
      on(1, [relay(), accept(0)], { pattern: '/a(' }),
      on(1.1, [set(0, '/a(', 1)], { pattern: '/a(' }),
      on(1.2, [set(0, '/x', 2)], { pattern: '/**' }),
    ],
    // Refused, then reconnected after the delay; closed before WELCOME; no connection; an unknown one.
    [on(1, [relay(), refuse(0), accept(1)]), on(1.5), on(2.1), on(2.2, [set(1, '/a/q', 'q')])],
    [on(1, [relay(), hangUp(0)]), on(1.1)],
    [on(1, [], { connectionId: '' }), on(1.1, [], { connectionId: 'nowhere' })],
    // A pattern that isn't a string: subscribing works, matching throws, nothing is heard.
    [
      on(1, [relay(), accept(0)], { pattern: 5 }),
      on(1.1, [set(0, '/5', 1), set(0, '5', 2)], { pattern: 5 }),
      on(1.2, [set(0, '/x', 3)], { pattern: '/**' }),
    ],
    // A snapshot doesn't repeat a value the subscription already has (same revision, same value);
    // a changed one is heard. Every message delivered; a frame between deliveries (a delivery is
    // on for one frame, then off for one).
    [
      on(1, [relay(), accept(0)], { deliver: 'all' }),
      on(1.1, [set(0, '/a/x', 1)], { deliver: 'all' }),
      on(1.2, [], { deliver: 'all' }),
      on(1.3, [snapshot(0, [['/a/x', 1]])], { deliver: 'all' }),
      on(1.4, [], { deliver: 'all' }),
      on(1.5, [snapshot(0, [['/a/x', { n: [1, 2] }]])], { deliver: 'all' }),
      on(1.6, [], { deliver: 'all' }),
      on(1.7, [snapshot(0, [['/a/x', { n: [1, 2] }]])], { deliver: 'all' }),
      on(1.8, [], { deliver: 'all' }),
      on(1.9, [snapshot(0, [['/a/x', 3]])], { deliver: 'all' }),
    ],
    // Patterns (each set a frame before what it hears): a /** inside matches no segments too, * an
    // empty segment, the rest is literal, one without a leading slash hears only addresses
    // without one, and a trailing /** needs the slash.
    [
      on(1, [relay(), accept(0)], { deliver: 'all', pattern: '/a/**/z' }),
      on(1.1, [set(0, '/a/z', 1), set(0, '/a/b/c/z', 2), set(0, '/a/zz', 3), set(0, '/a', 4)], { deliver: 'all', pattern: '/a/**/z' }),
      on(1.2, [], { deliver: 'all', pattern: '/q/*/r' }),
      on(1.3, [set(0, '/q//r', 5), set(0, '/q/x/r', 6), set(0, '/q/x/y/r', 7)], { deliver: 'all', pattern: '/q/*/r' }),
      on(1.4, [], { deliver: 'all', pattern: '/v.w' }),
      on(1.5, [set(0, '/v.w', 8), set(0, '/vXw', 9)], { deliver: 'all', pattern: '/v.w' }),
      on(1.6, [], { deliver: 'all', pattern: 'x/*' }),
      on(1.7, [set(0, 'x/1', 10), set(0, '/x/1', 11)], { deliver: 'all', pattern: 'x/*' }),
      on(1.8, [], { deliver: 'all', pattern: '/lights/**' }),
      on(1.9, [set(0, '/lights', 12), set(0, '/lights/1', 13)], { deliver: 'all', pattern: '/lights/**' }),
      on(2.0, [], { deliver: 'all', pattern: '/lights/**' }),
    ],
    // An event from the router's log is heard once per sequence.
    [
      on(1, [relay(), accept(0)], { deliver: 'all' }),
      on(1.1, [logged(0, 5, '/a/l', { n: 1 }), logged(0, 5, '/a/l', { n: 1 })], { deliver: 'all' }),
      on(1.2, [], { deliver: 'all' }),
      on(1.3, [logged(0, 4, '/a/l', { n: 0 }), logged(0, 6, '/a/l', { n: 2 })], { deliver: 'all' }),
      on(1.4, [], { deliver: 'all' }),
    ],
    // Deliveries before the frame that reads them are kept (latest only).
    [on(1, [relay(), accept(0)]), on(1.1, [set(0, '/a/1', 1)]), on(1.2, [set(0, '/a/2', 2), set(0, '/a/3', 3)])],
  ],
})
