/**
 * This node's own scenarios (see tests/helpers/vectorScenarios.ts): stories on a scripted network,
 * which tests/unit/vectors/net.test.ts records with their traffic for the native replay.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const BASE = { connectionId: 'broker', topic: 'sensors/#', qos: 0, deliver: 'latest' }

/** A frame: what happened before it, its inputs, and control changes from BASE. */
const at = (net: NetEvent[] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}, t?: number): Step => ({
  inputs,
  controls: { ...BASE, ...controls },
  net,
  ...(t === undefined ? {} : { t }),
})
const up: NetEvent = { conn: 'broker', status: 'connected' }
const msg = (topic: string | undefined, data: unknown, conn = 'broker'): NetEvent =>
  topic === undefined ? { arrive: conn, data } : { arrive: conn, topic, data }

export default defineVectors({
  net: [
    // Nothing to talk to: none chosen, an unknown id, another protocol, then one that dials.
    [
      at([], {}, { connectionId: '' }),
      at([], {}, { connectionId: 'nowhere' }),
      at([{ conn: 'ws', protocol: 'websocket', status: 'connected' }], {}, { connectionId: 'ws' }),
      at([], { connectionId: 'broker' }, { connectionId: 'nowhere' }),
      at([{ conn: 'broker' }], { connectionId: null }, {}),
      at([], { connectionId: 0 }, {}),
    ],
    // Dials at most every two seconds; not while it reconnects on its own; at once after it was up.
    [
      at([{ conn: 'broker' }], {}, {}, 1),
      at([], {}, {}, 1.5),
      at([], {}, {}, 2.999),
      at([], {}, {}, 3),
      at([], {}, {}, 3.1),
      at([{ conn: 'broker', status: 'reconnecting', canConnect: false }], {}, {}, 6),
      at([{ conn: 'broker', status: 'error', canConnect: true }], {}, {}, 6.5),
      at([], {}, {}, 7),
      at([up], {}, {}, 7.5),
      at([{ conn: 'broker', status: 'disconnected' }], {}, {}, 7.6),
      at([{ conn: 'broker', status: 'connecting' }], {}, {}, 7.7),
    ],
    // Latest: the topic filter, a burst, the low frame after a pulse, a repeat that still counts.
    [
      at([up]),
      at([msg('sensors/door', 1), msg('sensors/window', 2), msg('other/x', 3), msg(undefined, 4), msg('sensors', 5)]),
      at(),
      at([msg('sensors/door', { open: true })]),
      at([msg('sensors/door', { open: true })]),
      at(),
      at([msg('sensors/a/b/c', [1, 'two'])]),
      at([], {}, { deliver: 'nonsense' }),
    ],
    // Every message: a burst past the queue's size comes out one every other frame, the oldest
    // dropped and counted; switching back to Latest lets the rest go.
    [
      at([up], {}, { deliver: 'every' }),
      at(Array.from({ length: 300 }, (_, i) => msg(`sensors/${i % 3}`, i)), {}, { deliver: 'every' }),
      ...Array.from({ length: 8 }, () => at([], {}, { deliver: 'every' })),
      at([msg('sensors/late', 'x')], {}, { deliver: 'latest' }),
      at([], {}, { deliver: 'latest' }),
      at([], {}, { deliver: 'every' }),
    ],
    // Topics: + and # wildcards, a change (the old listener goes, the broker keeps the old topic),
    // a message just before a change (the old listener has it), a cleared topic (all let go).
    [
      at([up], {}, { topic: 'a/b' }),
      at([msg('a/b', 1), msg('a/b/c', 2), msg('a', 3)], {}, { topic: 'a/b' }),
      at([msg('a/b', 9)], {}, { topic: 'a/+' }),
      at([msg('a/c', 2), msg('a/b/c', 3), msg('b/c', 4), msg(undefined, 5)], {}, { topic: 'a/+' }),
      at([], {}, { topic: '+/+/#' }),
      at([msg('x/y', 6), msg('x/y/z/w', 7), msg('x', 8)], {}, { topic: '+/+/#' }),
      at([], {}, { topic: '' }),
      at([msg('a/c', 10)], {}, { topic: '' }),
      at([], { topic: 'a/c' }, { topic: '' }),
      at([msg('a/c', 11)], { topic: 'a/c' }, { topic: '' }),
      at([msg('a/c', 12)], { topic: null }, { topic: '#' }),
      at([msg(undefined, 13)], { topic: null }, { topic: '#' }),
    ],
    // Another connection: the old listener goes, its topic stays subscribed there.
    [
      at([up, { conn: 'other', status: 'connected' }]),
      at([msg('sensors/x', 1)]),
      at([msg('sensors/x', 2)], {}, { connectionId: 'other' }),
      at([msg('sensors/x', 3), msg('sensors/y', 4, 'other')], {}, { connectionId: 'other' }),
    ],
    // Publish: on the trigger's rising edge, with something to send; outcomes show when they
    // settle, the last to settle winning; a press while offline is used up.
    [
      at([up], { publish: { v: 1 }, trigger: 0 }, { topic: 'out/t', qos: 1 }),
      at([], { publish: { v: 1 }, trigger: 1 }, { topic: 'out/t', qos: 1 }),
      at([], { publish: { v: 1 }, trigger: 1 }, { topic: 'out/t', qos: 1 }),
      at([], { publish: { v: 1 }, trigger: 0 }, { topic: 'out/t', qos: 1 }),
      at([], { trigger: true }, { topic: 'out/t', qos: 1 }),
      at([], { publish: 'x', trigger: false }, { topic: 'out/t', qos: '2' }),
      at([], { publish: 'x', trigger: true }, { topic: 'out/t', qos: '2' }),
      at([{ settle: 1, error: 'not authorized' }], { publish: 'x', trigger: true }, { topic: 'out/t', qos: '2' }),
      at([{ settle: 0 }], { publish: 'x', trigger: 0 }, { topic: 'out/t', qos: '2' }),
      at([{ conn: 'broker', status: 'disconnected' }], { publish: 'x', trigger: 1 }, { topic: 'out/t' }),
      at([up], { publish: 'x', trigger: 1 }, { topic: 'out/t' }),
      at([], { publish: null, trigger: 0 }, { topic: 'out/t' }),
      at([], { publish: null, trigger: 1 }, { topic: 'out/t' }),
      at([{ settle: 2, error: 'queue full' }], { publish: 0, trigger: 0 }, { topic: '' }),
      at([], { publish: 0, trigger: 1 }, { topic: '' }),
    ],
    // Offline: the last message stays; what arrives meanwhile waits; a connection that goes away
    // and comes back is a new one, so the old subscription hears nothing.
    [
      at([up]),
      at([msg('sensors/a', 1)]),
      at([{ conn: 'broker', status: 'disconnected' }]),
      at([msg('sensors/a', 2), msg('sensors/b', 3)]),
      at([up]),
      at([]),
      at([{ drop: 'broker' }]),
      at([up]),
      at([msg('sensors/a', 4)]),
    ],
  ],
})
