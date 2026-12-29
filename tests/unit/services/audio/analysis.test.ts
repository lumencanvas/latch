import { describe, it, expect } from 'vitest'
import { FeatureExtractor, KeyDetector, Loudness, LUFS_FLOOR } from '@latch/engine-ts/services/audio/analysis'
import { BlockQueue } from '@/services/audio/tap'

const SR = 48000
const BLOCK = 1024

/** Feed `seconds` of `gen(t)` in tap-sized stereo blocks. */
function feed(target: { push(l: Float32Array, r: Float32Array): void }, seconds: number, gen: (i: number) => number, after?: () => void) {
  let i = 0
  for (let b = 0; b < Math.ceil((seconds * SR) / BLOCK); b++) {
    const l = new Float32Array(BLOCK)
    for (let k = 0; k < BLOCK; k++) l[k] = gen(i++)
    target.push(l, l)
    after?.()
  }
}
const sine = (hz: number, amp = 0.5) => (i: number) => amp * Math.sin((2 * Math.PI * hz * i) / SR)

describe('tap block queue', () => {
  it('delivers blocks in order and drops the oldest past its cap', () => {
    const q = new BlockQueue(2)
    for (const v of [1, 2, 3]) q.push(new Float32Array([v]), new Float32Array([v]))
    const seen: number[] = []
    expect(q.drain((l) => seen.push(l[0]))).toBe(2)
    expect([seen, q.dropped, q.size]).toEqual([[2, 3], 1, 0])
  })
})

describe('audio features', () => {
  it('a high tone is brighter than a low one, and noise is noisier than a tone', () => {
    const low = new FeatureExtractor(SR), high = new FeatureExtractor(SR), noise = new FeatureExtractor(SR)
    feed(low, 0.2, sine(200))
    feed(high, 0.2, sine(4000))
    let seed = 1
    feed(noise, 0.2, () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1)
    const [a, b, n] = [low.values(), high.values(), noise.values()]
    expect(a.brightness).toBeGreaterThan(100)
    expect(a.brightness).toBeLessThan(500)
    expect(b.brightness).toBeGreaterThan(3000)
    expect(n.noisiness).toBeGreaterThan(a.noisiness * 5)
    expect(b.zcr).toBeCloseTo((2 * 4000) / SR, 2)
    expect(a.mfcc).toHaveLength(13)
  })

  it('finds onsets in clicks and reads zero for silence', () => {
    const f = new FeatureExtractor(SR)
    feed(f, 2, (i) => (i % (SR / 2) < 200 ? Math.sin(i) * 0.9 : 0)) // a click every half second
    expect(f.pollOnsets().length).toBeGreaterThanOrEqual(3)
    const quiet = new FeatureExtractor(SR)
    feed(quiet, 0.1, () => 0)
    expect(quiet.values()).toMatchObject({ brightness: 0, noisiness: 0, zcr: 0 })
  })
})

describe('loudness', () => {
  it('reads a full-scale-ish sine near its LUFS level and silence at the floor', () => {
    const m = new Loudness(SR)
    feed(m, 3.5, sine(1000, 0.1)) // −20 dBFS peak sine on both channels ≈ −20 LUFS (stereo sums +3, sine RMS −3)
    const v = m.values()
    expect(v.momentary).toBeGreaterThan(-22)
    expect(v.momentary).toBeLessThan(-18)
    expect(v.integrated).toBeGreaterThan(-22)
    const s = new Loudness(SR)
    feed(s, 1, () => 0)
    expect(s.values().momentary).toBe(LUFS_FLOOR)
  })
})

describe('key detect', () => {
  it('names the key of an A minor triad', () => {
    const k = new KeyDetector(SR)
    const hz = [220, 261.63, 329.63]
    feed(k, 3, (i) => hz.reduce((s, f) => s + 0.2 * Math.sin((2 * Math.PI * f * i) / SR), 0), () => k.update(BLOCK / SR, 5))
    const v = k.values()
    expect(`${v.key} ${v.scale}`).toMatch(/^(A minor|C major)$/)
    expect(v.confidence).toBeGreaterThan(0)
    k.reset()
    expect(k.values().key).toBe('')
  })
})
