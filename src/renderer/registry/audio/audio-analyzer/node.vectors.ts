/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), whose FFT and meter read noise from what feeds them,
 * or silence from a `silence…` source.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean; dt?: number; perfNow?: number }

/** Frames `dt` apart (0.05 s unless one says), controls carried over, the clock in step unless one says. */
const story = (controls: Record<string, unknown>, frames: Frame[]): Step[] => {
  let now = { ...controls }
  let t = 1
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = Math.round((t + (f.dt ?? 0.05)) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, stop: f.stop, t, perfNow: f.perfNow ?? t * 1000 }
  })
}

const mic = { $audio: 'mic' }
const synth = { $audio: 'synth' }
const silence = { $audio: 'silence' }
const on = (audio: unknown, controls?: Record<string, unknown>, more: Frame = {}): Frame => ({ inputs: { audio }, controls, ...more })

export default defineVectors({
  net: [
    // Musical and Wide bands on a mic; smoothing clamped to 0–0.99, set again only when it moves,
    // anything not a number 0.8; the input swapped for another and back.
    story({ bands: 'music', smoothing: 0.5 }, [
      on(mic),
      on(mic),
      on(mic, { smoothing: 1 }),
      on(mic, { smoothing: -3 }),
      on(mic, { smoothing: 'abc' }),
      on(mic, { smoothing: '0.3', bands: 'wide' }),
      on(mic, { smoothing: null }),
      on(mic, { smoothing: [0.6], bands: 'WIDE' }),
      on(synth, { smoothing: 0.6 }),
      on(synth),
      on(mic, { bands: 'wide' }),
      on(silence),
      on(mic),
    ]),
    // The follower: Attack and Release ease Level; silence pulls it down to −100 dB, not −∞; a
    // clock that runs back steps by 0; Attack 0 jumps up, Release 0 drops; both 0 turn it off.
    story({ bands: 'music', attack: 0.05, release: 0.4 }, [
      on(mic),
      on(mic),
      on(mic, {}, { dt: 0.2 }),
      on(silence),
      on(silence),
      on(silence, {}, { dt: 1 }),
      on(mic, {}, { perfNow: 1000 }),
      on(mic),
      on(mic, { attack: 0 }),
      on(mic),
      on(silence),
      on(mic, { attack: 0.1, release: 0 }),
      on(silence),
      on(mic, { attack: 'slow', release: 'x' }),
      on(mic, { attack: '0.2', release: -1 }),
      on(silence),
      on(mic, { attack: 0, release: 0 }),
      on(mic, { release: 0.3 }, { stop: true }),
      on(mic),
      on(mic),
    ]),
    // Unwired it reads nothing and makes nothing; a swap lets go of the last input; Stop and Play.
    story({}, [on(null), on(0), on(mic), on(undefined), on(synth), on(synth, {}, { stop: true }), on(mic)]),
    // What isn't an audio node throws once the FFT and meter are made, after letting go of the
    // last input (a throw ends a story, so one each).
    story({}, [on(mic), on(5)]),
    story({ smoothing: 0.2 }, [on(synth), on('synth')]),
    story({}, [on({ connect: 1 })]),
  ],
})
