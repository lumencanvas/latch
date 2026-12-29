/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio, where the real bellowsjs posts its kernel messages and the fake decodes WAV
 * files (tests/helpers/fakeDecode.ts) as the native host does. Its generated grid cases are
 * skipped (grid.test.ts `KERNEL_NODES`), so these carry it: files written here, fetched by URL or
 * through the library, decoded at 48 kHz, mixed to mono and played as grains.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { wavFile } from '../../../../../tests/helpers/fakeDecode'

const wave = (n: number, k: number, amp = 0.8) => Array.from({ length: n }, (_, i) => Math.sin(i * k) * amp)

/** 16-bit mono at 22050 Hz: resampled to 48 kHz. */
const MONO = wavFile([wave(30, 0.4)], 22050)
/** 24-bit stereo at 48 kHz: mixed to mono as it is. */
const STEREO = wavFile([wave(20, 0.3), wave(20, 0.9, 0.5)], 48000, { bits: 24 })
/** 32-bit float, extensible, at 96 kHz. */
const FLOAT = wavFile([wave(40, 0.2)], 96000, { float: true, extensible: true })
/** 8-bit at 8 kHz. */
const BYTE = wavFile([wave(6, 1.1)], 8000, { bits: 8 })
const TEXT = new TextEncoder().encode('ID3 not a wave')

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; net?: Step['net'] }

/** Frames 0.1 s apart from 1 s, controls carried over, wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop, t, net: f.net }
  })
}

/** Fetch `n` answered with a file. */
const ok = (n: number, bytes: Uint8Array) => ({ respond: n, status: 200, bytes: [...bytes] })
const url = (name: string) => ({ url: `https://audio.test/${name}.wav` })

export default defineVectors({
  net: [
    // A file by URL: fetched, decoded after the frame, the kernel booted, its grains registered
    // and a voice made; played by trigger (the note's length clamped), a chord held by the gate
    // (strings, a fraction, one out of range, a null; a chord filtered to nothing holds nothing)
    // and let go; params changed (ramped, and the stepped ones set: Reverse, Root Note rounded),
    // clamped; the mix changed and clamped; the note from Root Note when none is wired; another
    // file (the old channel let go of) and back (its grains already on the kernel: a voice only);
    // Stop and Play (a new kernel: the grains sent again, nothing fetched again); cleared;
    // unwired.
    story({ ...url('mono'), length: 0.01 }, [
      {},
      { net: [ok(0, MONO)] },
      {},
      {},
      { inputs: { trigger: true, note: 60, velocity: 64 } },
      { inputs: { notes: [60, 64.5, 200, '62', null], gate: true } },
      { inputs: { notes: [60, 64.5, 200, '62', null], gate: true } },
      { inputs: { notes: [60], gate: false } },
      { inputs: { notes: [300, 'x'], gate: true } },
      { controls: { position: 0.75, grainSize: 900, density: 0.1, reverse: 1, baseNote: 61.6, spray: -1, pitch: 2 } },
      { controls: { pitchJitter: 3, spread: 0.2, level: 0.5, gain: 5, pan: -3 } },
      { inputs: { trigger: true }, controls: { length: 2 } },
      { controls: url('stereo') },
      { net: [ok(1, STEREO)] },
      {},
      { controls: url('mono') },
      { stop: true },
      {},
      {},
      { inputs: { trigger: true, note: 72, velocity: 0.3 } },
      { controls: { url: '' }, wired: [] },
      {},
    ]),
    // The other formats (float at 96 kHz, extensible; 8-bit at 8 kHz), a file that isn't a WAV
    // (the decoder's error), a 404, a failed fetch; through the library: an id answered with a
    // URL, one the library doesn't have; a wired URL over the picked file, and an empty wired one
    // (the file shows through). Stop drops the failed files (tried again on Play) and keeps the
    // decoded.
    story({ file: 'asset_harp' }, [
      { net: [{ asset: ['asset_harp', 'https://audio.test/harp.wav'] }] },
      {},
      { net: [ok(0, FLOAT)] },
      {},
      {},
      { controls: url('byte') },
      { net: [ok(1, BYTE)] },
      {},
      { controls: url('text') },
      { net: [ok(2, TEXT)] },
      {},
      { controls: url('missing') },
      { net: [{ respond: 3, status: 404, body: 'Not found' }] },
      { controls: url('down') },
      { net: [{ fail: 4, error: 'Failed to fetch' }] },
      { controls: { url: '', file: 'asset_gone' } },
      {},
      { inputs: { url: 'https://audio.test/byte.wav' } },
      { inputs: { url: '' }, controls: { file: 'asset_harp' } },
      { controls: url('text') },
      { stop: true },
      {},
      { net: [ok(5, TEXT)] },
      { controls: url('byte') },
    ]),
    // The cache: past six files, the oldest no node wants go (a load let go of while it waits
    // isn't put back when it lands: asked again, it's fetched again); the one the node wants
    // stays, even past six.
    story(url('a'), [
      {},
      { controls: url('b') },
      { controls: url('c') },
      { controls: url('d') },
      { controls: url('e') },
      { controls: url('f') },
      { controls: url('g') },
      { net: [ok(0, MONO), ok(6, BYTE)] },
      {},
      { controls: url('a') },
      { net: [ok(7, STEREO)] },
      {},
      { controls: url('g') },
    ]),
  ],
})
