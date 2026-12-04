/**
 * WebLLM's model libraries are pinned (decision 30): LATCH's models load theirs from one commit and
 * web-llm checks each against its SHA-256 before it runs; any other model isn't loaded.
 */
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { prebuiltAppConfig } from '@mlc-ai/web-llm'
import { createPinnedEngine, forgetRefusedLibrary, pinnedAppConfig } from '@/services/ai/webllmPinned'
import { WEBLLM_LIBS_BASE, WEBLLM_LIBS_MAIN } from '@/services/security/webllmPins'

const catalog = [...readFileSync(resolve(__dirname, '../../../../src/renderer/services/ai/models/webllm/order.ts'), 'utf8').matchAll(/'([^']+-MLC)'/g)].map((m) => m[1])

describe('WebLLM model libraries, pinned', () => {
  it("covers every model in LATCH's catalog, from the pinned commit, checked by hash", () => {
    expect(catalog.length).toBeGreaterThan(20)
    const pinned = pinnedAppConfig(prebuiltAppConfig)
    for (const id of catalog) {
      const r = pinned.model_list.find((m) => m.model_id === id)
      expect(r, `${id}: rerun scripts/pin-webllm-libs.mjs`).toBeDefined()
      expect(r!.model_lib.startsWith(WEBLLM_LIBS_BASE)).toBe(true)
      expect(r!.integrity).toMatchObject({ model_lib: expect.stringMatching(/^sha256-[A-Za-z0-9+/]{43}=$/), onFailure: 'error' })
    }
    expect(WEBLLM_LIBS_BASE).toMatch(/\/[0-9a-f]{40}\/$/) // a commit, not a branch
  })

  it('leaves out models whose library is not pinned', () => {
    const cfg = pinnedAppConfig({
      model_list: [
        { model_id: 'unpinned', model_lib: `${WEBLLM_LIBS_MAIN}web-llm-models/v0_2_87/base/Other-webgpu.wasm` },
        { model_id: 'elsewhere', model_lib: 'https://example.com/lib.wasm' },
      ],
    })
    expect(cfg.model_list).toEqual([])
  })
})

describe('Starting a WebLLM engine', () => {
  const worker = () => ({ terminate: vi.fn() }) as unknown as Worker
  const fakeWebLLM = (create: (...a: unknown[]) => Promise<unknown>) => ({ prebuiltAppConfig, CreateWebWorkerMLCEngine: vi.fn(create) })

  it('hands web-llm the pinned config', async () => {
    const webllm = fakeWebLLM(async () => 'engine')
    const { engine } = await createPinnedEngine(webllm, worker, catalog[0], () => {})
    expect(engine).toBe('engine')
    const appConfig = webllm.CreateWebWorkerMLCEngine.mock.calls[0][2] as { appConfig: ReturnType<typeof pinnedAppConfig> }
    expect(appConfig.appConfig.model_list.every((r) => r.model_lib.startsWith(WEBLLM_LIBS_BASE) && r.integrity?.model_lib)).toBe(true)
  })

  it('refuses a model outside the catalog before starting anything', async () => {
    const webllm = fakeWebLLM(async () => 'engine')
    const makeWorker = vi.fn(worker)
    await expect(createPinnedEngine(webllm, makeWorker, 'Some-Other-Model-MLC', () => {})).rejects.toThrow(/isn't one of LATCH's WebLLM models/)
    expect(makeWorker).not.toHaveBeenCalled()
    expect(webllm.CreateWebWorkerMLCEngine).not.toHaveBeenCalled()
  })

  it('forgets a refused library so the next load downloads it again, and says why', async () => {
    const url = `${WEBLLM_LIBS_BASE}web-llm-models/v0_2_87/base/x-webgpu.wasm`
    const del = vi.fn(async () => true)
    vi.stubGlobal('caches', { open: vi.fn(async () => ({ delete: del })) })
    const w = worker()
    const webllm = fakeWebLLM(async () => { throw new Error(`Integrity verification failed for ${url}\n  Expected: sha256-a\n  Actual: sha256-b`) })
    await expect(createPinnedEngine(webllm, () => w, catalog[0], () => {})).rejects.toThrow(/not the expected file, so it was not run/)
    expect(del).toHaveBeenCalledWith(url)
    expect(w.terminate).toHaveBeenCalled()
    expect(await forgetRefusedLibrary(new Error('out of memory'))).toBeNull()
    vi.unstubAllGlobals()
  })
})
