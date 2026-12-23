/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): recordings
 * written here, fetched by URL or through the library, decoded at 22.05 kHz by the fake's WAV
 * reader (tests/helpers/fakeDecode.ts, as the native host decodes) and mixed to mono, then heard
 * by the AI service (tests/helpers/fakeAi.ts), whose worker answers what the story says. The .mid
 * goes to the library and/or the downloads (tests/helpers/fakeNet.ts).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { wavFile } from '../../../../../tests/helpers/fakeDecode'

const wave = (n: number, k: number, amp = 0.8) => Array.from({ length: n }, (_, i) => Math.sin(i * k) * amp)

/** 16-bit stereo at 44.1 kHz: resampled to 22.05 kHz and mixed to mono. */
const STEREO = wavFile([wave(24, 0.4), wave(24, 1.3, 0.5)], 44100)
/** 24-bit mono at 22.05 kHz: as it is. */
const MONO = wavFile([wave(16, 0.7)], 22050, { bits: 24 })
const TEXT = new TextEncoder().encode('ID3 not a wave')

/** Notes read to three places (velocity two; 0.835 is just under), a drum hit with an empty name
 *  (none given), a tempo rounded to a tenth. */
const HEARD = {
  notes: [
    { t: 0.12345, dur: 1.0005, m: 60, v: 0.835 },
    { t: 2, dur: 0.25, m: 64.5, v: 1 },
  ],
  drums: [
    { t: 0.5, dur: 0.1, m: 36, v: 0.9, drum: 'kick' },
    { t: 1.0004, dur: 0.1, m: 42, v: 0.5, drum: '' },
  ],
  bpm: 117.25,
  midi: [77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 1, 224],
}
/** Nothing heard. */
const SILENCE = { notes: [], drums: [], bpm: 0, midi: [77, 84, 104, 100] }
/** Drums only. */
const BEAT = { notes: [], drums: [{ t: 0, dur: 0.05, m: 38, v: 0.7, drum: 'snare' }], bpm: 99.96, midi: [1, 2, 3] }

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
    // Convert with nothing picked is the error; a typed URL: fetched, decoded after the frame and
    // asked of the worker (a press while it's busy starts nothing), its progress reported, and its
    // notes landing two frames on: added to the files (Done that frame), saved by Save. Then the
    // other choices: drums only, tight, a tempo clamped to 300, a name cleaned, downloaded and not
    // added; both, loose, a tempo clamped to 0; nothing heard; drums alone.
    story({}, [
      {},
      { action: 'convert' },
      { controls: url('song'), inputs: { convert: true } },
      { inputs: { convert: true }, net: [ok(0, STEREO), { aiAnswer: HEARD }, { aiLandFrames: 2 }] },
      {},
      { net: [{ aiProgress: 30 }] },
      {},
      { action: 'save' },
      {},
      { controls: { listen: 'drums', detail: 'tight', tempo: 500, name: '  my:take*? ', toAssets: false, autoDownload: true }, action: 'convert' },
      { net: [ok(1, MONO)] },
      {},
      { net: [{ aiProgress: 120 }] },
      {},
      { controls: { listen: 'both', detail: 'loose', tempo: -5, name: '' }, inputs: { convert: 1 }, net: [{ aiAnswer: SILENCE }, { aiLandFrames: 1 }] },
      { net: [ok(2, STEREO)] },
      {},
      { controls: { listen: 'nonsense', detail: 7, tempo: 'fast', toAssets: true }, action: 'convert', net: [{ aiAnswer: BEAT }] },
      { net: [ok(3, MONO)] },
      {},
      {},
    ]),
    // Through the library: an id answered with a URL, a file that isn't a WAV (the decoder's
    // error), an id the library doesn't have; a wired URL over the picked file (a 404), an empty
    // wired one (the file shows through; a failed fetch); the worker failing; the library refusing
    // the .mid (the notes stay, the error says so, Save still has it).
    story({ file: 'asset_song' }, [
      { net: [{ asset: ['asset_song', 'https://audio.test/song.wav'] }], action: 'convert' },
      {},
      { net: [ok(0, TEXT)] },
      {},
      { controls: { file: 'asset_gone' }, action: 'convert' },
      {},
      {},
      { inputs: { url: 'https://audio.test/missing.wav' }, wired: ['url'], action: 'convert' },
      { net: [{ respond: 1, status: 404, body: 'Not found' }] },
      { inputs: { url: '' }, wired: ['url'], controls: { file: 'asset_song' }, action: 'convert' },
      {},
      { net: [{ fail: 2, error: 'Failed to fetch' }] },
      { net: [{ aiInferFail: 'Out of memory' }], action: 'convert' },
      {},
      { net: [ok(3, MONO)] },
      {},
      { net: [{ aiInferFail: null }, { aiAnswer: HEARD }, { assetRefuse: 'The quota has been exceeded.' }], action: 'convert' },
      {},
      { net: [ok(4, STEREO)] },
      {},
      { action: 'save' },
      { net: [{ assetRefuse: null }] },
    ]),
    // Stop while the file loads: the load still finishes (fetched and decoded) but goes no further,
    // and the node starts clean (Save has nothing); Stop while the worker listens: its answer is
    // dropped (no file, no name read); a third convert lands.
    story({ ...url('a'), autoDownload: true }, [
      { net: [{ aiAnswer: HEARD }, { aiLandFrames: 2 }], action: 'convert' },
      { stop: true },
      { net: [ok(0, MONO)] },
      { action: 'save' },
      { action: 'convert' },
      { net: [ok(1, MONO)] },
      { net: [{ aiProgress: 50 }] },
      { stop: true },
      { net: [{ aiProgress: 80 }] },
      {},
      { action: 'convert' },
      { net: [ok(2, STEREO)] },
      {},
      {},
      {},
    ]),
  ],
})
