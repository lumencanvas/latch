/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): played on
 * the fake audio (tests/helpers/fakeAudio.ts), whose AudioBufferService capture is handed each
 * 2048-frame chunk of its source as the clock passes it (a `saw:` source's sawtooth is loud,
 * `silence` is quiet), and the fake AI service (tests/helpers/fakeAi.ts): a story's `aiAnswer` is
 * what transcriptions say, and its Silero hears a frame's level (`fakeSileroProb`).
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import type { NetEvent } from '../../../../../tests/helpers/vectorFormat'

type Frame = { inputs?: Record<string, unknown>; controls?: Record<string, unknown>; stop?: boolean; dt?: number; net?: NetEvent[] }

/** Frames `dt` apart (0.1 s unless one says), from 1 s. */
const story = (frames: Frame[]): Step[] => {
  let t = 1
  return frames.map((f) => {
    const dt = f.dt ?? 0.1
    t = Math.round((t + dt) * 1e6) / 1e6
    return { inputs: f.inputs ?? {}, controls: f.controls ?? {}, stop: f.stop, dt, t, net: f.net }
  })
}

const times = (n: number, f: Frame): Frame[] => Array.from({ length: n }, () => f)
const tone = { $audio: 'saw:220' }
const quiet = { $audio: 'silence' }
/** Someone speaking now and then: these spans (seconds of the clock) and quiet between. */
const talk = (...spans: Array<[number, number]>) => ({ $audio: `talk:220@${spans.map(([a, b]) => `${a}-${b}`).join(',')}` })
const ASR = 'automatic-speech-recognition'
const loaded: NetEvent = { aiModel: [ASR, '', 'loaded'] }
const on = (audio: unknown, controls: Record<string, unknown>, more: Frame & { talking?: boolean; trigger?: unknown } = {}): Frame => {
  const { talking, trigger, ...rest } = more
  return { ...rest, controls, inputs: { audio, ...(talking === undefined ? {} : { talking }), ...(trigger === undefined ? {} : { trigger }) } }
}

const VAD = { mode: 'vad' }
/** The VAD story's speaker (its frames run from 1.1 s, 0.1 s apart). */
const said = talk([1.65, 2.1], [3.05, 3.5], [4.45, 6.0], [6.9, 11.6], [12.1, 12.35], [12.7, 12.75], [13.0, 13.2])
const MANUAL = { mode: 'manual' }
const CONT = { mode: 'continuous', chunkInterval: 300, bufferDuration: 2 }
const VOICE = { mode: 'voice', vadSilenceDuration: 400 }
const LEVEL = { ...VOICE, detector: 'level' }
/** The Voice story's speaker. */
// Quiet, then a sound from 3 s on that never stops.
const held = talk([3, 60])
const speaker = talk([1.4, 1.8], [2.8, 3.2], [3.85, 4.5], [5.3, 5.35], [5.6, 6.0], [6.7, 7.1], [7.9, 8.3])

export default defineVectors({
  net: [
    // VAD, the gallery's mode: no audio, then a frame connecting; the level learns the quiet room,
    // speech starts (Speech Start once, Barge In while Talking) and ends after the Pause. With no
    // model nothing is transcribed; loaded, what was said is transcribed as it ends, and speech
    // held past the Buffer is cut and transcribed while it goes on; a long steady sound raises the
    // room's floor; a higher threshold and a shorter Pause.
    story([
      { controls: VAD },
      ...times(52, on(said, VAD)).map((f, i) => (i === 18 ? { ...f, net: [loaded, { aiAnswer: 'sing it back' }] } : i >= 19 && i < 25 ? { ...f, inputs: { ...f.inputs, talking: true } } : i >= 32 && i < 46 ? { ...f, controls: { ...VAD, bufferDuration: 1 } } : f)),
      ...times(56, on(said, VAD)),
      ...times(22, on(said, { ...VAD, vadThreshold: 0.2, vadSilenceDuration: 150 })),
    ]),
    // Manual: a press while connecting is kept until a transcription starts (none without a model);
    // a held trigger transcribes once; the Buffer read; a failure on Error until one works; unwired,
    // and wired to something that isn't audio.
    story([
      on(tone, MANUAL, { trigger: 1 }),
      on(tone, MANUAL, { trigger: 1 }),
      on(tone, MANUAL, { trigger: 0, net: [loaded, { aiAnswer: 'one' }] }),
      on(tone, MANUAL, { trigger: 0 }),
      on(tone, { ...MANUAL, bufferDuration: 0.5 }, { trigger: 1, net: [{ aiAnswer: 'two' }] }),
      on(tone, { ...MANUAL, bufferDuration: 0.5 }, { trigger: 1 }),
      on(tone, MANUAL, { trigger: 0, net: [{ aiInferFail: 'the model crashed' }] }),
      on(tone, MANUAL, { trigger: 1 }),
      on(tone, MANUAL, { trigger: 0 }),
      on(tone, MANUAL, { trigger: 0 }),
      on(tone, MANUAL, { trigger: 1, net: [{ aiInferFail: null }, { aiAnswer: 'three' }] }),
      on(tone, MANUAL, { trigger: 0 }),
      on(tone, MANUAL, { trigger: 0 }),
      { controls: MANUAL },
      { controls: MANUAL, inputs: { audio: 7 } },
      on(quiet, MANUAL, { trigger: 1 }),
      on(quiet, MANUAL, { trigger: 0 }),
      on(quiet, MANUAL, { trigger: 0 }),
    ]),
    // Continuous: a chunk every Chunk ms, Partial each one's text and Transcribed Text what they
    // add up to (one of only spaces adds nothing); the trigger means nothing here; Stop forgets it.
    story([
      on(tone, CONT, { net: [loaded, { aiAnswer: 'la' }] }),
      ...times(6, on(tone, CONT, { trigger: 1 })),
      on(tone, CONT, { net: [{ aiAnswer: '   ' }] }),
      ...times(4, on(tone, CONT)),
      on(tone, CONT, { net: [{ aiAnswer: 'la la' }] }),
      ...times(4, on(tone, CONT)),
      on(tone, CONT, { stop: true }),
      ...times(5, on(tone, CONT)),
    ]),
    // Voice: Silero finds what someone says (Speech Start once it's sure, Speaking until the Pause
    // after it), each whole thing transcribed; Talking asks for clearer speech and makes it a Barge
    // In. Without a model what's heard is dropped. The level instead of Silero; Silero failing
    // falls back to the level, on Error; a new Pause starts over; Stop frees its Silero state; a
    // short sound is a misfire.
    story(
      times(78, on(speaker, VOICE)).map((f, i) => {
        if (i === 14) return { ...f, net: [loaded, { aiAnswer: 'hi there' }] }
        if (i >= 26 && i < 40) return { ...f, inputs: { ...f.inputs, talking: true } }
        if (i >= 43 && i < 52) return { ...f, controls: LEVEL }
        if (i === 52) return { ...f, net: [{ vadFail: 'no network' }] }
        if (i === 64) return { ...f, controls: { ...VOICE, vadSilenceDuration: 250 }, net: [{ vadFail: null }] }
        if (i > 64 && i < 70) return { ...f, controls: { ...VOICE, vadSilenceDuration: 250 } }
        if (i === 70) return { ...f, controls: { ...VOICE, vadSilenceDuration: 250 }, stop: true }
        if (i > 70) return { ...f, controls: i < 76 ? { ...VOICE, vadSilenceDuration: 250 } : MANUAL }
        return f
      }),
    ),
    // A steady sound held: after 4 s of it the room's level creeps up under it, until it no
    // longer counts as speech (Speaking drops) and the floor learns it.
    story([on(held, MANUAL), ...times(50, on(held, MANUAL, { dt: 0.5 }))]),
  ],
})
