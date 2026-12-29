/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): its audio
 * input on the fake audio (tests/helpers/fakeAudio.ts), whose FFT reads noise in dB from what
 * feeds it, or silence (−Infinity) from a `silence…` source.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const story = (frames: Array<{ audio?: unknown; stop?: boolean }>): Step[] =>
  frames.map((f, i) => ({ inputs: { audio: f.audio ?? null }, controls: { barCount: 16 }, stop: f.stop, t: 1 + i * 0.1 }))

const mic = { $audio: 'mic' }

export default defineVectors({
  net: [
    // An FFT made on the first audio and read each frame; another source swaps it; unwired lets
    // it go; silence reads −Infinity; Stop lets it go, Play makes one again.
    story([
      {},
      { audio: mic },
      { audio: mic },
      { audio: { $audio: 'synth' } },
      { audio: 0 },
      { audio: { $audio: 'silence' } },
      { audio: mic, stop: true },
      { audio: mic },
      { audio: 'mic' },
    ]),
    // An object with a `connect` that isn't one: the old FFT let go, a new one made, then it
    // throws.
    story([{ audio: mic }, { audio: { connect: 'yes' } }]),
  ],
})
