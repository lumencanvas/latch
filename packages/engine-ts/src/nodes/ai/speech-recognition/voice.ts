/**
 * Speech Recognition's Voice mode (parity 7.5): `@hackbuild/listen`'s VAD machine finds whole
 * utterances in the input, frame by frame (32 ms at 16 kHz), from Silero VAD in the AI worker or a
 * level gate with no download. While the Talking input is on (wire a voice's Speaking), it asks for
 * clearer, longer speech, so the voice's own sound from the speakers doesn't count, and speech that
 * still gets through is a barge-in: wire Barge In to the voice's Stop.
 */
import { VadMachine, energyVad, type VadEvent, type VadSource } from '@hackbuild/listen'

export const FRAME = 512
/** Frames held while Silero is busy (the worker runs one model at a time): 30 s, then the oldest go. */
const MAX_QUEUE = Math.ceil((30 * 16000) / FRAME)

export type Detector = 'silero' | 'level'

export interface VoiceState {
  key: string
  /** The detector chosen; `detector` is the one in use (the level, if Silero couldn't load). */
  chosen: Detector
  detector: Detector
  pauseMs: number
  machine: VadMachine
  energy: VadSource
  /** Samples short of a whole frame, kept for the next step. */
  pending: Float32Array
  /** Frames waiting for Silero. */
  queue: Float32Array[]
  inFlight: boolean
  /** What the machine reported (Silero's answers arrive between steps). */
  events: VadEvent[]
  /** In speech that has been confirmed. */
  heard: boolean
  /** Ended utterances waiting to be transcribed, oldest first. */
  utterances: Float32Array[]
  error: string
  released: boolean
}

export function newVoiceState(key: string, detector: Detector, pauseMs: number): VoiceState {
  return {
    key,
    chosen: detector,
    detector,
    pauseMs,
    machine: new VadMachine({ redemptionMs: pauseMs }),
    energy: energyVad(),
    pending: new Float32Array(0),
    queue: [],
    inFlight: false,
    events: [],
    heard: false,
    utterances: [],
    error: '',
    released: false,
  }
}

export interface VoiceTick {
  speechStart: boolean
  bargeIn: boolean
  speaking: boolean
}

type Probs = (key: string, frames: Float32Array) => Promise<number[]>

function frames(st: VoiceState, samples: Float32Array): Float32Array[] {
  const all = new Float32Array(st.pending.length + samples.length)
  all.set(st.pending)
  all.set(samples, st.pending.length)
  const out: Float32Array[] = []
  let i = 0
  for (; i + FRAME <= all.length; i += FRAME) out.push(all.slice(i, i + FRAME))
  st.pending = all.slice(i)
  return out
}

function joined(list: Float32Array[]): Float32Array {
  const out = new Float32Array(list.length * FRAME)
  list.forEach((f, i) => out.set(f, i * FRAME))
  return out
}

/** One engine frame: feed the new samples, read what the machine heard. */
export function voiceStep(st: VoiceState, samples: Float32Array, talking: boolean, probs: Probs): VoiceTick {
  st.machine.setTalking(talking)
  const fresh = frames(st, samples)
  if (st.detector === 'level') {
    for (const f of fresh) st.events.push(...st.machine.process(st.energy.prob(f) as number, f))
  } else {
    st.queue.push(...fresh)
    if (st.queue.length > MAX_QUEUE) st.queue.splice(0, st.queue.length - MAX_QUEUE)
    if (!st.inFlight && st.queue.length) {
      const batch = st.queue.splice(0)
      st.inFlight = true
      probs(st.key, joined(batch))
        .then((ps) => {
          if (st.released) return
          st.error = ''
          batch.forEach((f, i) => st.events.push(...st.machine.process(ps[i] ?? 0, f)))
        })
        .catch((e) => {
          if (st.released) return
          // No Silero (offline, blocked): carry on with the level gate rather than go deaf.
          st.error = `Silero VAD unavailable, using the level instead: ${e instanceof Error ? e.message : String(e)}`
          st.detector = 'level'
          for (const f of batch) st.events.push(...st.machine.process(st.energy.prob(f) as number, f))
        })
        .finally(() => {
          st.inFlight = false
        })
    }
  }

  const tick: VoiceTick = { speechStart: false, bargeIn: false, speaking: false }
  for (const e of st.events.splice(0)) {
    if (e.type === 'confirmed') {
      st.heard = true
      tick.speechStart = true
      if (e.talking) tick.bargeIn = true
    } else if (e.type === 'end') {
      st.heard = false
      st.utterances.push(e.audio)
    } else if (e.type === 'misfire') {
      st.heard = false
    }
  }
  tick.speaking = st.heard
  return tick
}
