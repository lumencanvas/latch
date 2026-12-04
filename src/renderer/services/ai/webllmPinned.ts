/**
 * WebLLM's model libraries, pinned (decision 30). Each model runs a compiled WebAssembly library
 * that web-llm's prebuilt config loads from the moving `main` branch of mlc-ai/binary-mlc-llm-libs.
 * LATCH hands web-llm a config of its own instead: only models whose library is pinned
 * (security/webllmPins.ts), each loaded from the pinned commit and checked by web-llm against its
 * SHA-256 (`integrity.model_lib`) before it runs. A model not in that list isn't loaded at all.
 *
 * Structural types only: @mlc-ai/web-llm stays a dynamic import (see WebLLMService).
 */
import { WEBLLM_LIBS, WEBLLM_LIBS_BASE, WEBLLM_LIBS_MAIN } from '@/services/security/webllmPins'

interface ModelRecordLike {
  model_id: string
  model_lib: string
  integrity?: Record<string, unknown>
}
interface AppConfigLike {
  model_list: ModelRecordLike[]
}

/** The prebuilt config, cut to the models whose library is pinned, each pointed at the pinned copy. */
export function pinnedAppConfig<T extends AppConfigLike>(prebuilt: T): T {
  const model_list: ModelRecordLike[] = []
  for (const r of prebuilt.model_list) {
    if (!r.model_lib.startsWith(WEBLLM_LIBS_MAIN)) continue
    const path = r.model_lib.slice(WEBLLM_LIBS_MAIN.length)
    const pin = WEBLLM_LIBS[path]
    if (!pin) continue
    model_list.push({ ...r, model_lib: `${WEBLLM_LIBS_BASE}${path}`, integrity: { ...r.integrity, model_lib: `sha256-${pin.sha256}`, onFailure: 'error' } })
  }
  return { ...prebuilt, model_list }
}

/** web-llm's Cache Storage bucket for model libraries (its default). */
const LIBRARY_CACHE = 'webllm/wasm'

/**
 * After web-llm refused a library: forget its kept copy (web-llm caches a download before checking
 * it, so a bad one would be refused on every load), and say so plainly. Null for other failures.
 */
export async function forgetRefusedLibrary(err: unknown): Promise<string | null> {
  const m = /Integrity verification failed for (\S+)/.exec(err instanceof Error ? err.message : String(err))
  if (!m) return null
  try {
    await (await caches.open(LIBRARY_CACHE)).delete(m[1])
  } catch { /* no Cache Storage: nothing kept */ }
  return "The model's runtime library was incomplete or not the expected file, so it was not run: check the connection and try again"
}

/** The part of @mlc-ai/web-llm this uses. */
export interface WebLLMLike<E> {
  prebuiltAppConfig: AppConfigLike
  CreateWebWorkerMLCEngine(worker: Worker, modelId: string, config: { appConfig: AppConfigLike; initProgressCallback: (r: { progress: number; text: string }) => void }): Promise<E>
}

/** Start a web-llm engine for one of the pinned models in a worker `makeWorker` creates. */
export async function createPinnedEngine<E>(
  webllm: WebLLMLike<E>,
  makeWorker: () => Worker,
  modelId: string,
  onProgress: (r: { progress: number; text: string }) => void,
): Promise<{ engine: E; worker: Worker }> {
  const appConfig = pinnedAppConfig(webllm.prebuiltAppConfig)
  if (!appConfig.model_list.some((r) => r.model_id === modelId)) {
    throw new Error(`${modelId} isn't one of LATCH's WebLLM models, so it was not loaded`)
  }
  const worker = makeWorker()
  try {
    const engine = await webllm.CreateWebWorkerMLCEngine(worker, modelId, { appConfig, initProgressCallback: onProgress })
    return { engine, worker }
  } catch (e) {
    worker.terminate()
    const refused = await forgetRefusedLibrary(e)
    throw refused ? new Error(refused) : e
  }
}
