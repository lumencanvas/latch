/**
 * FFmpeg in the browser and the desktop app (node parity plan, 4.8) through ffmpeg.wasm, in a
 * worker. The core (~31 MB, the standard GPL build with x264, a maintainer decision) is not
 * bundled: it is fetched from jsdelivr the first time an FFmpeg node runs, kept in Cache Storage
 * so later loads are offline, and its licence notice is in THIRD_PARTY_LICENSES.
 *
 * One FFmpeg runs one job at a time (it has one in-memory file system). Each job writes its input
 * files, runs, reads the output and deletes every file, so memory doesn't build up. The engine is
 * stopped when the last FFmpeg node is deleted.
 */
import { defineLifecycle } from '@/engine/nodeState'
import { fetchPinned, matchesPin, sha256Base64 } from '@/services/security/pinnedFetch'

export const FFMPEG_CORE_VERSION = '0.12.10'
const CORE_BASE = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist/esm`
/**
 * The exact core files, by SHA-256 (base64) and size: taken from the npm tarball of @ffmpeg/core
 * 0.12.10 and matching jsdelivr's published hashes. The core runs in a worker on LATCH's origin, so
 * anything else (a changed CDN file, a poisoned cache, a cut-off download, a captive portal's page)
 * is never run or kept. Bumping FFMPEG_CORE_VERSION means new pins.
 */
const CORE_FILES = {
  'ffmpeg-core.js': { type: 'text/javascript', sha256: 'Z6SPEWRfhUOfP95PIRkELBazdLkQIGt6eiTzQuKNyuM=', size: 111804 },
  'ffmpeg-core.wasm': { type: 'application/wasm', sha256: 'n1eUelvVMNjwDFs/LLKjSS+qfl2CMxU0LWqGVtCmt7c=', size: 32232419 },
} as const
export type CoreFile = keyof typeof CORE_FILES
const CACHE_NAME = `latch-ffmpeg-core-${FFMPEG_CORE_VERSION}`
/** The largest input FFmpeg takes (it holds the whole file in memory, twice during a job). */
export const MAX_INPUT_BYTES = 512 * 1024 * 1024

type FFmpegLike = InstanceType<typeof import('@ffmpeg/ffmpeg').FFmpeg>

export interface EngineStatus {
  state: 'idle' | 'downloading' | 'ready' | 'error'
  /** Download progress of the core, 0–1. */
  progress: number
  error: string | null
}

const status: EngineStatus = { state: 'idle', progress: 0, error: null }
let engine: Promise<FFmpegLike> | null = null
let instance: FFmpegLike | null = null
/** Bumped by every reset: a load still running then is stale and stops its own FFmpeg. */
let generation = 0
let queue: Promise<unknown> = Promise.resolve()
const users = new Set<string>()
/** The progress callback of the job that is running. */
let onProgress: ((p: number) => void) | null = null
let log: string[] = []

export function engineStatus(): Readonly<EngineStatus> {
  return status
}

const openCache = () => (typeof caches !== 'undefined' ? caches.open(CACHE_NAME).catch(() => null) : Promise.resolve(null))

export { sha256Base64 }

/** Is this exactly the pinned core file? */
export function isPinnedCore(bytes: Uint8Array<ArrayBuffer>, file: CoreFile): Promise<boolean> {
  return matchesPin(bytes, CORE_FILES[file])
}

/** Fetch a core file through Cache Storage, checked against its pin, reporting progress; returns a blob: URL. */
async function cachedBlobUrl(file: CoreFile, progress?: (f: number) => void): Promise<string> {
  const { type, sha256, size } = CORE_FILES[file]
  const bytes = await fetchPinned({ url: `${CORE_BASE}/${file}`, type, sha256, size }, { cache: CACHE_NAME, progress, what: 'FFmpeg' })
  return URL.createObjectURL(new Blob([bytes], { type }))
}

/** Gets a core file as a blob: URL (replaced in tests). */
let fetchCore: (file: CoreFile, progress?: (f: number) => void) => Promise<string> = cachedBlobUrl

/** Tests: replace how core files are fetched (null restores the real fetch). */
export function __setCoreFetchForTest(fake: typeof fetchCore | null): void {
  fetchCore = fake ?? cachedBlobUrl
}

/** Stop the engine (cancelling whatever it runs); the next job starts a fresh one. */
function resetEngine(): void {
  generation++
  instance?.terminate()
  instance = null
  engine = null
  if (status.state !== 'error') status.state = 'idle'
}

/**
 * A new FFmpeg, started: its core fetched, with `downloaded` told how far (0–1). `wanted` false on
 * the way drops it ('cancelled').
 */
export async function startFfmpeg({ wanted, downloaded, log, progress }: {
  wanted: () => boolean
  downloaded: (fraction: number) => void
  log: (line: string) => void
  progress: (fraction: number) => void
}): Promise<FFmpegLike> {
  const { FFmpeg } = await import('@ffmpeg/ffmpeg')
  const coreURL = await fetchCore('ffmpeg-core.js')
  let wasmURL = ''
  try {
    wasmURL = await fetchCore('ffmpeg-core.wasm', (f) => { if (wanted()) downloaded(f) })
    if (!wanted()) throw new Error('cancelled')
    const ff = new FFmpeg()
    ff.on('log', ({ message }) => log(message))
    ff.on('progress', ({ progress: p }) => progress(Math.max(0, Math.min(1, p))))
    try {
      await ff.load({ coreURL, wasmURL })
    } catch (e) {
      ff.terminate()
      if (!wanted()) throw new Error('cancelled', { cause: e })
      // A copy that won't start is dropped from the cache, so the next try downloads afresh.
      const cache = await openCache()
      await cache?.delete(`${CORE_BASE}/ffmpeg-core.js`)
      await cache?.delete(`${CORE_BASE}/ffmpeg-core.wasm`)
      throw e
    }
    // Dropped while it loaded: this FFmpeg (its worker and ~32 MB of WebAssembly) belongs to nobody.
    if (!wanted()) {
      ff.terminate()
      throw new Error('cancelled')
    }
    return ff
  } finally {
    URL.revokeObjectURL(coreURL) // the worker has them now, or they aren't needed
    if (wasmURL) URL.revokeObjectURL(wasmURL)
  }
}

/** The engine, loading it on first use. A reset while it loads (Stop, the last node deleted) drops the load. */
export function loadEngine(): Promise<FFmpegLike> {
  if (engine) return engine
  const gen = generation
  const stale = () => gen !== generation
  status.state = 'downloading'
  status.progress = 0
  status.error = null
  const loading: Promise<FFmpegLike> = (async () => {
    const ff = await startFfmpeg({
      wanted: () => !stale(),
      downloaded: (f) => { status.progress = f },
      log: (line) => {
        log.push(line)
        if (log.length > 400) log = log.slice(-200)
      },
      progress: (p) => onProgress?.(p),
    })
    instance = ff
    status.state = 'ready'
    status.progress = 1
    if (users.size === 0) resetEngine() // every FFmpeg node went while it loaded
    return ff
  })()
  engine = loading
  loading.catch((e) => {
    if (engine === loading) engine = null // never drop a newer load
    if (stale()) return // dropped by a reset, not a failure
    status.state = 'error'
    status.error = String((e as Error)?.message ?? e)
  })
  return loading
}

/** A job's input: a Blob/File, bytes, or a URL (blob:, data: or http). */
export type MediaSource = Blob | ArrayBuffer | ArrayBufferView | string

export async function toBytes(src: MediaSource): Promise<Uint8Array> {
  // Always a fresh copy: FFmpeg transfers its input to the worker, which would empty an array the
  // node upstream (Open File's Bytes) still holds.
  let bytes: Uint8Array
  if (typeof src === 'string') {
    const res = await fetch(src)
    if (!res.ok) throw new Error(`couldn't read the source (${res.status})`)
    bytes = new Uint8Array(await res.arrayBuffer())
  } else if (src instanceof Blob) bytes = new Uint8Array(await src.arrayBuffer())
  else if (src instanceof ArrayBuffer) bytes = new Uint8Array(src.slice(0))
  else bytes = new Uint8Array(src.buffer, src.byteOffset, src.byteLength).slice()
  if (bytes.byteLength > MAX_INPUT_BYTES) throw new Error(`files over ${MAX_INPUT_BYTES / 1024 / 1024} MB are too big for FFmpeg here`)
  return bytes
}

export interface JobResult {
  /** The output file, or null for jobs that only read (probe) or write several files. */
  data: Uint8Array | null
  /** Every output file matching a pattern, in name order (jobs that write several, e.g. frames). */
  files?: Array<{ name: string; data: Uint8Array }>
  /** FFmpeg's log lines for this job. */
  log: string[]
  exitCode: number
}

export interface Job {
  result: Promise<JobResult>
  /** Drop the job: skipped if still queued; if running, the engine is stopped (and restarts for the next job). */
  cancel(): void
}

/**
 * Run one FFmpeg job (queued behind any running one): read the inputs (only when its turn comes,
 * so queued jobs don't hold copies of their files), write them, run `args`, read `output` (when
 * given: one file's name, or a pattern for every file the job wrote that matches it), delete
 * everything.
 */
export function runJob(
  inputs: () => Promise<Array<{ name: string; data: Uint8Array }>>,
  /** FFmpeg's arguments, or a function of the input files when they decide (a sequence's format). */
  args: string[] | ((files: Array<{ name: string; data: Uint8Array }>) => string[]),
  output: string | RegExp | null, progress?: (p: number) => void): Job {
  let cancelled = false
  let running = false
  const result = queue.then(async () => {
    if (cancelled) throw new Error('cancelled')
    running = true
    const files = await inputs()
    if (cancelled) throw new Error('cancelled')
    const ff = await loadEngine()
    if (cancelled) throw new Error('cancelled') // cancelled while FFmpeg loaded
    log = []
    onProgress = progress ?? null
    const written: string[] = []
    try {
      for (const f of files) {
        await ff.writeFile(f.name, f.data)
        written.push(f.name)
      }
      let exitCode: number
      try {
        exitCode = await ff.exec(typeof args === 'function' ? args(files) : args)
      } catch (e) {
        resetEngine() // it crashed (out of memory, an abort): start clean next time
        throw cancelled ? new Error('cancelled') : e
      }
      let data: Uint8Array | null = null
      if (output instanceof RegExp) {
        const names = (await ff.listDir('/'))
          .filter((n) => !n.isDir && output.test(n.name))
          .map((n) => n.name)
          .sort()
        written.push(...names)
        const files: Array<{ name: string; data: Uint8Array }> = []
        for (const name of names) files.push({ name, data: (await ff.readFile(name)) as Uint8Array })
        if (files.length === 0) throw new Error(lastError(log) || `FFmpeg made no output (exit ${exitCode})`)
        return { data, files, log: log.slice(), exitCode }
      }
      if (output) {
        try {
          data = (await ff.readFile(output)) as Uint8Array
          written.push(output)
        } catch {
          throw new Error(lastError(log) || `FFmpeg made no output (exit ${exitCode})`)
        }
      }
      return { data, log: log.slice(), exitCode }
    } finally {
      onProgress = null
      if (instance === ff) for (const name of written) await ff.deleteFile(name).catch(() => {})
    }
  })
  queue = result.catch(() => {})
  return {
    result,
    cancel() {
      if (cancelled) return
      cancelled = true
      if (running) resetEngine()
    },
  }
}

/** The most useful line of an FFmpeg log for an error message. */
export function lastError(lines: string[]): string {
  const bad = [...lines].reverse().find((l) => /error|invalid|not found|unknown|failed|could not/i.test(l))
  return (bad ?? '').trim().replace(/^\[[^\]]+\]\s*/, '')
}

/** Duration (s), size and codecs, from FFmpeg's description of an input. Pure, for tests. */
export function parseProbe(lines: string[]): { duration: number; width: number; height: number; video: string; audio: string; fps: number } {
  const text = lines.join('\n')
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text)
  const v = /Stream #\S+.*?Video:\s*([a-z0-9_]+)[^\n]*?(\d{2,5})x(\d{2,5})/i.exec(text)
  const f = /Stream #\S+.*?Video:[^\n]*?([\d.]+)\s*fps/i.exec(text)
  const a = /Stream #\S+.*?Audio:\s*([a-z0-9_]+)/i.exec(text)
  return {
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    width: v ? Number(v[2]) : 0,
    height: v ? Number(v[3]) : 0,
    video: v?.[1] ?? '',
    audio: a?.[1] ?? '',
    fps: f ? Number(f[1]) : 0,
  }
}

/** Tests: a fresh page's engine (none loaded or loading, no jobs, no users, idle). */
export function __resetEngineForTest(): void {
  resetEngine()
  users.clear()
  queue = Promise.resolve()
  log = []
  onProgress = null
  status.state = 'idle'
  status.progress = 0
  status.error = null
}

/** Register a node as using FFmpeg (the engine stops when the last one is deleted). */
export function useEngine(nodeId: string): void {
  users.add(nodeId)
}

defineLifecycle({
  label: 'ffmpeg',
  gc: (valid) => {
    for (const id of [...users]) if (!valid.has(id)) users.delete(id)
    if (users.size === 0 && instance) resetEngine()
  },
})
