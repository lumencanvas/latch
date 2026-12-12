/**
 * This node's own scenarios (see tests/helpers/vectorScenarios.ts): stories on a scripted network,
 * which tests/unit/vectors/net.test.ts records with their traffic for the native replay.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const BASE = { connectionId: 'sock', deliver: 'latest' }

/** A frame: what happened before it, its inputs, and control changes from BASE. */
const at = (net: NetEvent[] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}, t?: number): Step => ({
  inputs,
  controls: { ...BASE, ...controls },
  net,
  ...(t === undefined ? {} : { t }),
})
const ws = (conn: string, status: 'connected' | 'disconnected' | 'connecting' | 'reconnecting' | 'error' = 'connected', canConnect?: boolean): NetEvent =>
  canConnect === undefined ? { conn, protocol: 'websocket', status } : { conn, protocol: 'websocket', status, canConnect }
const up = ws('sock')
const msg = (data: unknown, conn = 'sock'): NetEvent => ({ arrive: conn, data })

export default defineVectors({
  net: [
    // Nothing to talk to: none chosen, an unknown id, another protocol, then one that dials.
    [
      at([], {}, { connectionId: '' }),
      at([], {}, { connectionId: 'nowhere' }),
      at([{ conn: 'mq', protocol: 'mqtt', status: 'connected' }], {}, { connectionId: 'mq' }),
      at([], { connectionId: 'sock' }, { connectionId: 'nowhere' }),
      at([ws('sock', 'disconnected')], { connectionId: null }, {}),
      at([], { connectionId: 0 }, {}),
      at([], { connectionId: false }, { connectionId: 'sock' }),
    ],
    // Dials at most every two seconds; not while it reconnects on its own.
    [
      at([ws('sock', 'disconnected')], {}, {}, 1),
      at([], {}, {}, 2.5),
      at([], {}, {}, 3),
      at([ws('sock', 'reconnecting', false)], {}, {}, 6),
      at([ws('sock', 'error', true)], {}, {}, 6.5),
      at([up], {}, {}, 7),
    ],
    // Messages: listened for once connected; JSON and text; a burst under Latest; the last one
    // kept through a disconnect, and the listener kept with it.
    [
      at([up]),
      at([msg({ a: 1 }), msg('text'), msg(3)]),
      at(),
      at([msg([1, 'two'])]),
      at([msg(null)]),
      at([ws('sock', 'disconnected'), msg('while down')]),
      at([up]),
      at([msg('back')]),
      at([], {}, { deliver: 'nonsense' }),
    ],
    // Every message: a burst past the queue comes out one a frame, the oldest dropped and counted;
    // switching to Latest takes the rest at once.
    [
      at([up], {}, { deliver: 'every' }),
      at(Array.from({ length: 260 }, (_, i) => msg(i)), {}, { deliver: 'every' }),
      at([], {}, { deliver: 'every' }),
      at([msg('late')], {}, { deliver: 'every' }),
      at([], {}, { deliver: 'latest' }),
      at([], {}, { deliver: 'every' }),
    ],
    // Sending: on the rising edge only, never undefined, never while down; anything goes as data.
    [
      at([up], { send: 'hi', trigger: 0 }),
      at([], { send: 'hi', trigger: 1 }),
      at([], { send: 'hi', trigger: 1 }),
      at([], { send: { x: [1] }, trigger: 0 }),
      at([], { send: { x: [1] }, trigger: true }),
      at([], { trigger: 0 }),
      at([], { trigger: 1 }),
      at([], { send: null, trigger: 0 }),
      at([], { send: null, trigger: 'yes' }),
      at([ws('sock', 'disconnected')], { send: 0, trigger: 0 }),
      at([], { send: 0, trigger: 1 }),
      at([up], { send: 0, trigger: 1 }),
      at([], { send: 0, trigger: 0 }),
      at([], { send: 0, trigger: 1 }),
    ],
    // Changing connection: the old listener goes (what it heard this frame still counts), the new
    // one listens; a dropped connection brings nothing more.
    [
      at([up, ws('other')]),
      at([msg('a'), msg('b', 'other')]),
      at([msg('c'), msg('d', 'other')], {}, { connectionId: 'other' }),
      at([msg('e'), msg('f', 'other')], {}, { connectionId: 'other' }),
      at([{ drop: 'other' }, ws('other')], {}, { connectionId: 'other' }),
      at([msg('g', 'other')], {}, { connectionId: 'other' }),
      at([msg('h')], { connectionId: 'sock' }, { connectionId: 'other' }),
    ],
  ],
})
