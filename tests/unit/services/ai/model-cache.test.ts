/**
 * The AI worker's model cache. Janus-Pro loaded for Text to Image and then for VLA used to load a
 * second 2.4 GB copy in the same worker, which ran out of memory (std::bad_alloc) and left the
 * worker unable to generate. Models that serve several tasks now load once.
 */
import { describe, it, expect, vi } from 'vitest'
import { LadderError } from '@hackbuild/models'
import { ModelCache, cacheKey, isOutOfMemory, loadFailureMessage } from '@/services/ai/modelCache'

const JANUS = 'onnx-community/Janus-Pro-1B-ONNX'
const SMOL = 'HuggingFaceTB/SmolVLM-256M-Instruct'

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const loaded = (entry: string) => async () => ({ entry, used: { device: 'webgpu', dtype: 'q4' }, failures: [] })

describe('cacheKey', () => {
  it('gives Janus-Pro one key for drawing, answering and captioning', () => {
    const keys = new Set(['text-to-image', 'image-text-to-text', 'image-to-text'].map((t) => cacheKey(t, JANUS)))
    expect(keys.size).toBe(1)
  })

  it('shares a vision-language model between answering and captioning, and nothing else', () => {
    expect(cacheKey('image-text-to-text', SMOL)).toBe(cacheKey('image-to-text', SMOL))
    expect(cacheKey('image-to-text', 'Xenova/trocr-base-handwritten')).toBe('image-to-text:Xenova/trocr-base-handwritten')
    expect(cacheKey('depth-estimation', 'x/y')).toBe('depth-estimation:x/y')
  })
})

describe('ModelCache', () => {
  it('loads Janus-Pro once for Text to Image and then VLA', async () => {
    const cache = new ModelCache<string>()
    const load = vi.fn(loaded('janus'))
    await cache.acquire('text-to-image', JANUS, load)
    const second = await cache.acquire('image-text-to-text', JANUS, load)
    expect(load).toHaveBeenCalledTimes(1)
    expect(second.used).toEqual({ device: 'webgpu', dtype: 'q4' }) // where the shared copy runs
    expect(cache.get('image-text-to-text', JANUS)).toBe('janus')
  })

  it('loads once when two tasks ask at the same time, and both hear its progress', async () => {
    const cache = new ModelCache<string, number>()
    const gate = deferred<void>()
    let emit!: (p: number) => void
    const load = vi.fn(async (progress: (p: number) => void) => {
      emit = progress
      await gate.promise
      return { entry: 'janus', used: null, failures: [] }
    })
    const heardA: number[] = []
    const heardB: number[] = []
    const a = cache.acquire('text-to-image', JANUS, load, (p) => heardA.push(p))
    const b = cache.acquire('image-to-text', JANUS, load, (p) => heardB.push(p))
    emit(40)
    gate.resolve()
    await Promise.all([a, b])
    expect(load).toHaveBeenCalledTimes(1)
    expect(heardA).toEqual([40])
    expect(heardB).toEqual([40])
    // Both tasks hold it: the first to let go doesn't take it from the other.
    expect(cache.release('text-to-image', JANUS)).toBeUndefined()
    expect(cache.release('image-to-text', JANUS)).toBe('janus')
  })

  it('keeps a shared model until the last task using it lets go', async () => {
    const cache = new ModelCache<string>()
    await cache.acquire('text-to-image', JANUS, loaded('janus'))
    await cache.acquire('image-text-to-text', JANUS, loaded('janus'))
    expect(cache.release('image-text-to-text', JANUS)).toBeUndefined()
    expect(cache.has('text-to-image', JANUS)).toBe(true)
    expect(cache.release('text-to-image', JANUS)).toBe('janus')
    expect(cache.has('text-to-image', JANUS)).toBe(false)
  })

  it('a model only one task uses goes when that task lets go', async () => {
    const cache = new ModelCache<string>()
    await cache.acquire('depth-estimation', 'x/depth', loaded('depth'))
    expect(cache.release('depth-estimation', 'x/depth')).toBe('depth')
    expect(cache.release('depth-estimation', 'x/depth')).toBeUndefined()
  })

  it('a failed load leaves nothing behind, and the next ask tries again', async () => {
    const cache = new ModelCache<string>()
    const boom = vi.fn(async () => { throw new Error('nope') })
    await expect(cache.acquire('text-to-image', JANUS, boom)).rejects.toThrow('nope')
    expect(cache.has('text-to-image', JANUS)).toBe(false)
    const load = vi.fn(loaded('janus'))
    await cache.acquire('image-text-to-text', JANUS, load)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('clear hands back every entry once', async () => {
    const cache = new ModelCache<string>()
    await cache.acquire('text-to-image', JANUS, loaded('janus'))
    await cache.acquire('image-to-text', JANUS, loaded('janus'))
    await cache.acquire('depth-estimation', 'x/depth', loaded('depth'))
    expect(cache.clear().sort()).toEqual(['depth', 'janus'])
    expect(cache.has('depth-estimation', 'x/depth')).toBe(false)
  })
})

describe('one run at a time on a model', () => {
  it("Janus-Pro answering (VLA) waits for its drawing (Text to Image) to finish", async () => {
    const cache = new ModelCache<string>()
    await cache.acquire('text-to-image', JANUS, loaded('janus'))
    await cache.acquire('image-text-to-text', JANUS, loaded('janus'))
    const order: string[] = []
    const drawing = deferred<void>()
    const draw = cache.exclusive('text-to-image', JANUS, async () => { order.push('draw start'); await drawing.promise; order.push('draw end'); return 'picture' })
    const answer = cache.exclusive('image-text-to-text', JANUS, async () => { order.push('answer'); return 'words' })
    await Promise.resolve()
    await Promise.resolve()
    expect(order).toEqual(['draw start'])
    drawing.resolve()
    expect(await draw).toBe('picture')
    expect(await answer).toBe('words')
    expect(order).toEqual(['draw start', 'draw end', 'answer'])
  })

  it('a run that fails lets the next one go, and different models run side by side', async () => {
    const cache = new ModelCache<string>()
    const gate = deferred<void>()
    const failing = cache.exclusive('image-to-text', SMOL, async () => { throw new Error('boom') })
    const next = cache.exclusive('image-text-to-text', SMOL, async () => 'ok')
    const other = cache.exclusive('depth-estimation', 'x/depth', async () => { await gate.promise; return 'depth' })
    await expect(failing).rejects.toThrow('boom')
    expect(await next).toBe('ok') // not held behind the depth run
    gate.resolve()
    expect(await other).toBe('depth')
  })
})

describe('loadFailureMessage', () => {
  it("adds each rung's own error, which is where the reason is", () => {
    const err = new LadderError(JANUS, [
      { rung: { device: 'webgpu', dtype: { language_model: 'q4f16' } }, kind: 'unknown', error: "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc" },
    ] as never)
    const msg = loadFailureMessage(err)
    expect(err.message).not.toContain('bad_alloc') // what the person saw before
    expect(msg).toContain('every rung failed')
    expect(msg).toContain('webgpu: Can\'t create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc')
    expect(msg).toMatch(/Out of memory\.$/)
    expect(isOutOfMemory(msg)).toBe(true)
  })

  it('leaves other errors as they are', () => {
    expect(loadFailureMessage(new Error('Model not found'))).toBe('Model not found')
    expect(isOutOfMemory('Model not found')).toBe(false)
    expect(loadFailureMessage('plain')).toBe('plain')
  })
})
