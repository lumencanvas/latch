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

export const FFMPEG_CORE_VERSION = '0.12.10'
const CORE_BASE = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist/esm`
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
let queue: Promise<unknown> = Promise.resolve()
const users = new Set<string>()
/** The progress callback of the job that is running. */
let onProgress: ((p: number) => void) | null = null
let log: string[] = []

export function engineStatus(): Readonly<EngineStatus> {
  return status
}

/** Fetch `url` through Cache Storage, reporting bytes as they arrive; returns a blob: URL. */
async function cachedBlobUrl(url: string, type: string, progress?: (f: number) => void): Promise<string> {
  const cache = typeof caches !== 'undefined' ? await caches.open(CACHE_NAME).catch(() => null) : null
  const res = (await cache?.match(url)) ?? null
  if (!res) {
    const net = await fetch(url)
    if (!net.ok || !net.body) throw new Error(`couldn't download FFmpeg (${net.status})`)
    const total = Number(net.headers.get('content-length')) || 0
    const reader = net.body.getReader()
    const chunks: Uint8Array[] = []
    let got = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      got += value.length
      if (total) progress?.(got / total)
    }
    const blob = new Blob(chunks as BlobPart[], { type })
    await cache?.put(url, new Response(blob, { headers: { 'content-type': type } })).catch(() => {})
    return URL.createObjectURL(blob)
  }
  progress?.(1)
  return URL.createObjectURL(new Blob([await res.arrayBuffer()], { type }))
}

/** The engine, loading it on first use. */
export function loadEngine(): Promise<FFmpegLike> {
  if (engine) return engine
  status.state = 'downloading'
  status.progress = 0
  status.error = null
  engine = (async () => {
    const { FFmpeg } = await import('@ffmpeg/ffmpeg')
    const ff = new FFmpeg()
    ff.on('log', ({ message }) => {
      log.push(message)
      if (log.length > 400) log = log.slice(-200)
    })
    ff.on('progress', ({ progress }) => onProgress?.(Math.max(0, Math.min(1, progress))))
    const coreURL = await cachedBlobUrl(`${CORE_BASE}/ffmpeg-core.js`, 'text/javascript')
    const wasmURL = await cachedBlobUrl(`${CORE_BASE}/ffmpeg-core.wasm`, 'application/wasm', (f) => { status.progress = f })
    await ff.load({ coreURL, wasmURL })
    instance = ff
    status.state = 'ready'
    status.progress = 1
    return ff
  })()
  engine.catch((e) => {
    status.state = 'error'
    status.error = String((e as Error)?.message ?? e)
    engine = null
  })
  return engine
}

/** A job's input: a Blob/File, bytes, or a URL (blob:, data: or http). */
export type MediaSource = Blob | ArrayBuffer | ArrayBufferView | string

export async function toBytes(src: MediaSource): Promise<Uint8Array> {
  let bytes: Uint8Array
  if (typeof src === 'string') {
    const res = await fetch(src)
    if (!res.ok) throw new Error(`couldn't read the source (${res.status})`)
    bytes = new Uint8Array(await res.arrayBuffer())
  } else if (src instanceof Blob) bytes = new Uint8Array(await src.arrayBuffer())
  else if (src instanceof ArrayBuffer) bytes = new Uint8Array(src)
  else bytes = new Uint8Array(src.buffer, src.byteOffset, src.byteLength)
  if (bytes.byteLength > MAX_INPUT_BYTES) throw new Error(`files over ${MAX_INPUT_BYTES / 1024 / 1024} MB are too big for FFmpeg here`)
  return bytes
}

export interface JobResult {
  /** The output file, or null for jobs that only read (probe). */
  data: Uint8Array | null
  /** FFmpeg's log lines for this job. */
  log: string[]
  exitCode: number
}

/**
 * Run one FFmpeg job (queued behind any running one): write `inputs`, run `args`, read `output`
 * (when given), delete everything.
 */
export function runJob(inputs: Array<{ name: string; data: Uint8Array }>, args: string[], output: string | null, progress?: (p: number) => void): Promise<JobResult> {
  const job = queue.then(async () => {
    const ff = await loadEngine()
    log = []
    onProgress = progress ?? null
    const written: string[] = []
    try {
      for (const f of inputs) {
        await ff.writeFile(f.name, f.data)
        written.push(f.name)
      }
      const exitCode = await ff.exec(args)
      let data: Uint8Array | null = null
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
      for (const name of written) await ff.deleteFile(name).catch(() => {})
    }
  })
  queue = job.catch(() => {})
  return job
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

/** Register a node as using FFmpeg (the engine stops when the last one is deleted). */
export function useEngine(nodeId: string): void {
  users.add(nodeId)
}

defineLifecycle({
  label: 'ffmpeg',
  gc: (valid) => {
    for (const id of [...users]) if (!valid.has(id)) users.delete(id)
    if (users.size === 0 && instance) {
      instance.terminate()
      instance = null
      engine = null
      status.state = 'idle'
    }
  },
})
