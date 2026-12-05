/**
 * Code a node loads on first use (a library only some flows need). A failed load is remembered
 * and tried again after a pause, not every frame: a tab left open across a deploy asks for a file
 * the new build no longer has, and a frame-by-frame retry sent sixty requests a second for it.
 * The node shows `error()` on its badge meanwhile, so an empty output says why.
 */
export interface LazyModule<T> {
  /** The module once loaded; null until then (and starts the load, or retries one that failed). */
  get(): T | null
  /** Why the last load failed, until a retry succeeds; null otherwise. */
  error(): string | null
  /** Load it (once; a failure is tried again after the pause). */
  load(): Promise<T>
}

export const LAZY_RETRY_MS = 10_000

export function lazyModule<T>(
  what: string,
  importer: () => Promise<T>,
  opts: { retryMs?: number; now?: () => number } = {},
): LazyModule<T> {
  const retryMs = opts.retryMs ?? LAZY_RETRY_MS
  const now = opts.now ?? (() => performance.now())
  let value: T | null = null
  let pending: Promise<T> | null = null
  let failedAt = -Infinity
  let failure: string | null = null

  const load = (): Promise<T> => {
    if (value) return Promise.resolve(value)
    if (pending) return pending
    const p = importer().then(
      (m) => {
        value = m
        failure = null
        return m
      },
      (e: unknown) => {
        failedAt = now()
        failure = `Couldn't load ${what}. If LATCH was just updated, reload the page.`
        console.warn(`[LATCH] loading ${what}:`, e instanceof Error ? e.message : e)
        if (pending === p) pending = null
        throw e
      },
    )
    pending = p
    return p
  }

  return {
    get() {
      if (value) return value
      if (!pending && (failure === null || now() - failedAt >= retryMs)) load().catch(() => {})
      return null
    },
    error: () => (value ? null : failure),
    load: () => {
      if (!value && !pending && failure !== null && now() - failedAt < retryMs) return Promise.reject(new Error(failure))
      return load()
    },
  }
}
