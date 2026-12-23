/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): takes of a
 * story's textures on the fake recorder (tests/helpers/fakeRecorder.ts), which logs what was drawn
 * on the node's canvas over each take, and whose files land as the next frame begins.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

const textures: NetEvent[] = [
  { texture: ['a', 64, 48] },
  { texture: ['b', 32, 32] },
  { texture: ['flat', 0, 16] },
]
const A = { $texture: 'a' }
const B = { $texture: 'b' }
/** A frame `f` of a story: 0.05 s apart from 1 s, the clocks moving with it. */
const at = (f: number, inputs: Record<string, unknown>, controls: Record<string, unknown>, extra: Partial<Step> = {}): Step => {
  const t = 1 + f * 0.05
  return { inputs, controls, dt: 0.05, t, frame: f, perfNow: t * 1000, ...extra }
}
const story = (controls: Record<string, unknown>, frames: Array<[Record<string, unknown>, Partial<Step>?]>): Step[] =>
  frames.map(([inputs, extra], f) => at(f, inputs, controls, extra))

export default defineVectors({
  net: [
    // A video take of the wired texture, with LATCH's sound: Record, a new texture mid-take, Stop;
    // the file lands and is saved, and Done fires. Then a take at a clamped frame rate and a low
    // bit rate, without sound, that Stop (the transport) ends and saves; then sound that isn't.
    story({}, [
      [{ texture: A }, { net: textures }],
      [{ texture: A, record: 1 }],
      [{ texture: A, record: 0 }],
      [{ texture: B }],
      [{ texture: B, stop: 1 }],
      [{ texture: B, stop: 0 }],
      [{ texture: B }],
      [{ texture: A, record: 1 }, { controls: { fps: 90, quality: 0.2, sound: false, filename: 'take {date} at {time}?' } }],
      [{ texture: A, record: 0 }, { controls: { fps: 90, quality: 0.2, sound: false, filename: 'take {date} at {time}?' } }],
      [{ texture: A }, { stop: true }],
      [{ texture: A }],
      [{ texture: A }],
      // A wired value that isn't sound: Tone can't connect it, and the take doesn't start.
      [{ texture: A, audio: 5, record: 1 }],
      [{ texture: A, audio: 5, record: 0 }],
    ]),
    // Kept, not downloaded: Record pressed before anything was wired, then before the first frame
    // drew its texture, then once it had; Record again while recording; Stop pressed, which waits
    // for the file; Save. A texture with a side of 0 isn't drawn; Stop with no take.
    story({ autoDownload: false, filename: '' }, [
      [{}, { action: 'record' }],
      [{ texture: A }, { action: 'record', net: textures }],
      [{ texture: A }, { action: 'record' }],
      [{ texture: B }, { action: 'record' }],
      [{ texture: B }],
      [{ texture: B }, { action: 'stop' }],
      [{ texture: B }],
      [{ texture: B }, { action: 'save' }],
      [{ texture: { $texture: 'flat' } }],
      [{ texture: { $texture: 'flat' } }, { action: 'stop' }],
      [{ texture: { $texture: 'flat' }, stop: 1 }],
    ]),
    // The recorder: types it doesn't take (the browser's own then), one that fails to start, and
    // MP4 only (Safari's).
    story({ sound: false }, [
      [{ texture: A }, { net: [...textures, { recTypes: [] }] }],
      [{ texture: A, record: 1 }],
      [{ texture: A, stop: 1 }],
      [{ texture: A }, { net: [{ recFail: 'The operation is not supported.' }] }],
      [{ texture: A, record: 1 }],
      [{ texture: A }, { net: [{ recTypes: ['video/mp4'] }] }],
      [{ texture: A, record: 1 }],
      [{ texture: A, stop: 1 }],
      [{ texture: A }],
    ]),
    // A PNG sequence: a frame every 1/fps from Record, each encoded by the next frame; Stop on a
    // frame that's due adds it first, then zips what was taken once it's in.
    story({ format: 'png', fps: 10 }, [
      [{ texture: A }, { net: textures }],
      [{ texture: A, record: 1 }],
      [{ texture: B, record: 0 }],
      [{ texture: B }],
      [{ texture: A }],
      [{ texture: A }],
      [{ texture: B }],
      [{ texture: B, stop: 1 }],
      [{ texture: B, stop: 0 }],
      [{ texture: B }],
      // Stopped with its one frame in: zipped in the frame.
      [{ texture: A, record: 1 }],
      [{ texture: A, record: 0, stop: 1 }],
      [{ texture: A, stop: 0 }],
      // The transport's Stop between frames (zipped and saved as it stops), then as a frame
      // encodes (once it's in); then nothing wired to record.
      [{ texture: B, record: 1 }],
      [{ texture: B, record: 0 }],
      [{ texture: B }, { stop: true }],
      [{ texture: B, record: 1 }],
      [{ texture: B, record: 0 }, { stop: true }],
      [{ record: 1 }],
      [{ record: 0 }],
    ]),
  ],
})
