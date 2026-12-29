/**
 * Stories on a scripted relay (tests/helpers/claspStory.ts), recorded by
 * tests/unit/vectors/net.test.ts for the native replay: a peer's presence and its chunked frames
 * on the stream address, decoded by the fake's toy codec (tests/helpers/fakeCodecs.ts: a chunk's
 * first four bytes are the frame's size) onto the node's canvas, uploaded as its texture.
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, drop, publish, relay, set } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay' }
const on = (t: number, net: Parameters<typeof at>[1] = [], controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  at(t, net, inputs, { ...C, ...controls })

const presence = (peer: string, value: unknown, room = 'default') => set(0, `/video/relay/${room}/presence/${peer}`, value)

/** A frame's bytes: its size, then filler. */
const bytes = (w: number, h: number, n = 12) => {
  const b = new Uint8Array(n)
  b.set([w >> 8, w & 255, h >> 8, h & 255].slice(0, n))
  for (let i = 4; i < n; i++) b[i] = i
  return b
}

/** Frame `seq` split into `parts` chunks on the stream address of `peer`. */
const chunks = (peer: string, seq: number, frameType: string, data: Uint8Array, parts = 1, extra: Record<string, unknown> = {}, room = 'default') => {
  const size = Math.ceil(data.length / parts)
  return Array.from({ length: parts }, (_, i) =>
    publish(0, `/video/relay/${room}/stream/${peer}`, {
      seq,
      chunkIndex: i,
      totalChunks: parts,
      frameType,
      timestamp: seq * 33_000,
      data: data.slice(i * size, (i + 1) * size),
      ...(i === 0 ? extra : {}),
    }, 'stream'),
  )
}

export default defineVectors({
  net: [
    // Room mode: subscribed to presence once connected; a broadcaster appears and its stream is
    // subscribed (a key frame asked for); a key frame in two chunks (the first with the codec's
    // description) configures the decoder and decodes, drawn the frame after at its size; deltas,
    // one chunk sent twice; FPS after a second; a frame that won't decode closes the decoder (a
    // key frame asked for, the reset and the next configure refused); the peer leaves, another
    // broadcaster is chosen; Stop.
    [
      on(1, [relay(), accept(0)]),
      on(1.1, [presence('viewer', { isBroadcaster: false }), presence('p1', { isBroadcaster: true, quality: 'medium' })]),
      on(1.2, [...chunks('p1', 0, 'key', bytes(64, 48), 2, { description: new Uint8Array([1, 66, 0, 30]) })]),
      on(1.3, [...chunks('p1', 1, 'delta', bytes(64, 48))]),
      on(1.4, [...chunks('p1', 2, 'delta', bytes(64, 48), 2), ...chunks('p1', 2, 'delta', bytes(64, 48), 2).slice(0, 1)]),
      on(2.3, [...chunks('p1', 3, 'delta', bytes(64, 48))]),
      on(2.4),
      on(3.5),
      on(3.6, [...chunks('p1', 4, 'delta', bytes(64, 48, 2))]),
      on(3.7),
      on(3.8, [...chunks('p1', 5, 'key', bytes(32, 32))]),
      on(3.9, [presence('p1', null), presence('p2', { isBroadcaster: true })]),
      on(4.0),
      on(4.1, [...chunks('p2', 0, 'delta', bytes(80, 60)), ...chunks('p2', 1, 'key', bytes(80, 60), 3)]),
      on(4.2),
      { ...on(4.3, [accept(1)]), stop: true },
      on(4.4),
    ],
    // A peer chosen by id, waiting for a key frame (deltas skipped); malformed chunks: no data, a
    // number for data, base64 data, no sequence number (a key frame asked for); an unfinished
    // frame then the next; a frame numbered past its end; the room changes (everything again); chunks the decoder can't take;
    // disabled; no connection.
    [
      on(1, [relay(), accept(0)], {}, { peerId: 'cam' }),
      on(1.1, [...chunks('cam', 7, 'delta', bytes(16, 16)), publish(0, '/video/relay/default/stream/cam', { seq: 8 }, 'stream')], {}, { peerId: 'cam' }),
      on(1.2, [
        publish(0, '/video/relay/default/stream/cam', { seq: 9, chunkIndex: 0, totalChunks: 1, frameType: 'key', timestamp: 1, data: 5 }, 'stream'),
        publish(0, '/video/relay/default/stream/cam', { seq: 10, chunkIndex: 0, totalChunks: 1, frameType: 'key', timestamp: 2, data: btoa(String.fromCharCode(0, 24, 0, 16, 9)) }, 'stream'),
        publish(0, '/video/relay/default/stream/cam', { chunkIndex: 0, totalChunks: 1, frameType: 'key', data: new Uint8Array([1]) }, 'stream'),
      ], {}, { peerId: 'cam' }),
      on(1.3, [
        ...chunks('cam', 11, 'delta', bytes(24, 16), 2).slice(1),
        ...chunks('cam', 12, 'delta', bytes(24, 16)),
        // All its chunks but numbered past the end: chunk 0 missing, a key frame asked for.
        publish(0, '/video/relay/default/stream/cam', { seq: 13, chunkIndex: 4, totalChunks: 1, frameType: 'delta', timestamp: 5, data: bytes(24, 16) }, 'stream'),
      ], {}, { peerId: 'cam' }),
      on(1.4, [], { room: 'other' }, { peerId: 'cam' }),
      on(1.5, [...chunks('cam', 0, 'key', bytes(40, 30), 1, {}, 'other')], { room: 'other' }, { peerId: 'cam' }),
      // A chunk the decoder can't take (a type of its own; no timestamp): reset, a key frame asked for.
      on(1.55, [
        publish(0, '/video/relay/other/stream/cam', { seq: 1, chunkIndex: 0, totalChunks: 1, frameType: 'Delta', timestamp: 3, data: bytes(40, 30) }, 'stream'),
        publish(0, '/video/relay/other/stream/cam', { seq: 2, chunkIndex: 0, totalChunks: 1, frameType: 'key', data: bytes(40, 30) }, 'stream'),
      ], { room: 'other' }, { peerId: 'cam' }),
      on(1.6, [], { room: 'other', enabled: false }, { peerId: 'cam' }),
      on(1.7, [], { connectionId: '' }),
    ],
    // Direct mode: a stream address subscribed as given (its room and peer read from it for the
    // key-frame request), then one that isn't a relay address (a chunk with no sequence number asks
    // no one for a key frame); the relay drops and comes back.
    [
      on(1, [relay(), accept(0)], { videoMode: 'direct', address: '/video/relay/lobby/stream/s1' }),
      on(1.1, [...chunks('s1', 0, 'key', bytes(20, 10), 1, {}, 'lobby')], { videoMode: 'direct', address: '/video/relay/lobby/stream/s1' }),
      on(1.2, [], { videoMode: 'direct', address: '/cam/feed' }),
      on(1.3, [
        publish(0, '/cam/feed', { seq: 0, chunkIndex: 0, totalChunks: 1, frameType: 'key', timestamp: 0, data: bytes(8, 8) }, 'stream'),
        // No sequence number, and no peer to ask a key frame of.
        publish(0, '/cam/feed', { chunkIndex: 0, totalChunks: 1, frameType: 'key', data: bytes(8, 8) }, 'stream'),
      ], { videoMode: 'direct', address: '/cam/feed' }),
      on(1.4, [...drop(0), accept(1)], { videoMode: 'direct', address: '/cam/feed' }),
      on(2.5, [], { videoMode: 'direct', address: '/cam/feed' }),
      on(2.6, [], { videoMode: 'direct', address: '/cam/feed' }),
    ],
    // Two senders listed as it joins, the last one long gone: no picture, until the one that's there
    // announces itself; kept while its picture comes, whoever else announces; then its own leaving.
    [
      on(1, [relay(), accept(0)]),
      on(1.1, [presence('live', { isBroadcaster: true }), presence('gone', { isBroadcaster: true })]),
      on(1.2),
      on(1.3, [presence('live', { isBroadcaster: true }), presence('viewer', { isBroadcaster: false })]),
      on(1.4, [...chunks('live', 0, 'key', bytes(48, 32))]),
      on(1.5, [presence('gone', { isBroadcaster: true })]),
      on(1.6, [presence('live', null)]),
      on(1.7),
    ],
    // Thirty frames left unfinished: the oldest let go of as the thirty-first starts; two seconds
    // on, all of them.
    [
      on(1, [relay(), accept(0)], {}, { peerId: 'p' }),
      on(1.1, Array.from({ length: 31 }, (_, i) => chunks('p', 100 + i, 'key', bytes(10, 10), 2)[0]), {}, { peerId: 'p' }),
      // The first frame's other half starts it again (making room drops the next oldest, 101).
      on(1.2, [chunks('p', 100, 'key', bytes(10, 10), 2)[1]], {}, { peerId: 'p' }),
      on(3.5, [chunks('p', 131, 'key', bytes(10, 10), 2)[0], chunks('p', 100, 'key', bytes(10, 10), 2)[1], chunks('p', 130, 'key', bytes(10, 10), 2)[1]], {}, { peerId: 'p' }),
      on(3.6, [], {}, { peerId: 'p' }),
    ],
  ],
})
