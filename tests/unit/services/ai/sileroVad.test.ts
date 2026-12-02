import { describe, it, expect, vi } from 'vitest'
import type { OrtLike } from '@hackbuild/listen'
import { createVadPool, SILERO, VAD_FRAME } from '@/services/ai/sileroVad'

/** A fake onnxruntime whose Silero answers each frame's peak, and counts sessions. */
function fakeOrt(createDelay = 0) {
  const made: Array<{ released: boolean }> = []
  const ort = {
    Tensor: class {
      constructor(public type: string, public data: Float32Array, public dims: number[]) {}
    },
    InferenceSession: {
      create: vi.fn(async () => {
        if (createDelay) await new Promise((r) => setTimeout(r, createDelay))
        const s = {
          released: false,
          run: async (feeds: Record<string, { data: Float32Array }>) => {
            const x = feeds.input.data
            let peak = 0
            for (let i = 64; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]))
            return { output: { data: [peak] }, stateN: { data: new Float32Array(256) } }
          },
          release: async () => { s.released = true },
        }
        made.push(s)
        return s
      }),
    },
  }
  return { ort: ort as unknown as OrtLike, made }
}

const queued = () => {
  const run = vi.fn((s: { run: (f: Record<string, unknown>) => Promise<Record<string, { data: ArrayLike<number> }>> }, f: Record<string, unknown>) => s.run(f))
  return run
}

const frames = (...peaks: number[]) => {
  const f = new Float32Array(peaks.length * VAD_FRAME)
  peaks.forEach((p, i) => (f[i * VAD_FRAME] = p))
  return f
}

describe('Silero VAD pool', () => {
  it('pins the model by commit and checksum', () => {
    expect(SILERO.source.url).toMatch(/raw\.githubusercontent\.com\/snakers4\/silero-vad\/[0-9a-f]{40}\//)
    expect(SILERO.source.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(SILERO.licence).toBe('MIT')
  })

  it('answers each frame in order, through the shared run queue, one session per stream, one download', async () => {
    const { ort, made } = fakeOrt()
    const run = queued()
    const bytes = vi.fn(async () => new Uint8Array([1]))
    const pool = createVadPool(ort, run, bytes)
    expect(await pool.probs('a', frames(0.75, 0.125, 0.5))).toEqual([0.75, 0.125, 0.5])
    expect(await pool.probs('b', frames(0.25))).toEqual([0.25])
    expect(await pool.probs('a', frames(0.375))).toEqual([0.375])
    expect(made).toHaveLength(2)
    expect(bytes).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledTimes(5)
  })

  it('frees a stream\'s session on release, and one released while it was being made', async () => {
    const { ort, made } = fakeOrt(5)
    const pool = createVadPool(ort, queued(), async () => new Uint8Array([1]))
    await pool.probs('a', frames(0.1))
    pool.release('a')
    await new Promise((r) => setTimeout(r, 0))
    expect(made[0].released).toBe(true)

    const pending = pool.probs('b', frames(0.1)).catch(() => {})
    pool.release('b') // before its session exists
    await pending
    await new Promise((r) => setTimeout(r, 10))
    expect(made[1].released).toBe(true)

    await pool.probs('c', frames(0.1))
    pool.releaseAll()
    await new Promise((r) => setTimeout(r, 0))
    expect(made.every((s) => s.released)).toBe(true)
  })

  it('tries a failed download again', async () => {
    const { ort } = fakeOrt()
    const bytes = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(new Uint8Array([1]))
    const pool = createVadPool(ort, queued(), bytes)
    await expect(pool.probs('a', frames(0.4))).rejects.toThrow('offline')
    expect(await pool.probs('a', frames(0.625))).toEqual([0.625])
  })
})
