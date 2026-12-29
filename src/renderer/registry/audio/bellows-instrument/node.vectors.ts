/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), where the real bellowsjs main thread posts its
 * kernel messages and LATCH's graph is logged. The kernel boots in the first frame's settle, so a
 * first-frame trigger is queued and replayed on boot, and the first routing lands a frame later.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { __loadTheoryForTest } from '@latch/engine-ts/services/audio/bellowsTheory'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; wired?: string[]; stop?: boolean; t?: number; before?: Step['before'] }

/** Frames 0.1 s apart from 1 s (unless one says its time), controls carried over, wired unless said. */
const story = (controls: Record<string, unknown>, frames: Frame[], wired: string[] = ['audio']): Step[] => {
  let now = { ...controls }
  let t = 0.9
  return frames.map((f) => {
    now = { ...now, ...f.controls }
    t = f.t ?? Math.round((t + 0.1) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: now, wired: f.wired ?? wired, stop: f.stop, t, before: f.before }
  })
}

const hit = (note: number, velocity?: number) => ({ inputs: { trigger: true, note, ...(velocity === undefined ? {} : { velocity }) } })
const rest = { inputs: { trigger: false } }

/** A Bellows Tuning run first in the frame, on these controls. */
const tuned = (controls: Record<string, unknown>) => ({ before: { node: 'bellows-tuning', controls } })

export default defineVectors({
  prepare: __loadTheoryForTest,
  net: [
    // Played through a Bellows Tuning: 19-EDO once the kernel is up (the first note, queued
    // during boot, is 12-TET's), then just intonation on D, a Scala file and back to 12-TET; a
    // fractional note; Stop and Play tunes the new kernel again; the tuning gone (its node not
    // run), the kernel keeps the last one.
    story({ preset: 'kalimba' }, [
      { ...hit(60), ...tuned({ mode: 'edo', edo: 19 }) },
      { ...rest, ...tuned({ mode: 'edo', edo: 19 }) },
      { ...hit(62), ...tuned({ mode: 'edo', edo: 19 }) },
      { ...rest, ...tuned({ mode: 'ji', root: 'D' }) },
      { ...hit(66), ...tuned({ mode: 'ji', root: 'D' }) },
      { ...rest, ...tuned({ mode: 'scala', scl: 'five\n 5\n 9/8\n 5/4\n 3/2\n 5/3\n 2/1' }) },
      { ...hit(64.5), ...tuned({ mode: 'scala', scl: 'five\n 5\n 9/8\n 5/4\n 3/2\n 5/3\n 2/1' }) },
      { ...rest, ...tuned({ mode: '12', reference: 432 }) },
      { ...hit(69), ...tuned({ mode: '12', reference: 432 }) },
      { ...hit(70), ...tuned({ mode: 'edo', edo: 7 }), stop: true },
      { ...rest, ...tuned({ mode: 'edo', edo: 7 }) },
      { ...hit(71), ...tuned({ mode: 'edo', edo: 7 }) },
      rest,
      hit(72),
    ]),
    // A preset played by its trigger (velocity 0–127 and 0–1), wired then unwired (the silent
    // output) and wired again; Stop and Play boots a second kernel, its seed counted on, which is
    // told a dial's param again (the names a kernel knows are its own).
    story({ preset: 'kalimba' }, [
      hit(60),
      { ...rest, controls: { m_tone: 0.3 } },
      hit(64, 0.5),
      { ...rest, wired: [] },
      { ...hit(67, 127), wired: [] },
      rest,
      { ...hit(72, 300), stop: true },
      rest,
      { controls: { m_tone: 0.5 } },
    ]),
    // Manual: params glide (a mode index steps), a raw param added then removed (back to the
    // engine's default), an insert effect set, nudged, rebuilt when a param goes, swapped and
    // cleared; level and pan; then the engine swapped, the old channel let ring and removed 2 s on.
    story({ preset: '', engine: 'va' }, [
      hit(48),
      { controls: { p_va_cutoff: 900, p_va_resonance: 0.6 } },
      { controls: { p_va_shape: 2, params: 'ratio2=3.5, detune=12, pan=0.3' } },
      { controls: { params: '' } },
      { controls: { insertFx: 'delay', fxParams: 'mix=0.5, feedback=0.6' } },
      { controls: { fxParams: 'mix=0.25, feedback=0.6' } },
      { controls: { fxParams: 'mix=0.25' } },
      { controls: { insertFx: 'chorus' } },
      { controls: { insertFx: '' } },
      { controls: { gain: 1.5, pan: -2 } },
      { controls: { gain: -1, pan: 0.25 }, ...hit(50) },
      rest,
      { controls: { engine: 'fm' }, ...hit(52) },
      { t: 2.6 },
      { t: 4.1, ...rest },
      { t: 4.2, ...hit(53) },
      { t: 4.25, ...rest },
    ]),
    // The gate: held while high, a new note while high moves the voice, released when low; a
    // trigger in the same frame plays its own note.
    story({ preset: '', engine: 'pluck' }, [
      { inputs: { gate: true, note: 60, velocity: 90 } },
      { inputs: { gate: true, note: 60 } },
      { inputs: { gate: true, note: 63 } },
      { inputs: { gate: false, note: 63 } },
      { inputs: { gate: true, note: 65, trigger: true } },
      { inputs: { gate: 0, note: 65 } },
      // Held through Stop: let go as the channel goes; after Play, a param glides on the new kernel.
      { inputs: { gate: true, note: 67 } },
      { inputs: { gate: true, note: 67 }, stop: true },
      { inputs: { gate: true, note: 67 }, controls: { p_pluck_damp: 0.9 } },
    ]),
    // Preset dials shade the preset's own params; back at 0 they restore them. A preset swap is a
    // fresh channel; an id bellows doesn't know is manual, and an engine it doesn't know is va.
    story({ preset: 'cello' }, [
      hit(48),
      { controls: { m_tone: 0.5, m_vibrato: 0.8 } },
      { controls: { m_tone: 0, m_attack: -1, m_release: 1 } },
      { controls: { m_attack: 0, m_release: 0, m_vibrato: 0 } },
      rest,
      { controls: { preset: 'flute' }, ...hit(72) },
      { controls: { preset: 'no-such-preset', engine: 'no-such-engine' } },
      { controls: { engine: 'additive', advanced: true } },
      { t: 3.55 },
    ]),
    // Odd values (the grid leaves this node to its stories): a preset and engine that aren't text,
    // numbers as text, raw params as an object, an effect's settings as an array, dials that aren't
    // numbers, NaN and the infinities, a note so large it lands on degree 0 and one whose degree falls
    // off the table (NaN Hz).
    story({ preset: 7, engine: null }, [
      { inputs: { trigger: 1, note: '64', velocity: 'loud' } },
      { inputs: { trigger: 0, note: NaN, velocity: Infinity }, controls: { gain: '2', pan: true, params: { cutoff: '500', bad: 'x', 3: 1 } } },
      { inputs: { gate: 'true', note: -Infinity }, controls: { engine: 'va', insertFx: 'delay', fxParams: [0.5, 'x'], p_va_cutoff: 'high' } },
      { inputs: { gate: [], trigger: 'yes' }, controls: { preset: 'kalimba', m_tone: '0.5', m_attack: NaN, m_release: Infinity } },
      { inputs: { trigger: true, note: 1e21 }, controls: { m_length: 1 } },
      { inputs: { trigger: false, note: 60.5 } },
      { inputs: { trigger: true, note: 6.613853749602694e16 } },
      { inputs: { trigger: false } },
      { inputs: { trigger: true, note: 60.5, velocity: -3 } },
    ]),
  ],
})
