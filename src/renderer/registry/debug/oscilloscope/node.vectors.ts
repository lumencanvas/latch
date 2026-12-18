/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): its audio
 * input on the fake audio (tests/helpers/fakeAudio.ts), whose waveform reads noise from what feeds
 * it, or silence (0) from a `silence…` source.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { audio?: unknown; signal?: unknown; stop?: boolean }

const story = (frames: Frame[]): Step[] =>
  frames.map((f, i) => ({ inputs: { audio: f.audio ?? null, signal: f.signal }, controls: {}, stop: f.stop, t: 1 + i * 0.1 }))

const mic = { $audio: 'mic' }
const synth = { $audio: 'synth' }

export default defineVectors({
  net: [
    // A signal, then audio: an analyser made on it and read each frame; another source swaps
    // the analyser; unwired lets it go; silence reads 0; Stop lets it go, Play makes one again.
    story([
      { signal: 0.5 },
      { audio: mic },
      { audio: mic, signal: 3 },
      { audio: synth },
      { audio: synth },
      { signal: -1 },
      { audio: { $audio: 'silence' } },
      { audio: mic, stop: true },
      { audio: mic },
      { audio: 0, signal: 'x' },
    ]),
    // An object with a `connect` that isn't one: the old analyser let go, a new one made, then
    // it throws (a throw ends a story, so one each).
    story([{ audio: mic }, { audio: { connect: 1 } }]),
    story([{ audio: { connect: true, disconnect: true } }]),
  ],
})
