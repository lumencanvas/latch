/**
 * The AI worker's model cache: which entry a task's model lives in, which tasks use each entry, and
 * loads still in flight. Kept out of `ai.worker.ts`, which imports transformers.js and ONNX Runtime
 * when it loads, so it can be tested.
 *
 * Some models serve several tasks and load once for all of them:
 * - vision-language models (SmolVLM, LFM2-VL, Qwen 3.5, Gemma 4): answering about an image
 *   (image-text-to-text) and captioning (image-to-text);
 * - Janus-Pro: those two and drawing (text-to-image).
 *
 * A second copy would not fit: a worker's ONNX Runtime has one wasm heap (4 GB at most), and a
 * second Janus-Pro (2.4 GB) beside the first ran out of memory (std::bad_alloc). transformers.js
 * doesn't release the sessions of a load that fails partway, so that failure also left the worker
 * unable to create the small sessions generation makes as it goes.
 */

export const VLM_MODEL_RE = /smolvlm|lfm2-vl|qwen3\.5|gemma-4|janus/i
export const JANUS_RE = /janus/i
const JANUS_TASKS = new Set(['text-to-image', 'image-text-to-text', 'image-to-text'])

/** A vision-language model asked to answer about an image or to caption it. */
export function isVlm(task: string, model: string): boolean {
  return task === 'image-text-to-text' || (task === 'image-to-text' && VLM_MODEL_RE.test(model))
}

/** Janus-Pro, for any of the tasks it serves: one model class and one load for all of them. */
export function isJanus(task: string, model: string): boolean {
  return JANUS_TASKS.has(task) && JANUS_RE.test(model)
}

/** The cache entry a task's model lives in. Tasks that share a model share its key. */
export function cacheKey(task: string, model: string): string {
  if (isJanus(task, model)) return `janus:${model}`
  return isVlm(task, model) ? `vlm:${model}` : `${task}:${model}`
}

/** Where a model ended up running. */
export interface Used {
  device: string
  dtype: unknown
}

/** One rung of a model's ladder that failed, as `@hackbuild/models`'s `walkLadder` reports it. */
export interface RungFailure {
  device: string
  dtype: unknown
  kind: string
  error: string
}

export interface Loaded {
  used: Used | null
  failures: RungFailure[]
}

export class ModelCache<E, P = unknown> {
  private entries = new Map<string, E>()
  private users = new Map<string, Set<string>>()
  private usedBy = new Map<string, Used | null>()
  private loading = new Map<string, { promise: Promise<Loaded>; listeners: Set<(p: P) => void> }>()
  private running = new Map<string, Promise<void>>()

  get(task: string, model: string): E | undefined {
    return this.entries.get(cacheKey(task, model))
  }

  has(task: string, model: string): boolean {
    return this.entries.has(cacheKey(task, model))
  }

  /**
   * Load a task's model once. A task asking for a model that another task already loaded, or is
   * loading, shares that entry and hears the rest of its progress. A failed load leaves no entry,
   * and everyone waiting on it gets the error.
   */
  async acquire(
    task: string,
    model: string,
    load: (progress: (p: P) => void) => Promise<Loaded & { entry: E }>,
    onProgress?: (p: P) => void,
  ): Promise<Loaded> {
    const key = cacheKey(task, model)
    if (this.entries.has(key)) {
      this.users.get(key)?.add(task)
      return { used: this.usedBy.get(key) ?? null, failures: [] }
    }
    let run = this.loading.get(key)
    if (!run) {
      const listeners = new Set<(p: P) => void>()
      const promise = load((p) => {
        for (const l of listeners) l(p)
      })
        .then(({ entry, used, failures }) => {
          this.entries.set(key, entry)
          this.usedBy.set(key, used)
          this.users.set(key, new Set())
          return { used, failures }
        })
        .finally(() => this.loading.delete(key))
      run = { promise, listeners }
      this.loading.set(key, run)
    }
    if (onProgress) run.listeners.add(onProgress)
    try {
      const loaded = await run.promise
      this.users.get(key)?.add(task)
      return loaded
    } finally {
      if (onProgress) run.listeners.delete(onProgress)
    }
  }

  /**
   * A task is done with its model. Returns the entry to dispose once no task uses it, and nothing
   * while another task still does.
   */
  release(task: string, model: string): E | undefined {
    const key = cacheKey(task, model)
    const users = this.users.get(key)
    users?.delete(task)
    if (!this.entries.has(key) || (users && users.size > 0)) return undefined
    const entry = this.entries.get(key)
    this.entries.delete(key)
    this.users.delete(key)
    this.usedBy.delete(key)
    return entry
  }

  /**
   * Run `fn` on a task's model once nothing else is using it; runs on other models aren't held up.
   * Two runs at once on one model's sessions interfere: Janus-Pro answering for VLA while it drew for
   * Text to Image answered "TheTheThe…", and the picture crawled.
   */
  async exclusive<T>(task: string, model: string, fn: () => Promise<T>): Promise<T> {
    const key = cacheKey(task, model)
    const before = this.running.get(key) ?? Promise.resolve()
    const mine = before.then(fn)
    const settled = mine.then(
      () => undefined,
      () => undefined,
    )
    this.running.set(key, settled)
    try {
      return await mine
    } finally {
      if (this.running.get(key) === settled) this.running.delete(key)
    }
  }

  /** Forget every entry, returning them to dispose. */
  clear(): E[] {
    const all = [...this.entries.values()]
    this.entries.clear()
    this.users.clear()
    this.usedBy.clear()
    return all
  }
}

/** A message that says a model ran out of memory, in the words ONNX Runtime and browsers use. */
export function isOutOfMemory(message: string): boolean {
  return /bad_alloc|out of memory|out-of-memory|Array buffer allocation failed|could not allocate/i.test(message)
}

/**
 * A failed load's message. `walkLadder`'s own gives each rung's kind ("unknown") but not its error,
 * which is where the reason is, such as ONNX Runtime's `std::bad_alloc`.
 */
export function loadFailureMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const failures = (error as { failures?: Array<{ rung?: { device?: string }; kind?: string; error?: string }> } | null)?.failures
  if (!Array.isArray(failures) || failures.length === 0) return message
  const reasons = failures
    .filter((f) => f.error)
    .map((f) => `${f.rung?.device ?? '?'}: ${String(f.error).slice(0, 200)}`)
  if (reasons.length === 0) return message
  const oom = failures.some((f) => f.kind === 'out-of-memory' || isOutOfMemory(String(f.error ?? '')))
  return `${message}. ${reasons.join('; ')}${oom ? '. Out of memory.' : ''}`
}
