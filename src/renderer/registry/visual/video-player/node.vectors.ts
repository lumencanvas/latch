/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): video files
 * played by the fake's `<video>` (tests/helpers/fakeCamera.ts), which loads what the story says a
 * URL is and plays on as the story says time passes; its frames uploaded into a texture
 * (tests/helpers/fakeGfx.ts) and its sound routed through a Gain to the master
 * (tests/helpers/fakeAudio.ts).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

const CLIP = 'https://video.test/clip.mp4'
const OTHER = 'https://video.test/other.mp4'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; net?: Step['net'] }

/** Frames 0.1 s apart from 1 s, controls carried over, inputs as given, nothing wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? [], stop: f.stop, t, net: f.net }
  })
}

export default defineVectors({
  net: [
    // Nothing until a URL; the clip opened (its sound routed, the element at full level), loaded
    // the frame after (its texture made, then uploaded each frame); Play and Pause on their rises;
    // seeks clamped to the clip, a repeated one ignored; faster and not looping, played to its end
    // (paused there); looping, played round; volume through the Gain; the URL emptied (the clip
    // plays on, nothing out); another URL that doesn't load (the old one closed, its sound's route
    // made again for the new one); Stop, and Play again.
    story({}, [
      {},
      { controls: { url: CLIP }, net: [{ videoFile: [CLIP, [10, 64, 36]] }] },
      {},
      { inputs: { play: true } },
      { inputs: { play: true }, net: [{ videoPlayed: 2.5 }] },
      { inputs: { play: false, pause: 1 } },
      { inputs: { seek: 4 } },
      { inputs: { seek: 4 } },
      { inputs: { seek: 20 } },
      { inputs: { seek: -5 } },
      { inputs: { seek: 3, play: true }, controls: { playbackRate: 2, loop: false } },
      { inputs: { seek: 3 }, net: [{ videoPlayed: 4 }] },
      { inputs: { seek: 1 }, controls: { loop: true } },
      { inputs: { seek: 1, play: 1 } },
      { inputs: { seek: 1 }, net: [{ videoPlayed: 5 }], controls: { playbackRate: 2.005 } },
      { controls: { volume: 0, playbackRate: 0.5 } },
      { controls: { volume: 0.8, url: '' } },
      { controls: { url: OTHER } },
      {},
      { stop: true },
      {},
    ]),
    // Autoplay, silent from the start (muted until routed); a seek before the clip loads waits for
    // it; a wired URL over the typed one, then an empty wired one (no video: `??` keeps it); Stop
    // while it loads.
    story({ url: CLIP, autoplay: true, volume: 0 }, [
      { inputs: { seek: 5 }, net: [{ videoFile: [CLIP, [8, 32, 32]] }] },
      { inputs: { seek: 5 } },
      { inputs: { seek: 5 }, net: [{ videoPlayed: 1 }] },
      { inputs: { url: OTHER }, wired: ['url'], net: [{ videoFile: [OTHER, [2, 16, 8]] }] },
      { inputs: { url: OTHER }, wired: ['url'] },
      { inputs: { url: '' }, wired: ['url'] },
      { inputs: { url: CLIP }, wired: ['url'], stop: true },
      {},
    ]),
  ],
})
