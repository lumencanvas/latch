/**
 * The pattern every FFmpeg node shares (node parity plan, 4.8): a Source (file, recording, URL),
 * run on a Run trigger or by itself when the source changes, with progress, a result Blob and a
 * URL for players. A job in flight when the source changes again is superseded (its result is
 * dropped); the result's URL is freed when replaced, on Stop and on delete.
 */
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import type { JobResult, MediaSource } from '@/services/media/ffmpeg'

export interface FfmpegState {
  source: unknown
  job: number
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
    s.job++ // a job still running is dropped when it finishes
  },
})

const MIME: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', gif: 'image/gif', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', png: 'image/png', jpg: 'image/jpeg' }

export function mimeFor(ext: string): string {
  return MIME[ext] ?? 'application/octet-stream'
}

/** A file extension for a source, so FFmpeg names its input sensibly. */
export function extOf(src: unknown): string {
  const type = typeof Blob !== 'undefined' && src instanceof Blob ? src.type : ''
  const fromType = Object.entries(MIME).find(([, m]) => m === type.split(';')[0])?.[0]
  if (fromType) return fromType
  if (typeof File !== 'undefined' && src instanceof File) {
    const m = /\.([a-z0-9]{2,4})$/i.exec(src.name)
    if (m) return m[1].toLowerCase()
  }
  if (typeof src === 'string') {
    const m = /\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(src)
    if (m) return m[1].toLowerCase()
  }
  return 'bin'
}

export function isSource(v: unknown): v is MediaSource {
  return (typeof v === 'string' && v.length > 0) || (typeof Blob !== 'undefined' && v instanceof Blob) || v instanceof ArrayBuffer || ArrayBuffer.isView(v)
}

/**
 * Run the node's job when Run fires (or the source changes, with Auto on). `job` turns the source
 * into a result: an output file (with its extension) and/or info.
 */
export function runFfmpegNode(
  ctx: ExecutionContext,
  job: (src: MediaSource, progress: (p: number) => void) => Promise<{ result?: JobResult; ext?: string; info?: Record<string, unknown> }>,
): FfmpegState {
  const s = ffmpegState.getOrCreate(ctx.nodeId, () => ({ source: undefined, job: 0, busy: false, progress: 0, result: null, info: null, done: false, error: null }))
  const src = ctx.inputs.get('source')
  const changed = src !== s.source
  s.source = src
  // Auto runs only for something it can use: an empty URL (Open File before a file is chosen) just waits.
  const go = ctx.trig('run') || (changed && ctx.bool('auto', true) && isSource(src))
  if (go) {
    if (!isSource(src)) s.error = 'connect a file, a recording or a URL to Source'
    else {
      const id = ++s.job
      s.busy = true
      s.progress = 0
      s.error = null
      job(src, (p) => { if (s.job === id) s.progress = p }).then(
        ({ result, ext, info }) => {
          if (s.job !== id) return
          if (result?.data && ext) {
            const blob = new Blob([result.data.slice()], { type: mimeFor(ext) })
            if (s.result) URL.revokeObjectURL(s.result.url)
            s.result = { blob, url: URL.createObjectURL(blob) }
          }
          if (info) s.info = info
          s.done = true
          s.progress = 1
        },
        (e) => { if (s.job === id) s.error = String((e as Error)?.message ?? e) },
      ).finally(() => { if (s.job === id) s.busy = false })
    }
  }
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
