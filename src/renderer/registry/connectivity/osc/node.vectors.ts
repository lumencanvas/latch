/**
 * This node's own scenarios (see tests/helpers/vectorScenarios.ts): stories on a scripted network,
 * which tests/unit/vectors/net.test.ts records with their traffic for the native replay. The node
 * opens its own socket; `sock*` events are what happens on it.
 *
 * Messages with no NUL after the address, or no type tag string, hang the TypeScript decoder
 * (`while (data[i] !== 0)` past the end), so no story sends one; the native decoder drops them.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'
import { encodeOSCMessage } from '../shared'

const BASE = { host: 'localhost', port: 8080, address: '/clasp', deliver: 'latest', connect: true }

/** A frame at time t (seconds): what happened before it, its inputs, and control changes. */
const at = (t: number, net: NetEvent[] = [], inputs: Record<string, unknown> = {}, controls: Record<string, unknown> = {}): Step => ({
  t,
  inputs,
  controls: { ...BASE, ...controls },
  net,
})
const open = (n: number): NetEvent => ({ sockOpen: n })
const lost = (n: number): NetEvent[] => [{ sockError: n }, { sockClose: n }]
const osc = (n: number, address: string, ...args: unknown[]): NetEvent => ({ sockMessage: n, bytes: Array.from(encodeOSCMessage(address, args)) })
const raw = (n: number, bytes: number[]): NetEvent => ({ sockMessage: n, bytes })
/** A string as OSC pads it. */
const s = (text: string): number[] => {
  const b = Array.from(new TextEncoder().encode(text))
  return [...b, ...new Array(Math.ceil((b.length + 1) / 4) * 4 - b.length).fill(0)]
}

export default defineVectors({
  net: [
    // Dial, open, a message, the pulse's low frame; lost, then dialled again two seconds after the
    // last attempt; an error alone keeps the socket (no new dial until it closes).
    [
      at(1),
      at(1.1, [open(0)]),
      at(1.2, [osc(0, '/fader/1', 0.5, 'x')]),
      at(1.3),
      at(1.4, lost(0)),
      at(2.9),
      at(3),
      at(3.1, [open(1)]),
      at(3.2, [{ sockError: 1 }]),
      at(6),
      at(6.1, [{ sockClose: 1 }]),
      at(8.1),
    ],
    // Sending on change: nothing before the socket opens; a repeat isn't sent; a new address is a
    // change; a missing input re-arms it; null goes out every frame (its key is cleared each time);
    // a fresh open sends the current value again.
    [
      at(1, [], { send: 0.5 }),
      at(1.1, [open(0)], { send: 0.5 }),
      at(1.2, [], { send: 0.5 }),
      at(1.3, [], { send: 1 }),
      at(1.4, [], { send: 1, address: '/other' }),
      at(1.5, [], {}),
      at(1.6, [], { send: 1, address: '/other' }),
      at(1.7, [], { send: null }),
      at(1.8, [], { send: null }),
      at(1.9, [], { send: [1, 'two', true, false, null, { a: 1 }, [2], 0.25] }),
      at(2, [], { send: 'text' }),
      at(2.1, [], { send: 'ünï 😀' }),
      at(2.2, [], { send: [4294967297, -0, -1, 2147483648, 1e21, 0.1, NaN, Infinity] }),
      at(2.3, [], { send: [] }),
      at(2.4, [], { send: 7, address: 42 }),
      at(2.5, lost(0), { send: 7 }),
      at(4.6, [], { send: 7 }),
      at(4.7, [open(1)], { send: 7 }),
      at(4.8, [], { send: 7 }),
    ],
    // Host and port: a change drops the socket and dials the new endpoint when the throttle allows;
    // what the old socket does after is not heard; a URL that doesn't parse is an error.
    [
      at(1),
      at(1.1, [open(0)]),
      at(1.2, [], { port: 9000 }),
      at(1.3, [osc(0, '/late', 1), { sockClose: 0 }], { port: 9000 }),
      at(3.1, [], { port: 9000 }),
      at(3.2, [open(1)], { port: 9000 }),
      at(3.3, [], { host: '127.0.0.1', port: '9000' }),
      at(5.3, [], { host: 'a b' }),
      at(5.4, [], { host: 'a b' }),
      at(7.4, [], { port: 1.5 }),
      at(9.5, [], { port: 70000 }),
      at(11.6, [], { port: '' }),
      at(11.7, [open(2)], { port: '' }),
      at(11.8, [], { host: null, port: null }),
      at(13.9, [], { host: 'example.test', port: 8080 }),
    ],
    // Connect off: no dial, an open socket closed; back on, it dials at once.
    [
      at(1, [], {}, { connect: false }),
      at(1.1, [], {}, { connect: true }),
      at(1.2, [open(0)], { send: 3 }),
      at(1.3, [], { send: 3 }, { connect: false }),
      at(1.4, [], { send: 3 }, { connect: true }),
      at(1.5, [open(1)], { send: 3 }),
      at(1.6, [], {}, { connect: 0 }),
      at(1.7, [], {}, { connect: 'yes' }),
    ],
    // Decoding: ints, floats, strings, booleans; unknown tags skipped (their data not read); an
    // argument cut short drops the message; a BOM and bad UTF-8 as TextDecoder reads them; no args.
    [
      at(1),
      at(1.1, [open(0), osc(0, '/a', 1, -2, 2147483647)]),
      at(1.2),
      at(1.3, [osc(0, '/b', 0.1, 'str', true, false)]),
      at(1.4),
      at(1.5, [raw(0, [...s('/c'), ...s(',dif'), 0, 0, 0, 5, 64, 0, 0, 0])]),
      at(1.6),
      at(1.7, [raw(0, [...s('/d'), ...s(',ii'), 0, 0, 0, 1, 0, 0])]),
      at(1.8, [raw(0, [0xef, 0xbb, 0xbf, 47, 101, 0, 0, 0, ...s(',s'), 0xff, 0x41, 0xc3, 0, ...s('')])]),
      at(1.9),
      at(2, [osc(0, '/none')]),
      at(2.1),
      at(2.2, [raw(0, [...s('/e'), ...s('iT'), 0, 0, 0, 9])]),
      at(2.3),
      at(2.4, [raw(0, [...s('/f'), 0, 0, 0, 0])]),
      at(2.5),
      at(2.6, [raw(0, [...s(''), ...s(',s'), ...s('empty address')])]),
    ],
    // Every message: a burst comes out one a frame; Latest takes the rest.
    [
      at(1, [], {}, { deliver: 'every' }),
      at(1.1, [open(0), ...Array.from({ length: 5 }, (_, i) => osc(0, `/n/${i}`, i))], {}, { deliver: 'every' }),
      at(1.2, [], {}, { deliver: 'every' }),
      at(1.3, [], {}, { deliver: 'every' }),
      at(1.4, [], {}, { deliver: 'latest' }),
      at(1.5, [], {}, { deliver: 'latest' }),
    ],
  ],
})
