/**
 * The pattern every FFmpeg node shares (node parity plan, 4.8): a Source (file, recording, URL),
 * run on a Run trigger or by itself when the source changes, with progress, a result Blob and a
 * URL for players. A job in flight when the source changes again is superseded (its result is
 * dropped); the result's URL is freed when replaced, on Stop and on delete.
 */
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineLifecycle, defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { runJob, toBytes, type Job, type MediaSource } from '@/services/media/ffmpeg'
import { resourceAlive, resourceKey } from '@/services/flowOfNode'

export interface FfmpegState {
  source: unknown
  job: number
  current: Job | null
  busy: boolean
  progress: number
  result: { blob: Blob; url: string } | null
  info: Record<string, unknown> | null
  done: boolean
  error: string | null
}

export const ffmpegState = defineNodeState<FfmpegState>({
  label: 'ffmpeg-node',
  dispose: (s) => {
    if (s.result) URL.revokeObjectURL(s.result.url)
    s.result = null
    s.job++
    s.current?.cancel() // Stop or delete stops the work, not just ignores its result
    s.current = null
  },
})

/**
 * The last result per node, kept across Stop (by flow + node, see flowOfNode.ts): Play again with
 * the same source and settings reuses it instead of running a long job (and re-saving) again.
 */
const lastRuns = new Map<string, { source: unknown; argsKey: string; blob: Blob | null; info: Record<string, unknown> | null }>()
defineLifecycle({ label: 'ffmpeg-results', gc: () => { for (const k of [...lastRuns.keys()]) if (!resourceAlive(k)) lastRuns.delete(k) } })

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

export function isSource(v: unknown): v is MediaSource {
  return (typeof v === 'string' && v.length > 0) || (typeof Blob !== 'undefined' && v instanceof Blob) || v instanceof ArrayBuffer || ArrayBuffer.isView(v)
}

/** What a node asks FFmpeg to do with a source. */
export interface JobPlan {
  args: string[]
  /** The input file's name in FFmpeg's file system. */
  input: string
  /** The output file (with `ext`), or null for jobs that only read (probe). */
  output: string | null
  ext?: string
  /** Turn the job's log into info outputs (probe). Throw to fail the job. */
  info?: (log: string[]) => Record<string, unknown>
}

/**
 * Run the node's job when Run fires, or when the source changes with Auto on. A new run cancels the
 * one in progress. `argsKey` names the settings, so an unchanged source and settings reuse the last
 * result (across Stop) instead of running again; Run always runs.
 */
export function runFfmpegNode(ctx: ExecutionContext, argsKey: string, plan: (src: MediaSource) => JobPlan): FfmpegState {
  const s = ffmpegState.getOrCreate(ctx.nodeId, () => ({ source: undefined, job: 0, current: null, busy: false, progress: 0, result: null, info: null, done: false, error: null }))
  const src = ctx.inputs.get('source')
  const changed = src !== s.source
  s.source = src
  const key = resourceKey(ctx.nodeId)
  const manual = ctx.trig('run')
  // Auto runs only for something it can use: an empty URL (Open File before a file is chosen) just waits.
  const go = manual || (changed && ctx.bool('auto', true) && isSource(src))
  if (!go) return s
  if (!isSource(src)) {
    s.error = 'connect a file, a recording or a URL to Source'
    return s
  }
  const last = key ? lastRuns.get(key) : undefined
  if (!manual && last && last.source === src && last.argsKey === argsKey) {
    // Same source and settings as last time (e.g. Play again): reuse the result.
    if (last.blob && !s.result) s.result = { blob: last.blob, url: URL.createObjectURL(last.blob) }
    s.info = last.info
    return s
  }
  s.current?.cancel()
  const id = ++s.job
  const p = plan(src)
  s.busy = true
  s.progress = 0
  s.error = null
  const job = runJob(async () => [{ name: p.input, data: await toBytes(src) }], p.args, p.output, (v) => { if (s.job === id) s.progress = v })
  s.current = job
  job.result.then(
    (r) => {
      if (s.job !== id) return
      const info = p.info ? p.info(r.log) : null
      let blob: Blob | null = null
      if (r.data && p.ext) {
        blob = new Blob([r.data as Uint8Array<ArrayBuffer>], { type: mimeFor(p.ext) })
        if (s.result) URL.revokeObjectURL(s.result.url)
        s.result = { blob, url: URL.createObjectURL(blob) }
      }
      if (info) s.info = info
      if (key) lastRuns.set(key, { source: src, argsKey, blob, info })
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
