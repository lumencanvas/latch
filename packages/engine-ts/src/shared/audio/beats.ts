import { beatState } from './shared'

export interface BeatSettings {
  /** How far over the usual a beat's energy is. */
  sensitivity?: number
  /** The least time between two beats, in ms. */
  minInterval?: number
  /** How slowly the usual follows the sound, 0 to 1. */
  decayRate?: number
}

/**
 * Whether a beat sounds in `bins` (an FFT's, in dB), the tempo of the last ten, and how much bass
 * there is: a beat is where the bass's energy jumps over an adaptive threshold. `nodeId`'s own,
 * between frames, until Stop.
 */
export function findBeat(
  nodeId: string,
  bins: ArrayLike<number>,
  { sensitivity = 1.5, minInterval = 200, decayRate = 0.95 }: BeatSettings = {},
): { beat: boolean; bpm: number; energy: number } {
  let state = beatState.get(nodeId)
  if (!state) beatState.set(nodeId, (state = { lastEnergy: 0, threshold: 0, lastBeatTime: 0, bpm: 0, beatTimes: [] }))
  const now = performance.now()

  const bassEnd = Math.floor(bins.length * 0.15) // Focus on low frequencies
  let energy = 0
  for (let i = 0; i < bassEnd; i++) {
    // dB above -100. Anything quieter is no energy: squaring (dB + 100) made a fade-out's very low
    // readings count as loud (spurious beats), and silence's -Infinity made the threshold Infinity
    // for good, so no beat was found again until Stop.
    const val = Math.max(0, bins[i] + 100)
    energy += val * val
  }
  energy = Math.sqrt(energy / Math.max(1, bassEnd)) / 100

  // Update adaptive threshold
  state.threshold = state.threshold * decayRate + energy * (1 - decayRate)

  const beat = energy > state.threshold * sensitivity && energy > state.lastEnergy && now - state.lastBeatTime > minInterval
  if (beat) {
    state.lastBeatTime = now

    // Track beat times for BPM calculation (keep last 10 beats). After a gap longer than any
    // beat (2 s is 30 BPM) start afresh, or a pause in the music drags the tempo down.
    const lastBeat = state.beatTimes[state.beatTimes.length - 1]
    if (lastBeat !== undefined && now - lastBeat > 2000) state.beatTimes = []
    state.beatTimes.push(now)
    if (state.beatTimes.length > 10) state.beatTimes.shift()

    if (state.beatTimes.length >= 2) {
      const intervals: number[] = []
      for (let i = 1; i < state.beatTimes.length; i++) intervals.push(state.beatTimes[i] - state.beatTimes[i - 1])
      const avgInterval = intervals.reduce((a, b) => a + b, 0) / intervals.length
      state.bpm = Math.round(60000 / avgInterval)

      // Clamp to reasonable BPM range
      if (state.bpm < 60) state.bpm *= 2
      if (state.bpm > 200) state.bpm = Math.round(state.bpm / 2)
    }
  }
  state.lastEnergy = energy
  return { beat, bpm: state.bpm, energy }
}
