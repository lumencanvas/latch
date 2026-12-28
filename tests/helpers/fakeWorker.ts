/**
 * The workers that read files, run in the test's own thread, for the vector recorders: Spark's
 * (Gaussian Splat's decoder, inlined into its bundle as a script) and three's Draco one (its
 * decoder's script and its own, in a blob). Their messages pass as microtasks, so a load settles
 * between two frames as the native port's does. What isn't a microtask (reading the script's
 * blob, the worker's WebAssembly instantiation) is tracked, and `settle()` (fakeNet.ts) waits on
 * it through `workersIdle()`. Any other worker stays the setup's no-op (tests/setup.ts).
 */

type Listener = (e: { data: unknown }) => void

/** What a worker is waiting on that isn't a microtask. */
const pending = new Set<Promise<unknown>>()

function track<T>(p: Promise<T>): Promise<T> {
  pending.add(p)
  const done = () => pending.delete(p)
  p.then(done, done)
  return p
}

/** Resolves once no worker is reading its script or instantiating its WebAssembly. */
export async function workersIdle(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending])
}

/** Spark's script: its blob starts by revoking its own URL, then the spark-rs bindings. */
const isSpark = (script: string) => script.includes('//#region rust/spark-rs/pkg/spark_rs.js')

/** three's Draco worker: `DRACOLoader._initDecoder` puts it together. */
const isDraco = (script: string) => script.startsWith('/* draco decoder */')

/** A message as a worker's crosses: a structured clone where one can be made. */
function cross(data: unknown, options?: { transfer?: Transferable[] }): unknown {
  try {
    return structuredClone(data, options?.transfer?.length ? { transfer: options.transfer } : undefined)
  } catch {
    return data // a compiled WebAssembly module, which Node won't clone: shared, as a browser does
  }
}

const blobs = new Map<string, Blob>()
let installed = false

/** Run Spark's worker in this thread from now on (once; idempotent). */
export function installInThreadWorkers(): void {
  if (installed) return
  installed = true
  const createObjectURL = URL.createObjectURL.bind(URL)
  URL.createObjectURL = (obj: Blob | MediaSource) => {
    const url = createObjectURL(obj)
    if (obj instanceof Blob) blobs.set(url, obj)
    return url
  }
  const NoOp = globalThis.Worker as unknown as new (url: string | URL, options?: unknown) => object

  class InThreadWorker {
    onmessage: Listener | null = null
    onerror: ((e: unknown) => void) | null = null
    private outer: Listener[] = []
    private inner: Listener[] = []
    private queued: unknown[] | null = []
    private ended = false
    private noop: { postMessage(m: unknown): void } | null = null

    constructor(url: string | URL, options?: unknown) {
      const href = String(url)
      const blob = blobs.get(href)
      if (href.startsWith('data:')) this.start(decodeURIComponent(href.slice(href.indexOf(',') + 1)), href)
      else if (blob) void track(blob.text()).then((text) => this.start(text, href))
      else this.noop = new NoOp(url, options) as { postMessage(m: unknown): void }
    }

    private start(script: string, href: string): void {
      if (!isSpark(script) && !isDraco(script)) {
        this.queued = null // neither's: a no-op, as the setup's worker is
        return
      }
      const self = {
        ...(isDraco(script) ? { Float32Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array } : {}),
        URL: { revokeObjectURL: (u: string) => blobs.delete(u) },
        location: { href },
        postMessage: (data: unknown, options?: { transfer?: Transferable[] }) => {
          const msg = cross(data, options)
          queueMicrotask(() => {
            if (this.ended) return
            this.onmessage?.({ data: msg })
            for (const f of this.outer) f({ data: msg })
          })
        },
        addEventListener: (type: string, f: Listener) => {
          if (type === 'message') this.inner.push(f)
        },
        removeEventListener: (type: string, f: Listener) => {
          if (type === 'message') this.inner = this.inner.filter((g) => g !== f)
        },
      }
      // Its instantiation is real work off the microtask queue: tracked.
      const wasm = {
        ...Object.fromEntries(Object.getOwnPropertyNames(WebAssembly).map((k) => [k, (WebAssembly as unknown as Record<string, unknown>)[k]])),
        instantiate: (...a: Parameters<typeof WebAssembly.instantiate>) => track(WebAssembly.instantiate(...a)),
        instantiateStreaming: (...a: Parameters<typeof WebAssembly.instantiateStreaming>) => track(WebAssembly.instantiateStreaming(...a)),
      }
      // Draco's listens by assigning the global `onmessage`: here a name of its own. And its decoder
      // takes a `process` to mean Node.
      const run = isDraco(script) ? `let onmessage, process\n${script}\nself.addEventListener('message', (e) => onmessage(e))` : script
      new Function('self', 'WebAssembly', run)(self, wasm)
      const queued = this.queued ?? []
      this.queued = null
      for (const m of queued) this.deliver(m)
    }

    private deliver(data: unknown): void {
      queueMicrotask(() => {
        if (this.ended) return
        for (const f of [...this.inner]) f({ data })
      })
    }

    postMessage(data: unknown, options?: { transfer?: Transferable[] }): void {
      if (this.noop) return this.noop.postMessage(data)
      const msg = cross(data, options)
      if (this.queued) this.queued.push(msg)
      else if (!this.ended) this.deliver(msg)
    }

    addEventListener(type: string, f: Listener): void {
      if (type === 'message') this.outer.push(f)
    }

    removeEventListener(type: string, f: Listener): void {
      if (type === 'message') this.outer = this.outer.filter((g) => g !== f)
    }

    terminate(): void {
      this.ended = true
    }
  }
  ;(globalThis as unknown as { Worker: unknown }).Worker = InThreadWorker
}

/**
 * Gaussian Splat's `prepare`: Spark loaded, its worker running here, and its WebAssembly
 * compiled and its workers started (loads of the Galaxy sample, let go of), so no recorded load
 * waits on either.
 */
export async function prepareSpark(): Promise<void> {
  installInThreadWorkers()
  const { spark, loadSplat } = await import('@/services/visual/splats')
  const { readFileSync } = await import('node:fs')
  const lib = await spark.load()
  const galaxy = readFileSync('public/samples/galaxy.spz')
  // As many at once as it has workers for: the page's core asks for a flow's files together, and a
  // worker first started inside a flow, where blob URLs are the story's, never answers.
  const meshes = await Promise.all(Array.from({ length: 4 }, () => loadSplat(lib, { bytes: new Uint8Array(galaxy), fileName: 'galaxy.spz' })))
  for (const mesh of meshes) mesh.dispose()
  await workersIdle()
}

/** Draco's `prepare`: three's loader and Google's decoder read from disk, and its workers started. */
export async function prepareDraco(): Promise<void> {
  installInThreadWorkers()
  const [{ gltfLoader }, { dracoGltf }, { readFileSync }] = await Promise.all([
    import('@/services/visual/gltf'), import('./dracoGltf'), import('node:fs'),
  ])
  const fetched = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.startsWith('data:')) return fetched(url)
    return new Response(new Uint8Array(readFileSync(`.${new URL(url, 'http://page.test').pathname}`)))
  }
  try {
    // As many at once as it has workers for.
    await Promise.all(Array.from({ length: 4 }, () => gltfLoader().parseAsync(dracoGltf(), '')))
  } finally {
    globalThis.fetch = fetched
  }
  await workersIdle()
}
