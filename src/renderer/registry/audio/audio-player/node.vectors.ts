/**
 * This node's own scenarios for the vector recorder (see tests/helpers/vectorScenarios.ts),
 * played on the fake audio: Tone's Player as tests/helpers/fakeAudio.ts has it (Tone 15's state
 * timeline, its sources' ends as the clock moves on), files fetched and decoded as WAV
 * (tests/helpers/fakeDecode.ts), bellows' offline pitch shift as the app imports it, and
 * recordings through PCM capture's worklet. The grid skips it (grid.test.ts `NO_GRID`): its
 * file loads through the network and the decoder, which only stories script.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { wavFile } from '../../../../../tests/helpers/fakeDecode'

const wave = (n: number, k: number, amp = 0.6) => Array.from({ length: n }, (_, i) => Math.sin(i * k) * amp)

/** A quarter second of stereo at 8 kHz (decoded at 48 kHz: 12,000 frames). */
const CLIP = wavFile([wave(2000, 0.05), wave(2000, 0.11, 0.4)], 8000)
/** A fifth of a second, mono at 16 kHz. */
const SHORT = wavFile([wave(3200, 0.2)], 16000)
/** Just over a minute, 8-bit mono at 1 kHz: too long to pitch. */
const LONG = wavFile([wave(61000, 0.01)], 1000, { bits: 8 })
const TEXT = new TextEncoder().encode('ID3 not a wave')

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean; net?: Step['net'] }

/** Frames 0.1 s apart from 1 s, controls carried over. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: Object.keys(f.inputs ?? {}), stop: f.stop, t, net: f.net }
  })
}

/** Fetch `n` answered with a file. */
const ok = (n: number, bytes: Uint8Array) => ({ respond: n, status: 200, bytes: [...bytes] })
const url = (name: string) => `https://audio.test/${name}.wav`
const mic = { $audio: 'mic' }

export default defineVectors({
  net: [
    // A clip by URL: fetched, decoded after the frame, loaded; played (a held Play doesn't
    // restart it), to its end at its rate; Tone's quirks kept: Speed set after the end cancels
    // the end that passed (the state is started again, with nothing playing), and Loop turned on
    // cancels a Stop that passed the same way, so Play then does nothing; stopped and played
    // looping between loop points, slowed while looping, Loop turned off (it plays on to the
    // clip's end, then stops); Position (its first value only marks it) jumps, Reverse mirrors,
    // Volume; Stop and Play (fetched again).
    story({ url: url('clip') }, [
      {},
      { net: [ok(0, CLIP)] },
      {},
      { inputs: { play: true } },
      { inputs: { play: true } },
      { inputs: { play: false } },
      {},
      { controls: { playbackRate: 1.5 } },
      { inputs: { stop: true } },
      { inputs: { stop: false }, controls: { loop: true, loopStart: 0.05, loopEnd: 0.2 } },
      { inputs: { play: true } },
      { inputs: { play: false, stop: true } },
      { inputs: { stop: false, play: true } },
      {},
      {},
      {},
      { controls: { playbackRate: 0.5 } },
      { controls: { loop: false } },
      {},
      {},
      {},
      {},
      { inputs: { position: 0.5 } },
      { inputs: { position: 0.8 } },
      { inputs: { position: 0.8 }, controls: { reverse: true } },
      { inputs: { position: 0.3 } },
      { controls: { volume: -6, loopStart: 0.3, loopEnd: 0.1 } },
      { controls: { loop: true } },
      {},
      { stop: true },
      {},
      { net: [ok(1, CLIP)] },
      {},
    ]),
    // Loads that fail (a 404, a failed fetch, a file that isn't audio), each the error shown and
    // the player let go of; Autoplay; a URL changed while one loads (the old player let go of: its
    // file still lands, and Tone still calls back, so Loading goes false while the new one loads);
    // the new one autoplays as it loads; a wired URL over the control; an empty wired one keeps
    // the player.
    story({ url: url('missing'), autoplay: true }, [
      {},
      { net: [{ respond: 0, status: 404, body: 'Not found' }] },
      {},
      { controls: { url: url('down') } },
      { net: [{ fail: 1, error: 'Failed to fetch' }] },
      { controls: { url: url('text') } },
      { net: [ok(2, TEXT)] },
      {},
      { controls: { url: url('clip') } },
      { controls: { url: url('short') } },
      { net: [ok(3, CLIP)] },
      {},
      { net: [ok(4, SHORT)] },
      {},
      {},
      { inputs: { url: url('clip') } },
      { inputs: { url: url('clip') }, net: [ok(5, CLIP)] },
      { inputs: { url: '' } },
      {},
    ]),
    // Pitch: worked out once it holds still (150 ms), from a copy of the clip, swapped in where
    // the clip is while it plays (before the frame's own settings: Volume here), where it was
    // reckoned at the Speed of the frame that asked (Speed changed while it waits); a setting
    // changed before it's done supersedes it; back to 0 the copy comes back at once; reversed,
    // the pitched copy is reversed as it's given; Stop; a clip over a minute can't be pitched.
    // The steps are ones whose `Math.pow(2, k / 12)` every platform rounds alike (not -6, -3, 9,
    // 10 or 11: V8 takes pow from the platform's libm, and glibc rounds those differently).
    story({ url: url('clip'), loop: true }, [
      {},
      { net: [ok(0, CLIP)] },
      {},
      { inputs: { play: true } },
      { controls: { pitch: 3 } },
      {},
      { controls: { volume: -3 } },
      { controls: { pitch: -5 } },
      { controls: { pitch: 7 } },
      { controls: { playbackRate: 1.5 } },
      {},
      { controls: { pitch: 0 } },
      { controls: { reverse: true } },
      { controls: { pitch: 2 } },
      {},
      {},
      { stop: true },
      { controls: { url: url('long'), pitch: 4, reverse: false } },
      { net: [ok(2, LONG)] },
      {},
      {},
    ]),
    // Recording: Record with nothing wired says so; wired, Record starts a capture (its worklet
    // made after the frame), its blocks arrive as the clock moves on, Record again finishes it
    // (the last part flushed a frame later) into a new player; played; recorded again while it
    // plays (into the same player, finished by Stop); recording at Stop and Play: the take
    // finishes for no one; a number into Record from can't be connected (the capture fails).
    story({}, [
      { inputs: { record: true } },
      { inputs: { record: false, audio: mic } },
      { inputs: { record: true, audio: mic } },
      { inputs: { record: false, audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { record: true, audio: mic } },
      { inputs: { record: false, audio: mic } },
      { inputs: { play: true, audio: mic } },
      { inputs: { play: false, record: true, audio: mic } },
      { inputs: { record: false, audio: mic } },
      { inputs: { stop: true, audio: mic } },
      { inputs: { stop: false, audio: mic } },
      { inputs: { record: true, audio: mic } },
      { inputs: { record: false, audio: mic } },
      { inputs: { audio: mic }, stop: true },
      { inputs: { audio: mic } },
      { inputs: { audio: mic } },
      { inputs: { record: true, audio: 5 } },
      { inputs: { record: false, audio: 5 } },
    ]),
  ],
})
