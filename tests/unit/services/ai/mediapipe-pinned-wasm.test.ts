/**
 * MediaPipe's WASM runtime is fetched pinned (decision 30): MediaPipe gets blob: URLs of the exact
 * files, and a download that isn't them never reaches it. Its models are too: the numbered version's
 * bytes, checked, handed over as a buffer.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const created: Array<{ wasmLoaderPath: string; wasmBinaryPath: string }> = []
const options: Array<{ baseOptions: { modelAssetPath?: string; modelAssetBuffer?: Uint8Array } }> = []
vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: async () => { throw new Error('unpinned loader used') } },
  HandLandmarker: {
    createFromOptions: async (fileset: { wasmLoaderPath: string; wasmBinaryPath: string }, o: (typeof options)[number]) => {
      created.push(fileset)
      options.push(o)
      return { close() {} }
    },
  },
}))

// A stand-in for the hand model, pinned in its place: the real one is 7.8 MB and not in the repo.
const HAND = 'hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'
const model = new Uint8Array(4096).map((_, i) => (i * 31) & 255)
vi.mock('@/services/security/runtimePins', async (orig) => {
  const real = await orig<typeof import('@/services/security/runtimePins')>()
  const sha256 = createHash('sha256').update(model).digest('base64')
  return { ...real, MEDIAPIPE_MODEL_FILES: { ...real.MEDIAPIPE_MODEL_FILES, files: { ...real.MEDIAPIPE_MODEL_FILES.files, [HAND]: { size: model.length, sha256 } } } }
})

const wasmDir = resolve(__dirname, '../../../../node_modules/@mediapipe/tasks-vision/wasm')
let tamper = false
let tamperModel = false
const requested: string[] = []

beforeEach(async () => {
  const { __resetPinnedForTest } = await import('@/services/security/pinnedFetch')
  __resetPinnedForTest()
  created.length = 0
  options.length = 0
  requested.length = 0
  tamper = false
  tamperModel = false
  vi.stubGlobal('caches', undefined)
  vi.stubGlobal('Worker', undefined) // the page runs it: a worker's own fetches can't be stood in for
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requested.push(url)
    if (url.endsWith('.task')) {
      const bytes = model.slice()
      if (tamperModel) bytes[100] ^= 1
      return new Response(bytes)
    }
    const bytes = new Uint8Array(readFileSync(resolve(wasmDir, url.slice(url.lastIndexOf('/') + 1))))
    if (tamper && url.endsWith('.js')) bytes[100] ^= 1
    return new Response(bytes)
  }))
  let n = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:pinned-${n++}`)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('MediaPipe WASM, pinned', () => {
  it('hands MediaPipe blob: URLs of the pinned SIMD files', async () => {
    vi.resetModules()
    const { mediaPipeService, MEDIAPIPE_VISION_VERSION } = await import('@/services/ai/MediaPipeService')
    await mediaPipeService.load('hand')
    expect(created).toHaveLength(1)
    expect(created[0].wasmLoaderPath).toMatch(/^blob:pinned-/)
    expect(created[0].wasmBinaryPath).toMatch(/^blob:pinned-/)
    expect(requested.sort()).toEqual([
      `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm/vision_wasm_internal.js`,
      `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm/vision_wasm_internal.wasm`,
      `https://storage.googleapis.com/mediapipe-models/${HAND}`,
    ])
  })

  it('hands MediaPipe the numbered model\'s checked bytes, never a URL', async () => {
    vi.resetModules()
    const { mediaPipeService } = await import('@/services/ai/MediaPipeService')
    await mediaPipeService.load('hand')
    expect(options[0].baseOptions.modelAssetPath).toBeUndefined()
    expect(options[0].baseOptions.modelAssetBuffer).toEqual(model)
  })

  it('never gives MediaPipe a model that is not the pinned file', async () => {
    vi.resetModules()
    tamperModel = true
    const { mediaPipeService } = await import('@/services/ai/MediaPipeService')
    await expect(mediaPipeService.load('hand')).rejects.toThrow(/MediaPipe's model hand_landmarker.task's download .* not run/)
    expect(created).toHaveLength(0)
  })

  it('says a browser without WebAssembly SIMD needs a newer one, before downloading anything', async () => {
    vi.resetModules()
    vi.spyOn(WebAssembly, 'validate').mockReturnValue(false)
    const { mediaPipeService, NO_SIMD } = await import('@/services/ai/MediaPipeService')
    await expect(mediaPipeService.load('hand')).rejects.toThrow(NO_SIMD)
    expect(requested).toEqual([])
  })

  it('never gives MediaPipe a loader that is not the pinned file', async () => {
    vi.resetModules()
    tamper = true
    const { mediaPipeService } = await import('@/services/ai/MediaPipeService')
    await expect(mediaPipeService.load('hand')).rejects.toThrow(/MediaPipe's vision runtime's download .* not run/)
    expect(created).toHaveLength(0)
  })
})
