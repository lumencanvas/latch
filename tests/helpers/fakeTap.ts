/**
 * A stand-in for `ensureTapped` in node tests: no AudioWorklet, the test feeds blocks with
 * `h.feed(...)`, which the real analyser then receives on the next drain.
 */
import type { TapSlot } from '@/services/audio/tap'

export function fakeTapModule(actual: Record<string, unknown>) {
  const pending: Array<[Float32Array, Float32Array]> = []
  const sources: unknown[] = []
  const state = { disposed: 0 }
  const starting: Promise<unknown>[] = []
  const tap = {
    sampleRate: 48000,
    setSource: (n: unknown) => sources.push(n),
    drain: (fn: (l: Float32Array, r: Float32Array) => void) => {
      let frames = 0
      for (const [l, r] of pending.splice(0)) {
        fn(l, r)
        frames += l.length
      }
      return frames
    },
  }
  return {
    module: {
      ...actual,
      ensureTapped: <A>(slot: TapSlot<A>, make: (rate: number) => Promise<A>) => {
        if (slot.analyzer) return { tap, analyzer: slot.analyzer }
        if (!slot.starting) {
          slot.starting = true
          starting.push(
            make(48000).then((a) => {
              slot.analyzer = a
            }),
          )
        }
        return null
      },
      disposeTapSlot: <A>(slot: TapSlot<A>) => {
        state.disposed++
        slot.analyzer = null
      },
    },
    /** Queue `seconds` of `gen(i)` as 1024-frame stereo blocks. */
    feed(seconds: number, gen: (i: number) => number) {
      let i = 0
      for (let b = 0; b < Math.ceil((seconds * 48000) / 1024); b++) {
        const l = new Float32Array(1024)
        for (let k = 0; k < 1024; k++) l[k] = gen(i++)
        pending.push([l, l])
      }
    },
    /** Resolves once every analyser asked for so far exists (it loads through a dynamic import). */
    ready: () => Promise.all(starting).then(() => undefined),
    sources,
    state,
  }
}
