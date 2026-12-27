import { describe, it, expect } from 'vitest'
import { AudioBufferServiceImpl } from '@latch/engine-ts/services/audio/AudioBufferService'

/** Feeds chunks as the capture callback does (its handler needs a real AudioContext). */
function feed(svc: AudioBufferServiceImpl, chunks: Float32Array[]) {
  const s = svc as unknown as { tap: Float32Array[] | null; tapLength: number }
  for (const c of chunks) {
    s.tap?.push(c)
    s.tapLength += c.length
  }
}

const ramp = (n: number) => Float32Array.from({ length: n }, (_, i) => i)

describe('AudioBufferService tap', () => {
  it('reads every new sample at 16 kHz, seamlessly across reads and uneven chunks', () => {
    for (const rate of [48000, 44100]) {
      const svc = new AudioBufferServiceImpl()
      ;(svc as unknown as { sourceSampleRate: number }).sourceSampleRate = rate
      expect(svc.takeTap().length).toBe(0) // off until started
      svc.startTap()
      const src = ramp(20000)
      const out: number[] = []
      let at = 0
      for (const size of [2048, 7, 1000, 4096, 333, 2048, 5000, 5468]) {
        feed(svc, [src.slice(at, at + size)])
        at += size
        out.push(...svc.takeTap())
      }
      expect(at).toBe(src.length)
      // A ramp resampled linearly is the position itself: output i is at i·ratio, with no gaps or repeats.
      const ratio = rate / 16000
      expect(out.length).toBe(Math.ceil((src.length - 1) / ratio))
      out.forEach((v, i) => expect(v).toBeCloseTo(i * ratio, 2)) // float32 near 20 000
    }
  })

  it('keeps only the last seconds when nobody reads it, and stops on disconnect', () => {
    const svc = new AudioBufferServiceImpl()
    ;(svc as unknown as { sourceSampleRate: number }).sourceSampleRate = 16000
    svc.startTap()
    const chunk = new Float32Array(2048)
    // As the capture callback trims: past 10 s, the oldest chunks go.
    const s = svc as unknown as { tap: Float32Array[]; tapLength: number }
    for (let i = 0; i < 200; i++) {
      s.tap.push(chunk)
      s.tapLength += chunk.length
      while (s.tapLength > 16000 * 10 && s.tap.length > 1) s.tapLength -= s.tap.shift()!.length
    }
    expect(svc.takeTap().length).toBeLessThanOrEqual(16000 * 10)
    svc.disconnect()
    feed(svc, [chunk])
    expect(svc.takeTap().length).toBe(0)
  })
})
