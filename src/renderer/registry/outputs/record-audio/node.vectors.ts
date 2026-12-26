/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): compressed
 * takes on the fake recorder (tests/helpers/fakeRecorder.ts), whose files land as the next frame
 * begins, and WAV takes on fakeAudio's PCM tap, whose blocks come as the clock moves on and whose
 * last one ends the take (its file made and saved before the frame).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const SAW = { $audio: 'saw:220' }
/** A frame `f` of a story: 0.05 s apart from 1 s, the clocks moving with it. */
const at = (f: number, inputs: Record<string, unknown>, controls: Record<string, unknown>, extra: Partial<Step> = {}): Step => {
  const t = 1 + f * 0.05
  return { inputs, controls, dt: 0.05, t, frame: f, perfNow: t * 1000, ...extra }
}
const story = (controls: Record<string, unknown>, frames: Array<[Record<string, unknown>, Partial<Step>?]>): Step[] =>
  frames.map(([inputs, extra], f) => at(f, inputs, {}, { ...extra, controls: { ...controls, ...extra?.controls } }))

export default defineVectors({
  net: [
    // Compressed takes of LATCH's sound: Record, Stop; the file lands, is saved, and Done fires.
    // Then the wired sound, kept rather than downloaded, under a name of its own, and Save; then a
    // take the transport's Stop ends, saved as it stops whatever Auto-download says.
    story({}, [
      [{}],
      [{ record: 1 }],
      [{ record: 0 }],
      [{ stop: 1 }],
      [{ stop: 0 }],
      [{}],
      [{ audio: SAW, record: 1 }, { controls: { autoDownload: false, filename: 'take {date} at {time}?' } }],
      [{ audio: SAW, record: 0 }, { controls: { autoDownload: false, filename: 'take {date} at {time}?' } }],
      [{ audio: SAW, stop: 1 }, { controls: { autoDownload: false, filename: 'take {date} at {time}?' } }],
      [{ audio: SAW, stop: 0 }, { controls: { autoDownload: false, filename: 'take {date} at {time}?' } }],
      [{ audio: SAW }, { action: 'save', controls: { autoDownload: false } }],
      [{ audio: SAW, record: 1 }, { controls: { autoDownload: false, filename: 'cut' } }],
      [{ audio: SAW, record: 0 }, { controls: { autoDownload: false, filename: 'cut' }, stop: true }],
      [{ audio: SAW }],
      [{ audio: SAW }],
    ]),
    // The buttons: Save and Stop with nothing to do, Record (LATCH's sound, whatever is wired),
    // Record again while recording, Stop, which waits for the file, then Save. The recorder's
    // types: only Ogg (its file named for it), then none (the browser's own type), then one that
    // fails to start, which lets the sound go.
    story({ autoDownload: false }, [
      [{}, { action: 'save' }],
      [{}, { action: 'stop' }],
      [{ audio: SAW }, { action: 'record', net: [{ recTypes: ['audio/ogg;codecs=opus'] }] }],
      [{ audio: SAW }, { action: 'record' }],
      [{ audio: SAW }],
      [{ audio: SAW }, { action: 'stop' }],
      [{ audio: SAW }, { action: 'save' }],
      [{}, { net: [{ recTypes: [] }] }],
      [{ record: 1 }],
      [{ record: 0, stop: 1 }],
      [{ stop: 0 }],
      [{}, { net: [{ recFail: 'The operation is not supported.' }] }],
      [{ record: 1 }],
      [{ record: 0 }],
    ]),
    // A wired value that isn't sound: Tone can't connect it, and the frame throws.
    story({}, [
      [{ audio: 5 }],
      [{ audio: 5, record: 1 }],
    ]),
    // WAV: Record starts the tap after the frame (its worklet module loads), the sound's blocks
    // come as the clock moves on, Stop asks for the last one, and its arrival makes the file. Then
    // a wired value the tap can't take (it fails as it starts); then a take of LATCH's sound that
    // the transport's Stop ends, saved as it stops.
    story({ format: 'wav' }, [
      [{ audio: SAW }],
      [{ audio: SAW, record: 1 }],
      [{ audio: SAW, record: 0 }],
      [{ audio: SAW }],
      [{ audio: SAW }],
      [{ audio: SAW, stop: 1 }],
      [{ audio: SAW, stop: 0 }],
      [{ audio: SAW }],
      [{ audio: 'x', record: 1 }],
      [{ audio: 'x', record: 0 }],
      [{ record: 1 }, { controls: { filename: 'room' } }],
      [{ record: 0 }, { controls: { filename: 'room' } }],
      [{}, { controls: { filename: 'room' } }],
      [{}, { controls: { filename: 'room' } }],
      // A block comes as it stops: one from before the Stop, not the last.
      [{}, { stop: true }],
      [{}],
      [{}],
    ]),
  ],
})
