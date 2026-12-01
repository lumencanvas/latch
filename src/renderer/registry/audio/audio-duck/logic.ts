/**
 * Ducking (June Phase 5's sidechain): how far the music goes down for a given level of the key
 * (the voice, the kick). Nothing below the threshold; the full depth 12 dB above it, eased between,
 * so speech doesn't make the music flutter.
 */

/** dB to amplitude. */
export const dbToAmp = (db: number): number => Math.pow(10, db / 20)

/** How much of the music is taken away (0 to `depth`) when the key's envelope is `env` (amplitude). */
export function duckAmount(env: number, depth: number, thresholdDb: number): number {
  const t = dbToAmp(thresholdDb)
  const x = Math.min(1, Math.max(0, (Math.abs(env) - t) / (3 * t))) // 0 at the threshold, 1 at +12 dB
  const eased = x * x * (3 - 2 * x)
  return Math.min(1, Math.max(0, depth)) * eased
}

/** The gain the music gets: 1 with no key, down to 1 − depth. */
export const duckGain = (env: number, depth: number, thresholdDb: number): number => 1 - duckAmount(env, depth, thresholdDb)
