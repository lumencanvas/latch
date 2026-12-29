/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), as Bellows Instrument's are. Synth is a voice on the
 * same shared kernel, its knobs turned into the voice's config (`synthVoiceConfig`).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; t?: number }

/** Frames 0.1 s apart from 1 s (unless one says its time), controls carried over, wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = f.t ?? Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop, t }
  })
}

const hit = (note: number, velocity?: number) => ({ inputs: { trigger: true, note, ...(velocity === undefined ? {} : { velocity }) } })
const rest = { inputs: { trigger: false } }

export default defineVectors({
  net: [
    // The four shaped sounds, each with its knobs turned (and past their ends), then the sound
    // swapped mid-note: Moog's filter, the pad's detune, the pluck's brightness and damping.
    story({ instrument: 'sine' }, [
      hit(60),
      { ...rest, controls: { attack: 0, decay: 20, sustain: 2, release: -1 } },
      { ...hit(62, 0.5), controls: { instrument: 'moog', cutoff: 500, resonance: 6, filterEnv: 0.9 } },
      { ...rest, controls: { cutoff: 12000, resonance: 50, decay: 0.01 } },
      { ...hit(64, 127), controls: { instrument: 'pad', detune: 30, attack: 0.05, cutoff: 5 } },
      { ...rest, controls: { detune: 80, cutoff: 99999 } },
      { ...hit(65), controls: { instrument: 'pluck', brightness: 0.9, damping: 0.1 } },
      { ...rest, controls: { brightness: 2, damping: -1 } },
      { ...hit(67), controls: { instrument: 'sine', volume: 0 } },
      rest,
    ]),
    // Bellows presets, their dials (0 is as designed, a string or NaN isn't a dial), one swapped
    // for another, then back to a shaped sound; volume to its ends.
    story({ instrument: 'kalimba' }, [
      hit(72),
      { ...rest, controls: { m_tone: 0.4, m_release: -0.3 } },
      { ...hit(74, 0.8), controls: { m_tone: 0, m_attack: '0.5', m_vibrato: NaN } },
      { ...rest, controls: { instrument: 'piano', volume: 6 } },
      { ...hit(60, 90), controls: { instrument: 'brass', volume: 20 } },
      { ...rest, controls: { volume: -60 } },
      { ...hit(55), controls: { instrument: 'choir', volume: NaN } },
      { ...rest, controls: { instrument: 'motion', volume: '3' } },
      { ...hit(57), controls: { instrument: 'moog' } },
      rest,
    ]),
    // The gate holds one note and glides it to a new one while high, then lets it go; what isn't
    // an instrument plays the sine; unwired it goes to the silent output; Stop and Play boots a
    // second kernel.
    story({ instrument: 'organ' }, [
      { inputs: { gate: true, note: 48, velocity: 100 } },
      { inputs: { gate: true, note: 50, velocity: 100 } },
      { inputs: { gate: true, note: 53, velocity: 0.3 } },
      { inputs: { gate: false, note: 53 } },
      { ...hit(60), controls: { instrument: 'bogus' } },
      { ...rest, controls: { instrument: null } },
      { ...hit(62), wired: [] },
      { ...rest, wired: [] },
      { ...hit(64), stop: true },
      rest,
      { inputs: { gate: true, note: 40 }, controls: { instrument: 'acid' } },
      { inputs: { gate: false, note: 40 } },
    ]),
  ],
})
