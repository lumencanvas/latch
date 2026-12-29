/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): songs
 * written here, fetched by URL or through the library, decoded at 44.1 kHz stereo by the fake's
 * WAV reader (tests/helpers/fakeDecode.ts, as the native host decodes), and split by the AI
 * service (tests/helpers/fakeAi.ts), whose worker answers the stems the story says. Each stem is
 * a Tone player on its own output (tests/helpers/fakeAudio.ts).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { wavFile } from '../../../../../tests/helpers/fakeDecode'

const wave = (n: number, k: number, amp = 0.8) => Array.from({ length: n }, (_, i) => Math.sin(i * k) * amp)

/** 16-bit stereo at 44.1 kHz: as it is. */
const STEREO = wavFile([wave(24, 0.4), wave(24, 1.3, 0.5)], 44100)
/** 24-bit mono at 22.05 kHz: resampled, its one channel both sides. */
const MONO = wavFile([wave(16, 0.7)], 22050, { bits: 24 })
const TEXT = new TextEncoder().encode('ID3 not a wave')

/** Drums, bass, other and vocals, each [left, right]: other's right shorter than its left (the
 *  rest silent), vocals' longer (cut to the left's length). */
const STEMS = [
  [[0.1, 0.2, 0.3], [0.3, 0.2, 0.1]],
  [[-0.5, 0, 0.5], [0.25, 0.25, 0.25]],
  [[1, -1, 0.123456789], [0.5]],
  [[0.01, 0.02], [0.03, 0.04, 0.05]],
]
/** Another split, so the players are made again. */
const AGAIN = [[[0.4], [0.4]], [[0.3], [0.3]], [[0.2], [0.2]], [[0.1], [0.1]]]

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; action?: string; net?: Step['net'] }

/** Frames 0.1 s apart from 1 s, controls carried over, nothing wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? [], stop: f.stop, action: f.action, t, net: f.net }
  })
}

/** Fetch `n` answered with a file. */
const ok = (n: number, bytes: Uint8Array) => ({ respond: n, status: 200, bytes: [...bytes] })
const url = (name: string) => ({ url: `https://audio.test/${name}.wav` })

export default defineVectors({
  net: [
    // Separate with nothing picked is the error; a typed URL: fetched, decoded after the frame and
    // split (a press while it's busy starts nothing), the model's download then the separation
    // reported; the stems land three frames on, each a player on its output, and play together
    // (Play When Ready, looping). Play, Stop and Loop; a second split at Best (the old players
    // let go of), Play When Ready off when pressed (turned on before it lands: not played).
    story({}, [
      {},
      { action: 'separate' },
      { controls: url('song'), inputs: { separate: true } },
      { inputs: { separate: 1 }, net: [ok(0, STEREO), { aiAnswer: STEMS }, { aiLandFrames: 3 }] },
      { net: [{ aiProgress: 20 }] },
      { net: [{ aiProgress: 75 }] },
      {},
      {},
      { action: 'play' },
      { action: 'stop' },
      { controls: { loop: false } },
      { controls: { quality: 'best', autoPlay: false }, action: 'separate', net: [{ aiAnswer: AGAIN }, { aiLandFrames: 2 }] },
      { controls: { autoPlay: true }, net: [ok(1, MONO)] },
      {},
      {},
      { inputs: { play: true } },
      { inputs: { play: true, stop: 1 } },
      { controls: { quality: 'nonsense', loop: 'true' } },
    ]),
    // Through the library: an id answered with a URL, a file that isn't a WAV (the decoder's
    // error), an id the library doesn't have; a wired URL over the picked file (a 404), an empty
    // wired one (the file shows through; a failed fetch); the worker failing, then splitting.
    story({ file: 'asset_song' }, [
      { net: [{ asset: ['asset_song', 'https://audio.test/song.wav'] }], action: 'separate' },
      {},
      { net: [ok(0, TEXT)] },
      {},
      { controls: { file: 'asset_gone' }, action: 'separate' },
      {},
      {},
      { inputs: { url: 'https://audio.test/missing.wav' }, wired: ['url'], action: 'separate' },
      { net: [{ respond: 1, status: 404, body: 'Not found' }] },
      { inputs: { url: '' }, wired: ['url'], controls: { file: 'asset_song' }, action: 'separate' },
      {},
      { net: [{ fail: 2, error: 'Failed to fetch' }] },
      { net: [{ aiInferFail: 'Out of memory' }], action: 'separate' },
      {},
      { net: [ok(3, MONO)] },
      {},
      { net: [{ aiInferFail: null }, { aiAnswer: STEMS }], action: 'separate' },
      {},
      { net: [ok(4, STEREO)] },
      {},
      {},
    ]),
    // Stop while the song loads: the load still finishes (fetched and decoded), goes no further,
    // and the node starts clean (its outputs made again); Stop while it's split: the separation
    // cancelled and its stems dropped as they land; a third split lands and plays, and Stop lets
    // its players go (Play then has nothing).
    story(url('a'), [
      { net: [{ aiAnswer: STEMS }, { aiLandFrames: 2 }], action: 'separate' },
      { stop: true },
      { net: [ok(0, MONO)] },
      { action: 'separate' },
      { net: [ok(1, MONO)] },
      { net: [{ aiProgress: 30 }] },
      { stop: true },
      { net: [{ aiProgress: 90 }] },
      { action: 'separate' },
      { net: [ok(2, STEREO)] },
      {},
      {},
      { stop: true },
      { action: 'play' },
      {},
    ]),
  ],
})
