/** Mixer channel arithmetic (node parity plan, 3.1), pure for tests. */

export interface ChannelSettings {
  level: number
  pan: number
  mute: boolean
  solo: boolean
}

/**
 * Whether each channel is heard: muted channels never are; when any channel is soloed, only the
 * soloed ones are (solo is this mixer's own, not Tone's context-wide solo).
 */
export function audible(channels: ChannelSettings[]): boolean[] {
  const anySolo = channels.some((c) => c.solo)
  return channels.map((c) => !c.mute && (!anySolo || c.solo))
}

/** Linear level (0–1+) to decibels for Tone, with silence at 0. */
export function levelToDb(level: number): number {
  return level <= 0.0001 ? -Infinity : 20 * Math.log10(level)
}
