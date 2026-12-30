/**
 * Stories on a scripted relay (tests/helpers/claspStory.ts), recorded by
 * tests/unit/vectors/net.test.ts for the native replay: a `<video>` or a texture drawn at the
 * quality's size, encoded by the fake's toy codec (tests/helpers/fakeCodecs.ts: what it makes of
 * a frame lands before the next) and streamed in chunks on the node's own client, a session of
 * its own (socket 1 here, the shared connection's being socket 0).
 */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { accept, at, drop, publish, refuse, relay } from '../../../../../tests/helpers/claspStory'

const C = { connectionId: 'relay' }
/** A frame at t seconds, `performance.now()` read as t (a frame's timestamp is taken from it). */
const on = (t: number, net: Parameters<typeof at>[1] = [], controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) => ({
  ...at(t, net, inputs, { ...C, ...controls }),
  perfNow: t * 1000,
})

const VIDEO = { video: { $video: [320, 240] } }
const keyAsked = (n: number, session: string, room = 'default') => publish(n, `/video/relay/${room}/request-keyframe/${session}`, null)

export default defineVectors({
  intervals: true,
  net: [
    // A <video> sent from Start: its own client dialled, presence announced, a key frame first;
    // what's encoded streamed as it lands; a key frame a receiver asks for; the encoder's queue
    // full; a frame past one chunk's length; the rate after a second; presence again after five;
    // Stop and Start again on a new client, which the relay drops (everything stopped, the address
    // cleared); the flow stopped.
    [
      on(1, [relay(), accept(0)], {}, VIDEO),
      on(1.1, [accept(1, 'send-1')], {}, { ...VIDEO, start: true }),
      on(1.2, [], {}, VIDEO),
      on(1.3, [keyAsked(1, 'send-1')], {}, VIDEO),
      on(1.4, [{ encodeQueue: 5 }], {}, VIDEO),
      on(1.5, [{ encodeQueue: 0 }, { encodedSize: 40_000 }], {}, VIDEO),
      on(2.2, [{ encodedSize: 64 }], {}, VIDEO),
      on(6.2, [], {}, VIDEO),
      on(6.3, [], {}, { ...VIDEO, stop: true }),
      on(6.4, [accept(2, 'send-2')], {}, { ...VIDEO, start: true }),
      on(6.5, [...drop(2)], {}, VIDEO),
      on(6.6, [], {}, VIDEO),
      { ...on(6.7, [accept(3)]), stop: true },
      on(6.8, [], {}, VIDEO),
    ],
    // A render's texture, started by Auto Start at low quality on a stream address of its own,
    // the hardware config not supported: its `image` is no picture, so nothing is drawn or sent;
    // high quality; disabled; no connection.
    [
      on(1, [relay(), accept(0), accept(1, 'send-a'), { texture: ['a', 64, 48] }, { codecUnsupported: true }], { autoStart: true, quality: 'low', streamAddress: '/my/stream' }, { texture: { $texture: 'a' } }),
      on(1.1, [], { autoStart: true, quality: 'low', streamAddress: '/my/stream' }, { texture: { $texture: 'a' } }),
      on(1.2, [], { autoStart: true, quality: 'high', streamAddress: '/my/stream' }, { texture: { $texture: 'a' }, ...VIDEO }),
      on(1.3, [], { autoStart: true, quality: 'high', streamAddress: '/my/stream' }, { ...VIDEO }),
      on(1.4, [], { enabled: false }, VIDEO),
      on(1.5, [], { connectionId: '' }, VIDEO),
    ],
    // The send client refused, then let in on the next Start; a frame too soon after the last to
    // encode at 30 fps; presence again after five seconds and after ten; the encoder failing
    // (everything stopped); a relay that won't connect.
    [
      on(1, [relay(), accept(0), refuse(1)], {}, { ...VIDEO, start: true }),
      on(1.1, [accept(2, 'send-b')], {}, { ...VIDEO, start: true }),
      on(1.12, [], {}, VIDEO),
      on(1.2, [], {}, VIDEO),
      on(6.2, [], {}, VIDEO),
      on(11.2, [], {}, VIDEO),
      on(11.3, [{ encodeError: true }], {}, VIDEO),
      on(11.4, [], {}, VIDEO),
      on(11.5, [], { connectionId: 'nowhere' }, VIDEO),
    ],
    // Stream addresses typed: one in a room names the sender there, whatever the Room (a receiver goes
    // by its presence, and asks it for a key frame); one this node made and once kept, for the same
    // room, stands, and for another room is made again; ones that aren't a room's. Stop, and Play again.
    ...[
      '/video/relay/lobby/stream/stage',
      '/video/relay/default/stream/664ff059-bdb8-460a-b490-0afa45e65350',
      '/video/relay/lobby/stream/664ff059-bdb8-460a-b490-0afa45e65350',
      '/video/relay/lobby/stream/664ff059-bdb8-460a-b490-0afa45e6535',
      '/video/relay/lobby/stream/a/b',
      '/video/relay//stream/a',
    ].map((streamAddress, i) => [
      on(1, [relay(), accept(0), accept(1, 'send-f')], { autoStart: true, streamAddress }, VIDEO),
      on(1.1, [i < 1 ? keyAsked(1, 'stage', 'lobby') : keyAsked(1, 'send-f')], { autoStart: true, streamAddress }, VIDEO),
      { ...on(1.2, [accept(2), accept(3, 'send-g')], { autoStart: true, streamAddress }, VIDEO), stop: true },
    ]),
    // The encoder failing under Auto Start: said, and not tried again (a new client each time) until
    // five seconds on, when it works; failing once more, Start doesn't wait.
    [
      on(1, [relay(), accept(0), accept(1, 'send-c')], { autoStart: true }, VIDEO),
      on(1.1, [{ encodeError: true }], { autoStart: true }, VIDEO),
      on(1.2, [], { autoStart: true }, VIDEO),
      on(3, [{ encodeError: false }], { autoStart: true }, VIDEO),
      on(6.3, [accept(2, 'send-d')], { autoStart: true }, VIDEO),
      on(6.4, [], { autoStart: true }, VIDEO),
      on(6.5, [{ encodeError: true }], { autoStart: true }, VIDEO),
      on(6.6, [], { autoStart: true }, VIDEO),
      on(6.7, [{ encodeError: false }, accept(3, 'send-e')], { autoStart: true }, { ...VIDEO, start: true }),
      on(6.8, [], { autoStart: true }, VIDEO),
    ],
  ],
})
