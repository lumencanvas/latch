/**
 * The CLASP wire codec of `@clasp-to/core`, case by case, recorded by
 * tests/unit/vectors/adapters.test.ts (`_adapters/clasp-codec.json`) for the native port
 * (native/crates/latch-net/src/clasp/codec.rs).
 *
 * `encodes`: messages as the client builds them (HELLO, SUBSCRIBE, UNSUBSCRIBE, SET, GET, PUBLISH
 * for events and streams, BUNDLE, PONG) and the QoS it sends each with; the recording keeps the
 * frame, or the error the encoder threw (a timestamp BigInt() refuses, a message past the buffer
 * the encoder sized for it).
 *
 * `decodes`: frames as a relay could send them, every message type, plus the ways a frame goes
 * wrong; the recording keeps the message the client would act on, or that decoding failed.
 */
import { encodeMessage, encodeMessageBinary, encodeFrame } from '@clasp-to/core'

type Msg = Record<string, unknown>
export interface EncodeCase { message: Msg; qos: number }

// The client's features, then the two its `sendHello` adds (4.4.0): ERROR 201 for a GET miss, no ACK per SET.
const hello = (name: unknown, token?: unknown, features = ['param', 'event', 'stream', 'notfound', 'noack']): Msg =>
  ({ type: 'HELLO', version: 1, name, features, token })
const set = (address: unknown, value: unknown): Msg => ({ type: 'SET', address, value, ttl: undefined, absolute: undefined })
const event = (address: unknown, payload: unknown, timestamp: unknown): Msg => ({ type: 'PUBLISH', address, signal: 'event', payload: payload ?? null, timestamp })
const stream = (address: unknown, value: unknown, timestamp: unknown): Msg => ({ type: 'PUBLISH', address, signal: 'stream', value, timestamp })
const bundle = (messages: Msg[], timestamp?: unknown): Msg => ({ type: 'BUNDLE', timestamp, messages })

const values: unknown[] = [
  0, 1, -1, 0.5, -0, 1e300, Number.MAX_SAFE_INTEGER, NaN, Infinity, -Infinity,
  '', 'text', 'é€😀', '﻿bom', true, false, null, undefined,
  [], [1, 'a', null, [true]], { a: 1, b: 'x' }, { b: 1, 2: 'two', a: 3, 1: 'one' }, { u: undefined, n: null },
  { nested: { deeper: [1, { x: [2] }] } },
]

export const encodes: EncodeCase[] = [
  { message: hello('latch'), qos: 0 },
  { message: hello('latch', ''), qos: 0 },
  { message: hello('latch', 'tok-123'), qos: 0 },
  { message: hello('é名'), qos: 0 },
  { message: hello('latch', undefined, ['param', 'event', 'stream']), qos: 0 },
  { message: hello('latch', undefined, ['timeline', 'gesture', 'noack', 'bogus']), qos: 0 },
  { message: { type: 'SUBSCRIBE', id: 1, pattern: '/**', options: undefined }, qos: 0 },
  { message: { type: 'SUBSCRIBE', id: 4294967295, pattern: '/a/*/c', options: undefined }, qos: 0 },
  { message: { type: 'UNSUBSCRIBE', id: 7 }, qos: 0 },
  ...values.map((v) => ({ message: set('/param', v), qos: 1 })),
  { message: set('/é/€', 1), qos: 1 },
  { message: set('', 'empty address'), qos: 1 },
  { message: { type: 'GET', address: '/param' }, qos: 0 },
  // A GET to a router that echoes ids (its WELCOME lists `getid`).
  { message: { type: 'GET', address: '/param', correlationId: 7 }, qos: 0 },
  { message: { type: 'GET', address: '/param', correlationId: 4294967295 }, qos: 0 },
  ...values.map((v) => ({ message: event('/event', v, 1_800_000_000_000_000), qos: 1 })),
  { message: event('/event', undefined, 1_800_000_000_000_000), qos: 1 },
  { message: event('/event', 1, 1_800_000_000_000_000.5), qos: 1 },
  { message: event('/event', 1, 1100.0000000000002), qos: 1 },
  { message: event('/event', 1, -5), qos: 1 },
  ...values.map((v) => ({ message: stream('/stream', v, 1_800_000_000_000_000), qos: 0 })),
  { message: bundle([set('/a', 1), event('/b', 'x', undefined)]), qos: 2 },
  { message: bundle([set('/a', 1)], 1_800_000_000_000_000), qos: 2 },
  { message: bundle([set('/a', 1)], 0), qos: 2 },
  { message: bundle([set('/a', 1)], 1.5), qos: 2 },
  { message: bundle([set('/a', 1)], '42'), qos: 2 },
  { message: bundle([set('/a', 1)], 'soon'), qos: 2 },
  { message: bundle([set('/a', 1)], true), qos: 2 },
  { message: bundle([set('/a', 1)], [7]), qos: 2 },
  { message: bundle([set('/a', 1)], { at: 1 }), qos: 2 },
  { message: bundle([set('/a', 1)], -1), qos: 2 },
  { message: bundle([set('/a', 1)], 2 ** 70), qos: 2 },
  { message: bundle([]), qos: 2 },
  // Past the buffer the encoder sizes from its estimate: a bundle is sized as if empty (4096).
  { message: bundle(Array.from({ length: 300 }, (_, i) => set(`/fill/${i}`, i))), qos: 2 },
  { message: bundle([set('/big', 'x'.repeat(4000)), set('/big2', 'y'.repeat(200))]), qos: 2 },
  // Strings counted in UTF-16 units but written as UTF-8.
  { message: set('/w', '€'.repeat(3000)), qos: 1 },
  { message: set('€'.repeat(3000), 1), qos: 1 },
  { message: set('/w', '😀'.repeat(2000)), qos: 1 },
  { message: set('/w', { ['€'.repeat(1500)]: '€'.repeat(1500) }), qos: 1 },
  { message: set('/w', Array.from({ length: 600 }, () => '€'.repeat(5))), qos: 1 },
  // Over a frame's 65535 bytes.
  { message: set('/huge', 'z'.repeat(70000)), qos: 1 },
  { message: { type: 'PONG' }, qos: 0 },
  // Each kind of message one character short of its buffer, and at it: these pin the estimate
  // term by term (what each value, key and address adds).
  ...edges(),
]

/** The first `n` where `make(n)` no longer fits, and the case before it. */
function edge(make: (n: number) => Msg, qos: number): EncodeCase[] {
  for (let n = 1; n < 6000; n++) {
    try {
      encodeMessage(make(n) as never, { qos })
    } catch {
      return [{ message: make(n - 1), qos }, { message: make(n), qos }]
    }
  }
  throw new Error('no edge')
}

function edges(): EncodeCase[] {
  const w = (n: number) => '€'.repeat(n)
  const fill = (x: unknown, k: number) => Array.from({ length: k }, () => x)
  return [
    ...edge((n) => set('/w', w(n)), 1),
    ...edge((n) => set(w(n), 1), 1),
    ...edge((n) => set(5, w(n)), 1),
    ...edge((n) => ({ type: 'GET', address: w(n) }), 0),
    ...edge((n) => ({ type: 'SUBSCRIBE', id: 1, pattern: w(n), options: undefined }), 0),
    ...edge((n) => event('/e', w(n), 1), 1),
    ...edge((n) => stream('/s', w(n), 1), 0),
    ...edge((n) => set('/w', [w(n)]), 1),
    ...edge((n) => set('/w', { [w(n)]: 1 }), 1),
    ...edge((n) => set('/w', { k: w(n) }), 1),
    ...[null, true, 1, 'ab', [], {}].flatMap((x) => [
      ...edge((n) => set('/w', [...fill(x, 40), w(n)]), 1),
      ...edge((n) => set('/w', { ...Object.fromEntries(fill(x, 40).map((v, i) => [`k${i}`, v])), z: w(n) }), 1),
    ]),
    // Estimates above the 4096 floor, so each term of it decides where the edge falls.
    ...edge((n) => set(w(n), 'a'.repeat(3000)), 1),
    ...edge((n) => set('/w', [...fill(null, 1500), w(n)]), 1),
    ...edge((n) => set('/w', { ...Object.fromEntries(fill(null, 300).map((v, i) => [`k${i}`, v])), z: w(n) }), 1),
    ...limit(),
  ]
}

/** The longest frame there is: a body of 65535 bytes, and one byte more. */
function limit(): EncodeCase[] {
  const make = (n: number) => set('/w', 'a'.repeat(n))
  for (let n = 65500; n < 65560; n++) {
    try {
      encodeMessage(make(n) as never, { qos: 1 })
    } catch {
      return [{ message: make(n - 1), qos: 1 }, { message: make(n), qos: 1 }]
    }
  }
  throw new Error('no limit')
}

// ---------------------------------------------------------------------------------------------
// Frames to decode
// ---------------------------------------------------------------------------------------------

const frame = (m: Msg, qos = 0): number[] => Array.from(encodeMessage(m as never, { qos }))
const raw = (payload: number[], extra: { qos?: number; timestamp?: number } = {}): number[] =>
  Array.from(encodeFrame(new Uint8Array(payload), extra))
const str = (s: string): number[] => {
  const b = Array.from(new TextEncoder().encode(s))
  return [b.length >> 8, b.length & 255, ...b]
}
const u16 = (n: number): number[] => [(n >> 8) & 255, n & 255]
const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const be = (bytes: number, write: (v: DataView) => void): number[] => {
  const v = new DataView(new ArrayBuffer(bytes))
  write(v)
  return Array.from(new Uint8Array(v.buffer))
}
const u64 = (n: bigint): number[] => be(8, (v) => v.setBigUint64(0, n))
const f64 = (n: number): number[] => be(8, (v) => v.setFloat64(0, n))
/** A SET payload with a raw value: type code, then its bytes. */
const setRaw = (address: string, vtype: number, data: number[], flags = 0): number[] => [33, (vtype & 15) | flags, ...str(address), ...data]
const inner = (m: Msg): number[] => Array.from(encodeMessageBinary(m as never))
const bundleRaw = (parts: number[][], ts?: bigint): number[] => [
  48, ts === undefined ? 0 : 128, ...u16(parts.length), ...(ts === undefined ? [] : u64(ts)),
  ...parts.flatMap((p) => [...u16(p.length), ...p]),
]

const welcome = frame({ type: 'WELCOME', version: 1, session: 'sess-1', name: 'relay', features: ['param', 'event', 'stream', 'gesture', 'timeline'], time: 1_800_000_000_123_456 })
const snapshot = frame({
  type: 'SNAPSHOT',
  params: [
    { address: '/a', value: 1, revision: 3 },
    { address: '/b', value: 'two', revision: 9, writer: 'w1', timestamp: 1_800_000_000_000_000 },
    { address: '/c', value: { k: [1, 2] }, revision: 0 },
  ],
})

export const decodes: number[][] = [
  welcome,
  frame({ type: 'WELCOME', version: 1, session: '', name: '', features: [], time: 0, token: 'tok' }),
  frame({ type: 'SET', address: '/x', value: 2.5 }),
  frame({ type: 'SET', address: '/x', value: 'v', revision: 12, lock: true, unlock: true, ttl: 30 }),
  frame({ type: 'SET', address: '/x', value: null, ttl: 0 }),
  frame({ type: 'SET', address: '/x', value: [1, 'b', { c: true }], ttl: 5, absolute: true }),
  snapshot,
  frame({ type: 'SNAPSHOT', params: [] }),
  // Ids on a GET and the SNAPSHOT that answers it; a WELCOME offering an event log and GET ids.
  frame({ type: 'SNAPSHOT', params: [{ address: '/a', value: 1, revision: 3 }], correlationId: 12 }),
  frame({ type: 'GET', address: '/g', correlationId: 3 }),
  raw([34, ...str('/g'), 0]),
  raw([34, ...str('/g'), 1, 0, 0]),
  frame({ type: 'WELCOME', version: 1, session: 's', name: 'r', features: ['param', 'resume', 'getid'], time: 5 }),
  frame({ type: 'HELLO', version: 1, name: 'peer', features: ['param', 'noack', 'notfound'] }),
  frame({ type: 'LOGGED', seq: 42, publish: { type: 'PUBLISH', address: '/l', signal: 'event', payload: { n: 1 } } }),
  frame({ type: 'LOGGED', seq: 2 ** 53 + 2, publish: { type: 'PUBLISH', address: '/l', signal: 'stream', value: 0.5 } }),
  frame({ type: 'PUBLISH', address: '/e', signal: 'event', payload: { hit: 1 }, timestamp: 1_800_000_000_000_000 }),
  frame({ type: 'PUBLISH', address: '/s', signal: 'stream', value: 0.25 }),
  frame({ type: 'PUBLISH', address: '/s', signal: 'stream', samples: [0.5, -1, 3] }),
  frame({ type: 'PUBLISH', address: '/g/1', signal: 'gesture', payload: { x: 0.1, y: 0.9, pressure: 0.5, pointerType: 'pen' }, id: 42, phase: 'move' }),
  frame({ type: 'PUBLISH', address: '/g/1', signal: 'gesture', payload: { x: 1 }, id: 42, phase: 'end' }),
  frame({ type: 'PUBLISH', address: '/g/1', signal: 'gesture', phase: 'cancel' }),
  frame({ type: 'PUBLISH', address: '/t', signal: 'timeline', value: 1, rate: 60 }),
  frame({ type: 'PUBLISH', address: '/n', signal: 'event' }),
  frame({ type: 'PING' }),
  frame({ type: 'PONG' }),
  frame({ type: 'ERROR', code: 403, message: 'denied', address: '/locked', correlationId: 9 }),
  frame({ type: 'ERROR', code: 500, message: 'oops' }),
  frame({ type: 'ACK', address: '/x', revision: 4, locked: true, holder: 'h', correlationId: 2 }),
  frame({ type: 'ACK' }),
  frame({
    type: 'ANNOUNCE', namespace: '/ns', signals: [
      { address: '/ns/a', type: 'param', datatype: 'f32', access: 'rw', meta: { unit: 'Hz', range: [0, 1], default: 0.5, description: 'level' } },
      { address: '/ns/b', type: 'event' },
    ],
  }),
  // Each optional field absent while the others are present.
  frame({
    type: 'ANNOUNCE', namespace: '/ns', signals: [
      { address: '/ns/c', type: 'stream', access: 'r', meta: { range: [1, 2], description: 'd' } },
      { address: '/ns/d', type: 'param', datatype: 'i32', meta: { unit: 'ms', default: 3 } },
    ],
  }),
  frame({ type: 'RESULT', signals: [{ address: '/r', type: 'stream', datatype: 'i32', access: 'r' }, { address: '/q', type: 'gesture' }] }),
  frame({ type: 'SYNC', t1: 1, t2: 2, t3: 3 }),
  frame({ type: 'SYNC', t1: 5 }),
  frame({ type: 'HELLO', version: 1, name: 'peer', features: ['param'], token: 'x' }),
  frame({ type: 'SUBSCRIBE', id: 3, pattern: '/p/**', types: ['param', 'event'], options: { maxRate: 30, epsilon: 0.01, history: 2, window: 100 } }),
  frame({ type: 'SUBSCRIBE', id: 4, pattern: '/p', types: ['stream'], options: { epsilon: 0.5, window: 10 } }),
  frame({ type: 'SUBSCRIBE', id: 5, pattern: '/p', options: { maxRate: 60, history: 4 } }),
  frame({ type: 'UNSUBSCRIBE', id: 3 }),
  frame({ type: 'GET', address: '/g' }),
  frame({ type: 'QUERY', pattern: '/q/*' }),
  frame({ type: 'BUNDLE', messages: [{ type: 'SET', address: '/b1', value: 1 }, { type: 'PUBLISH', address: '/b2', signal: 'event', payload: 'go' }] }, 2),
  frame({ type: 'BUNDLE', timestamp: 1_800_000_000_000_000, messages: [{ type: 'SET', address: '/b1', value: true }] }, 2),
  // Every value type, including the integer and f32 ones only a relay sends.
  raw(setRaw('/v', 2, [0xff])),
  raw(setRaw('/v', 3, [0x80, 0x00])),
  raw(setRaw('/v', 4, [0x7f, 0xff, 0xff, 0xff])),
  raw(setRaw('/v', 5, u64(2n ** 63n + 1n))),
  raw(setRaw('/v', 5, u64(2n ** 53n + 1n))),
  raw(setRaw('/v', 6, be(4, (v) => v.setFloat32(0, 0.1)))),
  raw(setRaw('/v', 7, f64(-0))),
  raw(setRaw('/v', 1, [2])),
  raw(setRaw('/v', 9, [0, 3, 1, 2, 3])),
  raw(setRaw('/v', 10, [0, 2, 9, 0, 1, 1, 0, 3, 0x41, 0x42, 0x43])),
  raw(setRaw('/v', 10, [0, 1, 10, 0, 1, 2, 0x80])),
  raw(setRaw('/v', 11, [0, 3, ...str('b'), 7, ...f64(1), ...str('7'), 0, ...str('a'), 1, 1])),
  raw(setRaw('/v', 11, [0, 2, ...str('k'), 7, ...f64(1), ...str('k'), 7, ...f64(2)])),
  raw(setRaw('/v', 11, [0, 1, ...str('__proto__'), 11, 0, 1, ...str('p'), 7, ...f64(1)])),
  raw(setRaw('/v', 11, [0, 2, ...str('__proto__'), 7, ...f64(5), ...str('ok'), 1, 1])),
  raw(setRaw('/v', 11, [0, 1, ...str('__proto__'), 0])),
  raw(setRaw('/v', 11, [0, 1, ...str('__proto__'), 10, 0, 0])),
  raw(setRaw('/v', 12, [])),
  raw(setRaw('/v', 15, [])),
  // Strings: a BOM is dropped, bad UTF-8 is replaced.
  raw(setRaw('/v', 8, str('﻿bom'))),
  raw(setRaw('/v', 8, [0, 4, 0xef, 0xbb, 0xbf, 0x41])),
  raw(setRaw('/v', 8, [0, 6, 0x41, 0xff, 0xc3, 0x28, 0xe2, 0x82])),
  raw(setRaw('/v', 8, [0, 3, 0xed, 0xa0, 0x80])),
  raw(setRaw('/v', 8, [0, 4, 0xf4, 0x90, 0x80, 0x80])),
  raw([33, 8, 0, 3, 0xef, 0xbb, 0xbf, 0, 1, 0x7a]),
  // Frame header: a timestamp, QoS bits, trailing bytes, a short frame, the wrong magic.
  raw(setRaw('/ts', 7, f64(1)), { timestamp: 123456789, qos: 3 }),
  [...frame({ type: 'SET', address: '/x', value: 1 }), 1, 2, 3],
  [83, 1, 0],
  [84, 1, 0, 1, 65],
  [83, 1, 0, 9, 33],
  [83, 1, 0, 0],
  [],
  // Message bodies that end early (every cut of a SET and of a WELCOME).
  ...Array.from({ length: 13 }, (_, n) => raw(frame({ type: 'SET', address: '/abc', value: 1 }).slice(4, 4 + n))),
  ...Array.from({ length: 27 }, (_, n) => raw(welcome.slice(4, 4 + n))),
  // A publish's optional rate is read whenever four bytes are left.
  raw([32, 0x20, ...str('/e'), 0, 1, 2, 3, 4]),
  raw([32, 0x20, ...str('/e'), 0, 1, 2, 3]),
  raw([32, 0x20, ...str('/e'), 3]),
  raw([32, 0xff, ...str('/e'), 0]),
  raw([32, 0x18, ...str('/e'), 1, 7, ...f64(1), ...u64(5n), ...u32(9), ...u32(60)]),
  raw([0x99]),
  raw([65, 1, 2]),
  // Bundles: nested, inner strings reading past their message into the next, a bad inner.
  raw(bundleRaw([inner({ type: 'SET', address: '/n1', value: 1 }), bundleRaw([inner({ type: 'SET', address: '/n2', value: 2 })])])),
  raw(bundleRaw([[33, 8, ...str('/o'), 0, 5], [0x41, 0x42, 0x43, 0x44, 0x45]])),
  raw(bundleRaw([[34, 0, 4], [0x2f, 0x61, 0x62, 0x63]])),
  raw(bundleRaw([inner({ type: 'SET', address: '/ok', value: 1 }), [0x99]])),
  raw(bundleRaw([inner({ type: 'SET', address: '/ok', value: 1 })], 77n)),
  raw([48, 0, 0, 2, 0, 3, 34, 0, 0]),
  raw([48, 0, 0, 1, 0, 50, 34, 0, 0]),
  raw(bundleRaw([])),
  // Legacy MessagePack payloads (a map first): decoded by @msgpack/msgpack, not ported yet.
  raw([0x83, 0xa4, ...Array.from(new TextEncoder().encode('type')), 0xa3, 0x53, 0x45, 0x54, 0xa7, ...Array.from(new TextEncoder().encode('address')), 0xa2, 0x2f, 0x6d, 0xa5, ...Array.from(new TextEncoder().encode('value')), 0x05]),
  raw([0x80]),
  raw([0xde, 0, 0]),
  raw([0xdf, 0, 0, 0, 0]),
]
