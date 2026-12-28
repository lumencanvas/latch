/**
 * AI Inference Service
 *
 * Manages AI model lifecycle and inference for the LATCH application.
 * Uses a Web Worker for inference to prevent UI blocking.
 * Features:
 * - WebGPU acceleration support
 * - Model caching with IndexedDB
 * - Progress tracking during downloads
 * - Memory management and cleanup
 */

import type { Env } from '@hackbuild/ai-env'
import { aiEnvNow, fitFor, getAiEnv, rungsFor } from './modelRecords'
import { collectTransferables, type SerializedImage } from './imageTransfer'
import { markModelUsed, requestPersistentStorage } from './modelStorage'
import { WorkerFacade } from '@/services/worker/WorkerFacade'
import { isOutOfMemory } from './modelCache'
import { deriveAiModels } from './models/transformers/derive'
import { setModelSelectResolver } from '@/engine/defineNode'

// Model load states
export type ModelLoadState = 'idle' | 'loading' | 'ready' | 'error'

// Device options
export type DeviceType = 'cpu' | 'webgpu'

// Quantization options (affects model size and speed)
export type DType = 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16'

export interface ModelInfo {
  state: ModelLoadState
  progress: number
  error?: string
  loadedAt?: number
  device?: DeviceType
  dtype?: DType
  /** The precision it loaded at, readable ("fp16", or "vision fp32 · decoder q4" for split models). */
  precision?: string
  /** Devices/precisions tried before the one that loaded (a GPU that fell back to CPU, say). */
  fallbacks?: Array<{ device: string; dtype: unknown; kind: string; error: string }>
}

export interface AIState {
  initialized: boolean
  loadedModels: Map<string, ModelInfo>
  webgpuAvailable: boolean
  useWebGPU: boolean
  defaultDType: DType
  useBrowserCache: boolean
  autoLoadModels: string[] // List of "task:modelId" keys to auto-load
  selectedModels: Record<string, string> // Task ID -> selected model ID
}

// Model option with size + license info
export interface ModelOption {
  id: string
  name: string
  size: string
  /** SPDX-ish license id (e.g. 'apache-2.0', 'mit', 'llama3.2', 'gemma'). */
  license: string
}

// Model definition with metadata
export interface ModelDefinition {
  id: string
  name: string
  task: string
  description: string
  defaultModel: string
  defaultSize: string
  /** License of the default model (alternates carry their own). */
  defaultLicense: string
  alternateModels: ModelOption[]
  supportsWebGPU: boolean
  category: 'text' | 'vision' | 'audio' | 'multimodal'
}

// The in-browser transformers.js (ONNX Runtime Web) model catalog — now DERIVED from the
// co-located `models/transformers/*.model.ts` specs + `models/transformers/taskCatalog.ts`
// (see `models/transformers/derive.ts`; EXTENSIBILITY §8). Repo ids + sizes were
// network-verified against live Hugging Face pages on 2026-06-14; actual in-browser
// load+run remains a manual check. Defaults stay conservative (small, proven); modern
// higher-quality models are offered as alternates. Adding a model = drop one `*.model.ts`
// + reference its id in taskCatalog. Deep-equal gated against the frozen baseline (POLICIES §1).
export const AI_MODELS: ModelDefinition[] = deriveAiModels()

export interface ModelSelectOption {
  value: string
  label: string
}

/**
 * Build the `model` select options for an AI task from `AI_MODELS`: an "auto"
 * entry (value `''`) followed by each alternate model. Value `''` resolves to the
 * task default at inference time — every service method keys on
 * `modelId || getDefaultModel(task)` — so a node whose select is left on the
 * default behaves exactly as it did before a select existed (and old saved flows,
 * which have no `model` control, resolve the same way). Pure over the catalog, so
 * it's cheap to call at node-definition time and trivially testable. The source
 * swaps to the model registry once models are co-located; the hand-authored
 * catalog stays authoritative until the sign-off-gated derive.
 */
/** Said after a model's name in a node's model select when it won't run here, or only slowly. */
function fitNote(modelId: string, env: Env | null): string {
  const fit = env ? fitFor(modelId, env) : null
  if (!fit) return ''
  if (!fit.ok) return ` · won't run here (${fit.fit})`
  return fit.fit === 'fits on cpu, slow' ? ' · slow here (CPU)' : ''
}

/** Options handed out before the device probe finished, relabelled once it has. */
const issuedOptions: Array<{ option: ModelSelectOption; modelId: string; base: string }> = []

export function getModelSelectOptions(task: string): ModelSelectOption[] {
  const def = AI_MODELS.find((m) => m.task === task)
  if (!def) return []
  const defaultName = def.defaultModel.split('/').pop() ?? def.defaultModel
  const env = aiEnvNow()
  const rows: Array<[string, string, string]> = [
    ['', def.defaultModel, `Default — ${defaultName} (${def.defaultSize})`],
    ...def.alternateModels.map((m): [string, string, string] => [m.id, m.id, `${m.name} (${m.size})`]),
  ]
  return rows.map(([value, modelId, base]) => {
    const option = { value, label: base + fitNote(modelId, env) }
    if (!env) issuedOptions.push({ option, modelId, base })
    return option
  })
}

// Node selects are built at startup, before the probe answers: relabel them in place once it does.
void getAiEnv().then((env) => {
  for (const { option, modelId, base } of issuedOptions.splice(0)) option.label = base + fitNote(modelId, env)
}).catch(() => { /* no probe: selects keep their plain labels */ })

// Inject the AI catalog into `defineNode`'s global model-select resolver. This is THE
// seam that makes the declarative `defineNode({ models: [{ task }] })` path work for any
// node: the engine stays catalog-agnostic (arrow points AI→engine, never the reverse) and
// gets the populated select from here. Default `''` resolves to the task default at
// inference time (`modelId || getDefaultModel`), so adopting the select is additive and a
// saved flow with no `model` value behaves exactly as before. Runs at module load: the AI nodes
// import their executor (→ this module) before their own `defineNode()`, so their selects populate
// at glob time; and `nodeRegistry` re-derives every `models:` spec after this module loads, so any
// other node populates too. Replaces the retired `registry/ai/modelSelect.ts` `withModelSelect` shim.
setModelSelectResolver((task) => ({ options: getModelSelectOptions(task), default: '' }))

// Progress callback type
type ProgressCallback = (progress: number) => void

// Default timeout for worker requests (5 minutes for model loading)
const DEFAULT_REQUEST_TIMEOUT = 5 * 60 * 1000

/**
 * A run that ran out of memory says what to do. With the worker's memory full of loaded models,
 * Generate can't make the small sessions it needs ("Can't create a session … std::bad_alloc").
 * Unloading a model makes room in that worker; reloading the page starts it afresh.
 */
function withMemoryAdvice(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error)
  if (!isOutOfMemory(message)) return error
  return new Error(`${message}. Out of memory: unload AI models you aren't using in the AI Model Manager, or reload the page.`)
}

/** 'fp16' stays 'fp16'; a per-part dtype reads "vision fp32 · decoder q4" (names shortened). */
function precisionText(dtype: unknown): string {
  if (typeof dtype === 'string') return dtype
  if (!dtype || typeof dtype !== 'object') return ''
  return Object.entries(dtype as Record<string, string>)
    .map(([part, d]) => `${part.replace(/_model(_merged)?$|_tokens$|_encoder$/, '').replace(/_/g, ' ')} ${d}`)
    .join(' · ')
}

type AIWorkerMessage = {
  type: string
  id: number
  progress?: number
  success?: boolean
  data?: unknown
  loaded?: boolean
  used?: { device: string; dtype: unknown } | null
  failures?: ModelInfo['fallbacks']
  error?: string
}
type MessageOps = {
  progress(id: number, p: number): void
  settle(id: number, v: unknown): void
  fail(id: number, e: Error): void
}
/** One worker's replies → that facade's pending requests (shared by both lanes). */
function routeAIWorkerMessage(data: unknown, ops: MessageOps): void {
  const msg = data as AIWorkerMessage
  switch (msg.type) {
    case 'progress':
      // Routed by request id to that load's own callback (loadModel updates its model's info).
      ops.progress(msg.id, msg.progress ?? 0)
      break
    case 'loaded':
      if (msg.success) ops.settle(msg.id, { used: msg.used ?? null, failures: msg.failures ?? [] })
      else ops.fail(msg.id, new Error(msg.error || 'Failed to load model'))
      break
    case 'result':
      if (msg.success) ops.settle(msg.id, msg.data)
      else ops.fail(msg.id, new Error(msg.error || 'Inference failed'))
      break
    case 'checkResult':
      ops.settle(msg.id, msg.loaded)
      break
  }
}

/** A module worker (Transformers.js and onnxruntime-web need ES `import`), told first whether to keep what it downloads. */
function startAIWorker(keepsDownloads: boolean): Worker {
  const worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' })
  worker.postMessage({ type: 'setCache', enabled: keepsDownloads })
  return worker
}

/**
 * Generative tasks (vision-language captions and answers, text generation) run for seconds per
 * call. In the one AI worker they blocked everything behind them: a 27 MB depth model sat at 0%
 * until a caption finished. They get their own worker (same script), spawned on first use, so
 * depth, detection and the rest never queue behind a generation.
 */
const GENERATIVE_TASKS = new Set(['text-generation', 'text2text-generation', 'image-text-to-text', 'image-to-text', 'text-to-image', 'stems', 'audio-to-midi'])

class GenerativeLane extends WorkerFacade {
  constructor(private keepsDownloads: () => boolean) {
    super({ defaultTimeout: DEFAULT_REQUEST_TIMEOUT })
  }
  protected createWorker(): Worker {
    return startAIWorker(this.keepsDownloads())
  }
  protected get label(): string {
    return 'AIInference (generative)'
  }
  protected handleMessage(data: unknown): void {
    routeAIWorkerMessage(data, {
      progress: (id, p) => this.reportProgress(id, p),
      settle: (id, v) => this.settle(id, v),
      fail: (id, e) => this.fail(id, e),
    })
  }
  send<T>(message: Record<string, unknown>, opts: Parameters<WorkerFacade['request']>[1]): Promise<T> {
    return this.request<T>(message, opts)
  }
  post(message: Record<string, unknown>): void {
    this.notify(message)
  }
  get running(): boolean {
    return this.worker !== null
  }
  stop(reason: string): void {
    this.terminate(reason)
  }
}

/** A note found in audio: start and length in seconds, MIDI note, velocity 0–1, and the drum for a hit. */
export interface TranscribedNote { t: number; dur: number; m: number; v: number; drum?: string }

class AIInferenceService extends WorkerFacade {
  private generative = new GenerativeLane(() => this._useBrowserCache)
  private _initialized = false
  private _modelInfo = new Map<string, ModelInfo>()
  private _listeners = new Set<() => void>()
  private _webgpuAvailable = false
  /** Use the GPU when a model's ladder offers it (default). Off = CPU only. */
  private _useWebGPU = true
  private _useBrowserCache = true
  private _defaultDType: DType = 'q4'
  private _loadedModels = new Set<string>()
  private _autoLoadModels: string[] = []
  private _selectedModels: Record<string, string> = {}
  private _settingsLoaded = false

  constructor() {
    super({ defaultTimeout: DEFAULT_REQUEST_TIMEOUT })
    // The worker (1 MB) starts with the first model someone uses: most flows have none.
    this.checkWebGPU()
  }

  protected get label(): string {
    return 'AIInference'
  }

  protected createWorker(): Worker {
    return startAIWorker(this._useBrowserCache)
  }

  // Route worker messages to the shared facade's pending-request bookkeeping.
  protected handleMessage(data: unknown): void {
    routeAIWorkerMessage(data, {
      progress: (id, p) => this.reportProgress(id, p),
      settle: (id, v) => this.settle(id, v),
      fail: (id, e) => this.fail(id, e),
    })
  }

  // Send a request to the worker and await its response. Transfers image pixel
  // buffers zero-copy (non-image messages produce an empty transfer list); the
  // pending-promise + timeout bookkeeping lives in WorkerFacade.
  private sendToWorker<T>(
    message: Record<string, unknown>,
    onProgress?: ProgressCallback,
    timeout: number = DEFAULT_REQUEST_TIMEOUT
  ): Promise<T> {
    const opts = {
      transfer: collectTransferables(message.args as readonly unknown[] | undefined),
      onProgress,
      timeout,
    }
    const sent = GENERATIVE_TASKS.has(message.task as string)
      ? this.generative.send<T>(message, opts)
      : this.request<T>(message, opts)
    return message.type === 'infer' ? sent.catch((error: unknown) => { throw withMemoryAdvice(error) }) : sent
  }

  // Check WebGPU availability
  private async checkWebGPU(): Promise<void> {
    // One device probe for all of AI (WebGPU, shader-f16, memory…), shared with model fit.
    try {
      const env = await getAiEnv()
      this._webgpuAvailable = env.webgpu
    } catch {
      this._webgpuAvailable = false
    }
    this._initialized = true
    this.notifyListeners()
  }

  // Get current state
  getState(): AIState {
    return {
      initialized: this._initialized,
      loadedModels: new Map(this._modelInfo),
      webgpuAvailable: this._webgpuAvailable,
      useWebGPU: this._useWebGPU,
      defaultDType: this._defaultDType,
      useBrowserCache: this._useBrowserCache,
      autoLoadModels: [...this._autoLoadModels],
      selectedModels: { ...this._selectedModels },
    }
  }

  // Get available models
  getAvailableModels(): ModelDefinition[] {
    return AI_MODELS
  }

  // Get model definition by task
  getModelDefinition(task: string): ModelDefinition | undefined {
    return AI_MODELS.find((m) => m.task === task)
  }

  /**
   * The model a node on "Default" uses for a task: the one the person picked for that task in
   * the AI Models manager, else the catalog default. (Picks are stored by catalog entry id,
   * which differs from the task for some entries, e.g. VLA's 'vision-language'.)
   */
  getDefaultModel(task: string): string {
    const entry = AI_MODELS.find((m) => m.task === task)
    if (!entry) return ''
    const picked = this._selectedModels[entry.id] ?? this._selectedModels[task]
    const offered = picked && (picked === entry.defaultModel || entry.alternateModels.some((a) => a.id === picked))
    return offered ? picked : entry.defaultModel
  }

  // Get model info
  getModelInfo(task: string, modelId?: string): ModelInfo | undefined {
    const key = `${task}:${modelId || this.getDefaultModel(task)}`
    return this._modelInfo.get(key)
  }

  /** Every model the service knows about, as [`task:modelId`, info] (for status displays). */
  listModelInfo(): [string, ModelInfo][] {
    return [...this._modelInfo.entries()]
  }

  // Check if model is loaded
  isModelLoaded(task: string, modelId?: string): boolean {
    const key = `${task}:${modelId || this.getDefaultModel(task)}`
    return this._loadedModels.has(key)
  }

  // Subscribe to state changes
  subscribe(listener: () => void): () => void {
    this._listeners.add(listener)
    return () => this._listeners.delete(listener)
  }

  // Notify all listeners
  private notifyListeners(): void {
    for (const listener of this._listeners) {
      listener()
    }
  }

  // Update model info
  private updateModelInfo(key: string, info: Partial<ModelInfo>): void {
    const existing = this._modelInfo.get(key) || { state: 'idle', progress: 0 }
    this._modelInfo.set(key, { ...existing, ...info })
    this.notifyListeners()
  }

  // Set WebGPU preference
  setUseWebGPU(use: boolean): void {
    this._useWebGPU = use
    this.notifyListeners()
  }

  // Get WebGPU availability
  isWebGPUAvailable(): boolean {
    return this._webgpuAvailable
  }

  // Set default quantization
  setDefaultDType(dtype: DType): void {
    this._defaultDType = dtype
    this.notifyListeners()
  }

  // Get browser cache setting
  isBrowserCacheEnabled(): boolean {
    return this._useBrowserCache
  }

  // Set browser cache preference
  setUseBrowserCache(use: boolean): void {
    this._useBrowserCache = use
    // Notify worker of the change (no-op if the worker isn't spawned).
    this.notify({ type: 'setCache', enabled: use })
    this.generative.post({ type: 'setCache', enabled: use })
    this.notifyListeners()
  }

  // Get auto-load models
  getAutoLoadModels(): string[] {
    return [...this._autoLoadModels]
  }

  // Set auto-load models
  setAutoLoadModels(models: string[]): void {
    this._autoLoadModels = [...models]
    this.notifyListeners()
  }

  // Add a model to auto-load list
  addAutoLoadModel(task: string, modelId?: string): void {
    const model = modelId || this.getDefaultModel(task)
    const key = `${task}:${model}`
    if (!this._autoLoadModels.includes(key)) {
      this._autoLoadModels.push(key)
      this.notifyListeners()
    }
  }

  // Remove a model from auto-load list
  removeAutoLoadModel(task: string, modelId?: string): void {
    const model = modelId || this.getDefaultModel(task)
    const key = `${task}:${model}`
    this._autoLoadModels = this._autoLoadModels.filter(k => k !== key)
    this.notifyListeners()
  }

  // Check if a model is set to auto-load
  isAutoLoadEnabled(task: string, modelId?: string): boolean {
    const model = modelId || this.getDefaultModel(task)
    const key = `${task}:${model}`
    return this._autoLoadModels.includes(key)
  }

  // Get selected model for a task
  getSelectedModel(task: string): string {
    return this.getDefaultModel(task)
  }

  // Set selected model for a task
  setSelectedModel(task: string, modelId: string): void {
    this._selectedModels[task] = modelId
    this.notifyListeners()
  }

  // Load settings from storage (call this on app init)
  async loadSettingsFromStorage(): Promise<void> {
    if (this._settingsLoaded) return

    try {
      // Dynamic import to avoid circular dependency
      const { settingsStorage } = await import('../database')
      const settings = await settingsStorage.get()

      if (settings) {
        if (settings.aiAutoLoadModels) {
          this._autoLoadModels = settings.aiAutoLoadModels
        }
        if (settings.aiSelectedModels) {
          this._selectedModels = settings.aiSelectedModels
        }
        // The old aiUseWebGPU defaulted to off, so it isn't read: the GPU is on unless the person
        // chose CPU only (aiPreferCpu) since the switch to per-model ladders.
        if (settings.aiPreferCpu !== undefined) {
          this._useWebGPU = !settings.aiPreferCpu
        }
        if (settings.aiUseBrowserCache !== undefined) {
          this._useBrowserCache = settings.aiUseBrowserCache
          this.notify({ type: 'setCache', enabled: this._useBrowserCache })
          this.generative.post({ type: 'setCache', enabled: this._useBrowserCache })
        }
      }

      this._settingsLoaded = true
      this.notifyListeners()
    } catch (error) {
      console.error('[AIInference] Failed to load settings:', error)
    }
  }

  // Save settings to storage
  async saveSettingsToStorage(): Promise<void> {
    try {
      // Dynamic import to avoid circular dependency
      const { settingsStorage } = await import('../database')
      const existing = await settingsStorage.get()
      const defaults = settingsStorage.getDefaults()

      await settingsStorage.save({
        ...defaults,
        ...existing,
        aiAutoLoadModels: this._autoLoadModels,
        aiSelectedModels: this._selectedModels,
        aiPreferCpu: !this._useWebGPU,
        aiUseBrowserCache: this._useBrowserCache,
      })

    } catch (error) {
      console.error('[AIInference] Failed to save settings:', error)
    }
  }

  // Auto-load models from the auto-load list
  async autoLoadModels(onProgress?: (task: string, progress: number) => void): Promise<void> {
    if (this._autoLoadModels.length === 0) {
      return
    }


    for (const key of this._autoLoadModels) {
      const [task, modelId] = key.split(':')
      if (!task || !modelId) continue

      // Skip if already loaded
      if (this._loadedModels.has(key)) {
        continue
      }

      try {
        await this.loadModel(task, modelId, (progress) => {
          onProgress?.(task, progress)
        })
      } catch (error) {
        console.error(`[AIInference] Failed to auto-load ${key}:`, error)
        // Continue with other models even if one fails
      }
    }

  }

  // Clear cached models from IndexedDB
  async clearModelCache(): Promise<void> {
    // Clear from worker (this disposes all pipelines), started for it if no model has run: the files are its to delete
    await this.sendToWorker({ type: 'clearCache' }, undefined, 30000)
    if (this.generative.running) await this.generative.send({ type: 'clearCache' }, { timeout: 30000 }).catch(() => undefined)

    // Clear local state since models are now unloaded
    this._loadedModels.clear()
    this._modelInfo.clear()

    // Also try to clear IndexedDB directly for transformers.js
    try {
      const databases = await indexedDB.databases()
      for (const db of databases) {
        if (db.name && (db.name.includes('transformers') || db.name.includes('onnx'))) {
          indexedDB.deleteDatabase(db.name)
        }
      }
    } catch (error) {
      console.warn('[AIInference] Could not enumerate IndexedDB databases:', error)
    }

    this.notifyListeners()
  }

  // Load a model
  async loadModel(
    task: string,
    modelId?: string,
    onProgress?: ProgressCallback,
    options?: { device?: DeviceType; dtype?: DType }
  ): Promise<boolean> {
    const model = modelId || this.getDefaultModel(task)
    if (!model) {
      throw new Error(`No model specified for task: ${task}`)
    }

    // We're about to cache (potentially GB of) weights and the user has clearly
    // engaged with the ML feature — request durable storage now so the cache
    // survives eviction. Memoized + retries on denial (see modelStorage.ts).
    void requestPersistentStorage()

    const key = `${task}:${model}`

    // Return if already loaded
    if (this._loadedModels.has(key)) {
      const existing = this._modelInfo.get(key)
      if (existing?.state === 'ready') {
        return true
      }
    }

    // Mark as loading
    this.updateModelInfo(key, { state: 'loading', progress: 0 })

    try {

      // The model's ladder for this device (records + probe), CPU-only when the person chose that.
      // An explicit device/dtype (tests, callers that know better) is a one-rung ladder.
      const env = await getAiEnv().catch(() => null)
      const ladder = options?.device || options?.dtype
        ? [{ device: options.device === 'webgpu' ? 'webgpu' as const : 'wasm' as const, ...(options.dtype ? { dtype: options.dtype } : {}) }]
        : rungsFor(model, env, !this._useWebGPU)
      const device = options?.device || (this._useWebGPU && this._webgpuAvailable ? 'webgpu' : undefined)
      const dtype = options?.dtype || this._defaultDType

      const loaded = await this.sendToWorker<{ used?: { device: string; dtype: unknown } | null; failures?: ModelInfo['fallbacks'] } | true>(
        {
          type: 'load',
          task,
          model,
          options: { device, dtype, useBrowserCache: this._useBrowserCache, ...(ladder.length ? { ladder } : {}) },
        },
        (progress) => {
          this.updateModelInfo(key, { progress })
          onProgress?.(progress)
        }
      )

      const used = loaded && loaded !== true ? loaded.used : null
      const fallbacks = loaded && loaded !== true ? loaded.failures ?? [] : []
      if (fallbacks.length) {
        console.info(`[AIInference] ${model} loaded on ${used?.device ?? '?'} after: ${fallbacks.map((f) => `${f.device} ${JSON.stringify(f.dtype)} (${f.kind})`).join(', ')}`)
      }
      this._loadedModels.add(key)
      markModelUsed(model)
      this.updateModelInfo(key, {
        state: 'ready',
        progress: 100,
        loadedAt: Date.now(),
        device: (used?.device === 'webgpu' ? 'webgpu' : used ? 'wasm' : device || 'cpu') as DeviceType,
        dtype: (typeof used?.dtype === 'string' ? used.dtype : used?.dtype ? 'mixed' : dtype) as DType,
        precision: precisionText(used?.dtype ?? dtype),
        fallbacks,
      })

      return true
    } catch (error) {
      let message = error instanceof Error ? error.message : String(error)
      // A load that ran out of memory leaves behind the parts transformers.js had loaded, so that
      // worker can make no new sessions (generation makes small ones as it goes). Only a new worker
      // gets the memory back.
      if (GENERATIVE_TASKS.has(task) && isOutOfMemory(message) && this.generative.running) {
        this.restartGenerativeLane()
        message += ' The AI worker for generative models restarted to free its memory: load the models you were using there again.'
      }
      console.error(`[AIInference] Failed to load model: ${message}`)
      this.updateModelInfo(key, { state: 'error', error: message })
      throw message === (error instanceof Error ? error.message : String(error)) ? error : new Error(message)
    }
  }

  /**
   * A new worker for the generative tasks. The models loaded in the old one are forgotten: Text to
   * Image loads its model again on Generate, and the Model Manager shows the rest as not loaded.
   * Requests still running there fail. The reason must not read as out of memory, or their own
   * failed loads would restart it again.
   */
  private restartGenerativeLane(): void {
    this.generative.stop('The AI worker restarted to free memory')
    for (const key of [...this._loadedModels]) {
      if (!GENERATIVE_TASKS.has(key.slice(0, key.indexOf(':')))) continue
      this._loadedModels.delete(key)
      this._modelInfo.delete(key)
    }
    this.notifyListeners()
  }

  // Unload a model
  async unloadModel(task: string, modelId?: string): Promise<void> {
    const model = modelId || this.getDefaultModel(task)
    const key = `${task}:${model}`

    if (this._loadedModels.has(key)) {
      await this.sendToWorker({ type: 'unload', task, model })
      this._loadedModels.delete(key)
      this._modelInfo.delete(key)
      this.notifyListeners()
    }
  }

  // Dispose all models
  async dispose(): Promise<void> {
    if (this.worker) {
      try {
        await this.sendToWorker({ type: 'dispose' }, undefined, 5000) // Short timeout for dispose
      } catch {
        // Ignore timeout on dispose
      }
    }
    // Terminate the workers and reject any still-in-flight requests.
    this.terminate('Service disposed')
    this.generative.stop('Service disposed')
    this._loadedModels.clear()
    this._modelInfo.clear()
    this._initialized = false
    this.notifyListeners()
  }

  // ============================================
  // Task-specific inference methods
  // ============================================

  async generateText(
    prompt: string,
    options?: { maxLength?: number; temperature?: number },
    modelId?: string
  ): Promise<string> {
    const model = modelId || this.getDefaultModel('text-generation')
    const key = `text-generation:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('text-generation', model)
    }

    return this.sendToWorker<string>({
      type: 'infer',
      task: 'text-generation',
      model,
      method: 'generateText',
      args: [prompt, options],
    })
  }

  async text2text(
    input: string,
    options?: { maxLength?: number },
    modelId?: string
  ): Promise<string> {
    const model = modelId || this.getDefaultModel('text2text-generation')
    const key = `text2text-generation:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('text2text-generation', model)
    }

    return this.sendToWorker<string>({
      type: 'infer',
      task: 'text2text-generation',
      model,
      method: 'text2text',
      args: [input, options],
    })
  }

  async classifyImage(
    image: ImageData | HTMLCanvasElement | HTMLImageElement | string,
    topK = 5,
    modelId?: string
  ): Promise<Array<{ label: string; score: number }>> {
    const model = modelId || this.getDefaultModel('image-classification')
    const key = `image-classification:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('image-classification', model)
    }

    // Convert image to serializable format for worker
    const imageData = this.imageToSerializable(image)

    return this.sendToWorker<Array<{ label: string; score: number }>>({
      type: 'infer',
      task: 'image-classification',
      model,
      method: 'classifyImage',
      args: [imageData, topK],
    })
  }

  async detectObjects(
    image: ImageData | HTMLCanvasElement | HTMLImageElement | string,
    threshold = 0.5,
    modelId?: string
  ): Promise<Array<{ label: string; score: number; box: { xmin: number; ymin: number; xmax: number; ymax: number } }>> {
    const model = modelId || this.getDefaultModel('object-detection')
    const key = `object-detection:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('object-detection', model)
    }

    const imageData = this.imageToSerializable(image)

    return this.sendToWorker<Array<{ label: string; score: number; box: { xmin: number; ymin: number; xmax: number; ymax: number } }>>({
      type: 'infer',
      task: 'object-detection',
      model,
      method: 'detectObjects',
      args: [imageData, threshold],
    })
  }

  /**
   * Detect objects with a raw YOLO (v8/v9/GELAN) `.onnx` model via onnxruntime-web
   * in the worker. `modelUrl` is the full weights URL (lazy-loaded + cached worker
   * side). Returns the same shape as detectObjects. The first call downloads the
   * model (tens–hundreds of MB), hence the long timeout.
   */
  async detectYolo(
    image: ImageData | HTMLCanvasElement | HTMLImageElement | string,
    modelUrl: string,
    threshold = 0.25,
    iou = 0.45,
    onProgress?: ProgressCallback
  ): Promise<Array<{ label: string; score: number; box: { xmin: number; ymin: number; xmax: number; ymax: number } }>> {
    const imageData = this.imageToSerializable(image)

    return this.sendToWorker<Array<{ label: string; score: number; box: { xmin: number; ymin: number; xmax: number; ymax: number } }>>(
      {
        type: 'infer',
        task: 'yolo',
        model: modelUrl,
        method: 'detectYolo',
        args: [imageData, { threshold, iou }],
      },
      onProgress,
      300000 // first call downloads the model — allow up to 5 min
    )
  }

  /**
   * Segment Anything (SlimSAM): the mask of whatever is under the points (x, y in 0..1, label 1 =
   * include, 0 = exclude). `reuseEmbedding` skips the image encoder when the image hasn't changed
   * (moving the point on a still image is then cheap).
   */
  /**
   * Text to image (Janus-Pro): a 384×384 RGBA picture for a prompt. The first call downloads the
   * model (about 2.4 GB), hence the long timeout; each picture takes seconds on a GPU.
   */
  async generateImage(
    prompt: string,
    modelId?: string,
    onProgress?: ProgressCallback,
  ): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
    const model = modelId || this.getDefaultModel('text-to-image')
    if (!this._loadedModels.has(`text-to-image:${model}`)) await this.loadModel('text-to-image', model)
    // onProgress: 0–100 as the picture's image tokens are made.
    return this.sendToWorker({ type: 'infer', task: 'text-to-image', model, method: 'generateImage', args: [prompt] }, onProgress, 600000)
  }

  async segment(
    image: ImageData,
    points: Array<{ x: number; y: number; label?: number }>,
    options: { modelId?: string; reuseEmbedding?: boolean; key?: string } = {},
  ): Promise<{ width: number; height: number; data: Uint8Array; score: number }> {
    const model = options.modelId || this.getDefaultModel('mask-generation')
    if (!this._loadedModels.has(`mask-generation:${model}`)) await this.loadModel('mask-generation', model)
    const imageData = this.imageToSerializable(image)
    // `key` (the node's id): the worker's cached image embedding is reused only by its own node.
    return this.sendToWorker(
      { type: 'infer', task: 'mask-generation', model, method: 'segment', args: [imageData, points, !!options.reuseEmbedding, options.key] },
      undefined,
      300000,
    )
  }

  /**
   * Segment Everything (parity 7.4) on the same SlimSAM: a grid of point prompts, the masks
   * filtered by SAM's scores and de-duplicated (`services/ai/segmentEverything.ts`). Returns a label
   * map (0 = none, k + 1 = segments[k], largest first), each segment's whole mask as a bitset, and
   * its score, area (0–1) and box (0–1, [x0, y0, x1, y1]). Sized to the picture that was encoded.
   */
  async segmentEverything(
    image: ImageData,
    options: { perSide: number; minScore: number; minArea: number; maxSegments: number; modelId?: string; reuseEmbedding?: boolean; key?: string },
  ): Promise<{ width: number; height: number; labels: Uint8Array; masks: Uint8Array[]; segments: Array<{ score: number; area: number; box: [number, number, number, number] }> }> {
    const model = options.modelId || this.getDefaultModel('mask-generation')
    if (!this._loadedModels.has(`mask-generation:${model}`)) await this.loadModel('mask-generation', model)
    const imageData = this.imageToSerializable(image)
    const { perSide, minScore, minArea, maxSegments } = options
    return this.sendToWorker(
      { type: 'infer', task: 'mask-generation', model, method: 'segmentEverything', args: [imageData, { perSide, minScore, minArea, maxSegments }, !!options.reuseEmbedding, options.key] },
      undefined,
      300000,
    )
  }

  /**
   * Monocular depth estimation. Returns the depth map as a normalized 0–255
   * grayscale buffer (`channels` is usually 1). The first call downloads the
   * model (tens of MB), hence the long timeout.
   */
  async estimateDepth(
    image: ImageData | HTMLCanvasElement | HTMLImageElement | string,
    modelId?: string
  ): Promise<{ width: number; height: number; channels: number; data: number[] }> {
    const model = modelId || this.getDefaultModel('depth-estimation')
    const key = `depth-estimation:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('depth-estimation', model)
    }

    const imageData = this.imageToSerializable(image)

    return this.sendToWorker<{ width: number; height: number; channels: number; data: number[] }>(
      {
        type: 'infer',
        task: 'depth-estimation',
        model,
        method: 'estimateDepth',
        args: [imageData],
      },
      undefined,
      300000 // first call downloads the model — allow up to 5 min
    )
  }

  async transcribe(
    audio: Float32Array | Blob | string,
    modelId?: string
  ): Promise<string> {
    const model = modelId || this.getDefaultModel('automatic-speech-recognition')
    const key = `automatic-speech-recognition:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('automatic-speech-recognition', model)
    }

    // Convert Float32Array to regular array for serialization
    const audioData = audio instanceof Float32Array ? Array.from(audio) : audio

    return this.sendToWorker<string>({
      type: 'infer',
      task: 'automatic-speech-recognition',
      model,
      method: 'transcribe',
      args: [audioData],
    })
  }

  /**
   * Stems (plan 7.2): htdemucs splits a 44.1 kHz stereo mix into drums, bass, other and vocals, each
   * [left, right]. `quality` "fast" (fp16 weights, 166 MB, 10 % overlap) or "best" (fp32, 316 MB,
   * 40 %). onProgress: 0–50 downloading the model the first time, 50–100 separating. Runs in the
   * generative lane, so YOLO and voice detection keep going meanwhile.
   */
  separateStems(left: Float32Array, right: Float32Array, quality: 'fast' | 'best', onProgress?: ProgressCallback, signal?: AbortSignal): Promise<Float32Array[][]> {
    // The worker checks the token between segments: aborting stops the work, not only the wait.
    const token = `stems-${Date.now()}-${Math.random().toString(36).slice(2)}`
    signal?.addEventListener('abort', () => {
      this.sendToWorker({ type: 'infer', task: 'stems', method: 'cancelStems', args: [token] }).catch(() => {})
    }, { once: true })
    // An hour: the first run also downloads the model (166 or 316 MB).
    return this.sendToWorker({ type: 'infer', task: 'stems', model: `htdemucs-${quality}`, method: 'separateStems', args: [left, right, quality, token] }, onProgress, 60 * 60 * 1000)
  }

  /**
   * Audio to MIDI (plan 7.3): Basic Pitch notes and drum hits from mono audio at 22.05 kHz, the tempo
   * (yours when `tempo` > 0, else found), and a .mid with a Notes and a Drums track. onProgress 0–90
   * while listening for notes.
   */
  audioToMidi(
    mono: Float32Array,
    opts: { detail: 'tight' | 'normal' | 'loose'; melody: boolean; drums: boolean; tempo: number },
    onProgress?: ProgressCallback,
  ): Promise<{ notes: TranscribedNote[]; drums: TranscribedNote[]; bpm: number; midi: Uint8Array }> {
    return this.sendToWorker({ type: 'infer', task: 'audio-to-midi', model: 'basic-pitch', method: 'audioToMidi', args: [mono, opts] }, onProgress, 10 * 60 * 1000)
  }

  /**
   * The voice in a recording (mono, 44.1 kHz, a minute at most), as ZONOS3 Mini's 192 numbers. Its
   * engine has workers of its own (`zonos.ts`), and downloads 0.9 GB the first time: onProgress.
   */
  async cloneVoice(mono: Float32Array<ArrayBuffer>, onProgress?: ProgressCallback): Promise<number[]> {
    const { cloneVoice } = await import('./zonos')
    return cloneVoice(mono, onProgress)
  }

  /**
   * Silero VAD: the speech probability of each 512-sample frame (16 kHz) in `frames`, for stream
   * `key` (one per node: Silero carries its state between frames). The first call downloads the
   * 2.2 MB model. `frames` is sent as is (and may be transferred): pass a copy you don't need.
   */
  vadProbs(key: string, frames: Float32Array): Promise<number[]> {
    return this.sendToWorker<number[]>({ type: 'infer', task: 'vad', model: 'silero-vad-v5', method: 'vadProbs', args: [key, frames] }, undefined, 120000)
  }

  /** Free stream `key`'s Silero state. */
  releaseVad(key: string): void {
    this.sendToWorker({ type: 'infer', task: 'vad', model: 'silero-vad-v5', method: 'vadRelease', args: [key, null] }).catch(() => {})
  }

  async analyzeSentiment(
    text: string,
    modelId?: string
  ): Promise<Array<{ label: string; score: number }>> {
    const model = modelId || this.getDefaultModel('sentiment-analysis')
    const key = `sentiment-analysis:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('sentiment-analysis', model)
    }

    return this.sendToWorker<Array<{ label: string; score: number }>>({
      type: 'infer',
      task: 'sentiment-analysis',
      model,
      method: 'analyzeSentiment',
      args: [text],
    })
  }

  async extractFeatures(
    text: string,
    modelId?: string
  ): Promise<number[]> {
    const model = modelId || this.getDefaultModel('feature-extraction')
    const key = `feature-extraction:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('feature-extraction', model)
    }

    return this.sendToWorker<number[]>({
      type: 'infer',
      task: 'feature-extraction',
      model,
      method: 'extractFeatures',
      args: [text],
    })
  }

  async captionImage(
    image: ImageData | HTMLCanvasElement | HTMLImageElement | string,
    modelId?: string
  ): Promise<string> {
    const model = modelId || this.getDefaultModel('image-to-text')
    const key = `image-to-text:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('image-to-text', model)
    }

    const imageData = this.imageToSerializable(image)

    return this.sendToWorker<string>({
      type: 'infer',
      task: 'image-to-text',
      model,
      method: 'captionImage',
      args: [imageData],
    })
  }

  /**
   * Vision-language-action (VLM-as-policy): run a SmolVLM-style model on an image
   * + a natural-language instruction and return the model's text response (an
   * answer or an action). Loads the model on first use.
   */
  async visionAction(
    image: ImageData | HTMLCanvasElement | HTMLImageElement,
    instruction: string,
    options?: { modelId?: string; maxNewTokens?: number }
  ): Promise<string> {
    const model = options?.modelId || this.getDefaultModel('image-text-to-text')
    const key = `image-text-to-text:${model}`

    if (!this._loadedModels.has(key)) {
      await this.loadModel('image-text-to-text', model)
    }

    const imageData = this.imageToSerializable(image)
    if (typeof imageData === 'string') {
      throw new Error('visionAction requires pixel image data, not a URL string')
    }

    return this.sendToWorker<string>({
      type: 'infer',
      task: 'image-text-to-text',
      model,
      method: 'visionAction',
      args: [imageData, instruction, options?.maxNewTokens ?? 64],
    })
  }

  // Helper to convert an image to the worker payload. Pixels are kept as a
  // Uint8ClampedArray so sendToWorker can transfer the backing buffer (zero-copy)
  // rather than structured-cloning a large number[] (the former Array.from path).
  private imageToSerializable(
    image: ImageData | HTMLCanvasElement | HTMLImageElement | string
  ): SerializedImage | string {
    if (typeof image === 'string') {
      return image
    }

    if (image instanceof ImageData) {
      // The caller owns this ImageData and may reuse it, so copy rather than
      // transfer (and detach) its buffer.
      return {
        width: image.width,
        height: image.height,
        data: new Uint8ClampedArray(image.data),
      }
    }

    let imageData: ImageData
    if (image instanceof HTMLCanvasElement) {
      const ctx = image.getContext('2d')!
      imageData = ctx.getImageData(0, 0, image.width, image.height)
    } else if (image instanceof HTMLImageElement) {
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth || image.width
      canvas.height = image.naturalHeight || image.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    } else {
      throw new Error('Unsupported image type')
    }

    // Fresh getImageData buffer we own — safe to transfer directly (no copy).
    return {
      width: imageData.width,
      height: imageData.height,
      data: imageData.data,
    }
  }
}

// Singleton instance
export const aiInference = new AIInferenceService()
