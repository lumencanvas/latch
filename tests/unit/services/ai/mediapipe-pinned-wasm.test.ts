/**
 * MediaPipe's WASM runtime is fetched pinned (decision 30): MediaPipe gets blob: URLs of the exact
 * files, and a download that isn't them never reaches it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const created: Array<{ wasmLoaderPath: string; wasmBinaryPath: string }> = []
vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: { forVisionTasks: async () => { throw new Error('unpinned loader used') } },
  HandLandmarker: { createFromOptions: async (fileset: { wasmLoaderPath: string; wasmBinaryPath: string }) => { created.push(fileset); return { close() {} } } },
}))

const wasmDir = resolve(__dirname, '../../../../node_modules/@mediapipe/tasks-vision/wasm')
let tamper = false
const requested: string[] = []

beforeEach(async () => {
  const { __resetPinnedForTest } = await import('@/services/security/pinnedFetch')
  __resetPinnedForTest()
  created.length = 0
  requested.length = 0
  tamper = false
  vi.stubGlobal('caches', undefined)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requested.push(url)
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
    await mediaPipeService.loadHandLandmarker()
    expect(created).toHaveLength(1)
    expect(created[0].wasmLoaderPath).toMatch(/^blob:pinned-/)
    expect(created[0].wasmBinaryPath).toMatch(/^blob:pinned-/)
    expect(requested.sort()).toEqual([
      `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm/vision_wasm_internal.js`,
      `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VISION_VERSION}/wasm/vision_wasm_internal.wasm`,
    ])
  })

  it('says a browser without WebAssembly SIMD needs a newer one, before downloading anything', async () => {
    vi.resetModules()
    vi.spyOn(WebAssembly, 'validate').mockReturnValue(false)
    const { mediaPipeService, NO_SIMD } = await import('@/services/ai/MediaPipeService')
    await expect(mediaPipeService.loadHandLandmarker()).rejects.toThrow(NO_SIMD)
    expect(requested).toEqual([])
  })

  it('never gives MediaPipe a loader that is not the pinned file', async () => {
    vi.resetModules()
    tamper = true
    const { mediaPipeService } = await import('@/services/ai/MediaPipeService')
    await expect(mediaPipeService.loadHandLandmarker()).rejects.toThrow(/MediaPipe's vision runtime's download .* not run/)
    expect(created).toHaveLength(0)
  })
})
