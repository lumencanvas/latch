/**
 * Which audio comes from a bellows voice (Speak, Singer, Vocal Keys, Beatbox), and that voice's mouth
 * right now. The voice nodes register their audio output here; Lip Sync, given that audio, reads the
 * articulators the voice is sounding (jaw, lips, tongue) instead of guessing a mouth from the level.
 * Keyed weakly by the audio object, so a voice that goes leaves nothing behind.
 */
import type { ArticulatorFrame } from 'bellows-voice'

const providers = new WeakMap<object, () => ArticulatorFrame | null>()

/** A voice node's audio output and how to read the frame it is sounding. */
export function registerVoiceOutput(audio: unknown, read: () => ArticulatorFrame | null): void {
  if (audio && typeof audio === 'object') providers.set(audio, read)
}

/** The articulator frame behind `audio`, or undefined when it isn't a bellows voice's output. */
export function voiceMouthOf(audio: unknown): ArticulatorFrame | null | undefined {
  const read = audio && typeof audio === 'object' ? providers.get(audio) : undefined
  return read ? read() : undefined
}
