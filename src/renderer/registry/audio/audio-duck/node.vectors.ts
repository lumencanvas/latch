/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): on the
 * fake audio (tests/helpers/fakeAudio.ts), which logs the Tone nodes made, wired and set.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean }

/** Frames 0.1 s apart, inputs as given, controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  return frames.map((f, i) => {
    now = { ...now, ...f.controls }
    return { inputs: f.inputs ?? {}, controls: now, stop: f.stop, t: 1 + i * 0.1 }
  })
}

const music = { $audio: 'music' }
const voice = { $audio: 'voice' }
const kick = { $audio: 'kick' }

export default defineVectors({
  net: [
    // Music alone, then keyed: the curve redrawn when depth or threshold change (a wired depth
    // too), release set when it changes, the key's level read each frame it's wired; the key
    // swapped, unwired, the music swapped; Stop and Play.
    story({ depth: 0.75, threshold: -30, release: 0.2 }, [
      {},
      { inputs: { audio: music } },
      { inputs: { audio: music, key: voice } },
      { inputs: { audio: music, key: voice } },
      { inputs: { audio: music, key: voice }, controls: { depth: 0.5 } },
      { inputs: { audio: music, key: voice, depth: 0.9 }, controls: { threshold: -12 } },
      { inputs: { audio: music, key: kick, depth: '0.3' }, controls: { release: 1.5 } },
      { inputs: { audio: music, key: kick }, controls: { release: 1.5, threshold: -90, depth: 4 } },
      { inputs: { audio: voice, key: null }, controls: { release: 0 } },
      { inputs: { audio: music, key: kick }, stop: true },
      { inputs: { audio: music, key: kick } },
    ]),
    // What isn't audio throws at the connect, once the old input is let go (a story ends there).
    story({}, [{ inputs: { audio: music, key: voice } }, { inputs: { audio: 3, key: voice } }]),
    story({}, [{ inputs: { audio: music, key: voice } }, { inputs: { audio: music, key: {} } }]),
    story({}, [{ inputs: { key: 0 } }]),
    story({ depth: 'x', threshold: null, release: NaN }, [{ inputs: { audio: null, key: voice } }, { inputs: {} }]),
  ],
})
