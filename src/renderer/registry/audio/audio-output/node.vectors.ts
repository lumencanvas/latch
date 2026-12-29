/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): on the
 * fake audio (tests/helpers/fakeAudio.ts), its gain into the master and its input wired into it.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean }

const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    return { inputs: f.inputs ?? {}, controls: now, stop: f.stop }
  })
}

export default defineVectors({
  net: [
    // Nothing in, then a source, its volume in dB, muted and back, another source (the first
    // disconnected), the same again (nothing done), none, and Stop and Play.
    story({ volume: 0, mute: false }, [
      {},
      { inputs: { audio: { $audio: 'src' } } },
      { inputs: { audio: { $audio: 'src' } }, controls: { volume: -12 } },
      { inputs: { audio: { $audio: 'src' } }, controls: { mute: true } },
      { inputs: { audio: { $audio: 'src' } }, controls: { mute: false, volume: 6 } },
      { inputs: { audio: { $audio: 'other' } } },
      { inputs: { audio: { $audio: 'other' } } },
      { inputs: { audio: null } },
      { inputs: { audio: { $audio: 'src' } }, stop: true },
      { inputs: { audio: { $audio: 'src' } }, controls: { volume: NaN } },
      { inputs: { audio: { $audio: 'src' } }, controls: { volume: NaN } },
    ]),
    // Something that isn't audio after a source (a throw ends a story): an object with a
    // `connect` that isn't a function (the source let go first), and a number with a new volume
    // (the gain set first).
    story({ volume: -6, mute: false }, [{ inputs: { audio: { $audio: 'src' } } }, { inputs: { audio: { connect: 1 } } }]),
    story({ volume: -6, mute: false }, [{ inputs: { audio: { $audio: 'src' } } }, { inputs: { audio: 7 }, controls: { volume: 3 } }]),
  ],
})
