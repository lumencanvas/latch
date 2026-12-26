/**
 * The pattern every FFmpeg node shares (node parity plan, 4.8): a Source (file, recording, URL),
 * run on a Run trigger or by itself when the source changes, with progress, a result Blob and a
 * URL for players. A job in flight when the source changes again is superseded (its result is
 * dropped); the result's URL is freed when replaced, on Stop and on delete.
 */
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineLifecycle, defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { Zip, ZipPassThrough } from 'fflate'
import { runJob, toBytes, type Job, type MediaSource } from '@/services/media/ffmpeg'
import { resourceAlive, resourceKey } from '@/services/flowOfNode'

export interface FfmpegState {
  source: unknown
  job: number
  current: Job | null
  busy: boolean
  progress: number
  result: { blob: Blob; url: string } | null
  /** Jobs that write several files (frames): each one, with a URL for image nodes. */
  frames: FrameSet | null
  /** The frames belong to the kept last run (below), which frees their URLs: not this state. */
  framesKept: boolean
  info: Record<string, unknown> | null
  done: boolean
  error: string | null
}

export const ffmpegState = defineNodeState<FfmpegState>({
  label: 'ffmpeg-node',
  dispose: (s) => {
    if (s.result) URL.revokeObjectURL(s.result.url)
    s.result = null
    dropFrames(s)
    s.job++
    s.current?.cancel() // Stop or delete stops the work, not just ignores its result
    s.current = null
  },
})

/**
 * The last result per node, kept across Stop (by flow + node, see flowOfNode.ts): Play again with
 * the same source and settings reuses it instead of running a long job (and re-saving) again.
 */
const lastRuns = new Map<string, { source: unknown; argsKey: string; blob: Blob | null; frames: FrameSet | null; info: Record<string, unknown> | null }>()

/**
 * Frames and their URLs. A kept run's frames keep their URLs across Stop, so Play hands on the same
 * list and whatever it feeds (Frames to Video) sees the same source and doesn't run again.
 */
export interface FrameSet { blobs: Blob[]; urls: string[] }

const revokeFrames = (f: FrameSet | null | undefined) => { for (const u of f?.urls ?? []) URL.revokeObjectURL(u) }

function dropFrames(s: FfmpegState): void {
  if (!s.framesKept) revokeFrames(s.frames)
  s.frames = null
  s.framesKept = false
}

function setFrames(s: FfmpegState, frames: FrameSet, kept: boolean): void {
  dropFrames(s)
  s.frames = frames
  s.framesKept = kept
}

function forgetRun(key: string): void {
  revokeFrames(lastRuns.get(key)?.frames)
  lastRuns.delete(key)
}
/** Tests: no results kept from an earlier page. */
export function __resetFfmpegRunsForTest(): void {
  for (const k of [...lastRuns.keys()]) forgetRun(k)
}
defineLifecycle({ label: 'ffmpeg-results', gc: () => { for (const k of [...lastRuns.keys()]) if (!resourceAlive(k)) forgetRun(k) } })

/**
 * A zip that stores the files as they are (they're PNG or JPEG already), made of the frames' own
 * Blobs: the zip adds only its headers to memory, not a second copy of every frame.
 */
export function storedZip(files: ReadonlyArray<{ name: string; data: Uint8Array; blob: Blob }>): Blob {
  const parts: BlobPart[] = []
  let current: { data: Uint8Array; blob: Blob } | null = null
  const zip = new Zip((err, chunk) => {
    if (err) throw err
    // fflate hands a stored file's bytes through untouched: use the Blob already holding them.
    parts.push(current && chunk === current.data ? current.blob : new Blob([chunk as Uint8Array<ArrayBuffer>]))
  })
  for (const f of files) {
    const entry = new ZipPassThrough(f.name)
    zip.add(entry)
    current = f
    entry.push(f.data, true)
    current = null
  }
  zip.end()
  return new Blob(parts, { type: 'application/zip' })
}

const MIME: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', gif: 'image/gif', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', png: 'image/png', jpg: 'image/jpeg' }

export function mimeFor(ext: string): string {
  return MIME[ext] ?? 'application/octet-stream'
}

/** A file extension for a source, from its type, file name or URL: only formats FFmpeg can write, else 'bin'. */
export function extOf(src: unknown): string {
  const known = (e: string | undefined) => (e && e in MIME ? e : undefined)
  const type = typeof Blob !== 'undefined' && src instanceof Blob ? src.type : ''
  const fromType = Object.entries(MIME).find(([, m]) => m === type.split(';')[0])?.[0]
  if (fromType) return fromType
  if (typeof File !== 'undefined' && src instanceof File) {
    const e = known(/\.([a-z0-9]{2,4})$/i.exec(src.name)?.[1]?.toLowerCase())
    if (e) return e
  }
  if (typeof src === 'string') {
    const e = known(/\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(src)?.[1]?.toLowerCase())
    if (e) return e
  }
  return 'bin'
}

/** The same source: the same file or URL, or a list (rebuilt each frame upstream) of the same items. */
export function sameSource(a: unknown, b: unknown): boolean {
  if (a === b) return true
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i])
}

export function isSource(v: unknown): v is MediaSource {
  return (typeof v === 'string' && v.length > 0) || (typeof Blob !== 'undefined' && v instanceof Blob) || v instanceof ArrayBuffer || ArrayBuffer.isView(v)
}

/** What a node asks FFmpeg to do with a source. */
export interface JobPlan {
  /** FFmpeg's arguments, or a function of the files given to it (see `files`). */
  args: string[] | ((files: Array<{ name: string; data: Uint8Array }>) => string[])
  /** The input file's name in FFmpeg's file system. */
  input: string
  /**
   * The output file (with `ext`); a pattern for jobs that write several (each is a frame, and the
   * result is a zip of them); or null for jobs that only read (probe).
   */
  output: string | RegExp | null
  ext?: string
  /** The files to give FFmpeg, when the source isn't one file to write as `input` (a sequence). */
  files?: (src: unknown) => Promise<Array<{ name: string; data: Uint8Array }>>
  /** Turn the job's log into info outputs (probe). Throw to fail the job. */
  info?: (log: string[]) => Record<string, unknown>
}

/**
 * Run the node's job when Run fires, or when the source changes with Auto on. A new run cancels the
 * one in progress. `argsKey` names the settings, so an unchanged source and settings reuse the last
 * result (across Stop) instead of running again; Run always runs.
 */
export function runFfmpegNode(
  ctx: ExecutionContext,
  argsKey: string,
  plan: (src: MediaSource) => JobPlan,
  /** What this node can run on (a file or URL; sequences take lists too). */
  usable: (v: unknown) => boolean = isSource,
  /** Said when Run fires with nothing usable wired. */
  needs = 'connect a file, a recording or a URL to Source',
): FfmpegState {
  const s = ffmpegState.getOrCreate(ctx.nodeId, () => ({ source: undefined, job: 0, current: null, busy: false, progress: 0, result: null, frames: null, framesKept: false, info: null, done: false, error: null }))
  const src = ctx.inputs.get('source')
  const changed = !sameSource(src, s.source)
  if (changed) s.source = src
  const key = resourceKey(ctx.nodeId)
  const manual = ctx.trig('run')
  // Auto runs only for something it can use: an empty URL (Open File before a file is chosen) just waits.
  const go = manual || (changed && ctx.bool('auto', true) && usable(src))
  if (!go) return s
  if (!usable(src)) {
    s.error = needs
    return s
  }
  const last = key ? lastRuns.get(key) : undefined
  if (!manual && last && sameSource(last.source, src) && last.argsKey === argsKey) {
    // Same source and settings as last time (e.g. Play again): reuse the result.
    if (last.blob && !s.result) s.result = { blob: last.blob, url: URL.createObjectURL(last.blob) }
    if (last.frames && !s.frames) setFrames(s, last.frames, true)
    s.info = last.info
    return s
  }
  s.current?.cancel()
  const id = ++s.job
  const p = plan(src as MediaSource)
  s.busy = true
  s.progress = 0
  s.error = null
  const job = runJob(async () => (p.files ? p.files(src as MediaSource) : [{ name: p.input, data: await toBytes(src as MediaSource) }]), p.args, p.output, (v) => { if (s.job === id) s.progress = v })
  s.current = job
  job.result.then(
    (r) => {
      if (s.job !== id) return
      const info = p.info ? p.info(r.log) : null
      let blob: Blob | null = null
      let frames: FrameSet | null = null
      if (r.files && p.ext) {
        const type = mimeFor(p.ext)
        const blobs = r.files.map((f) => new Blob([f.data as Uint8Array<ArrayBuffer>], { type }))
        frames = { blobs, urls: blobs.map((b) => URL.createObjectURL(b)) }
        setFrames(s, frames, !!key)
        blob = storedZip(r.files.map((f, i) => ({ name: f.name, data: f.data, blob: blobs[i] })))
      } else if (r.data && p.ext) blob = new Blob([r.data as Uint8Array<ArrayBuffer>], { type: mimeFor(p.ext) })
      if (blob) {
        if (s.result) URL.revokeObjectURL(s.result.url)
        s.result = { blob, url: URL.createObjectURL(blob) }
      }
      if (info) s.info = info
      if (key) {
        forgetRun(key) // its frames' URLs: the new run's replace them
        lastRuns.set(key, { source: src, argsKey, blob, frames, info })
      }
      s.done = true
      s.progress = 1
    },
  ).catch((e) => { if (s.job === id && String((e as Error)?.message) !== 'cancelled') s.error = String((e as Error)?.message ?? e) })
    .finally(() => {
      if (s.job !== id) return
      s.busy = false
      s.current = null
    })
  return s
}

/** The common outputs; read `done` once. */
export function ffmpegOutputs(s: FfmpegState, engineState: string, engineProgress: number): Array<[string, unknown]> {
  const done = s.done
  s.done = false
  const loading = s.busy && engineState === 'downloading'
  return [
    ['file', s.result?.blob ?? null],
    ['url', s.result?.url ?? ''],
    ['progress', loading ? 0 : s.progress],
    ['busy', s.busy],
    ['done', done ? TRIGGER : 0],
    ['status', loading ? (engineProgress < 1 ? `downloading FFmpeg (first use only) ${Math.round(engineProgress * 100)}%` : 'starting FFmpeg') : s.busy ? `working ${Math.round(s.progress * 100)}%` : s.error ? 'failed' : s.result || s.info ? 'done' : 'waiting for a source'],
    ['error', s.error ?? ''],
  ]
}
