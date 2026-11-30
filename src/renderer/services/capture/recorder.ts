/**
 * Recording (node parity plan, 2.1): the shared pieces behind Record Video, Record Audio and Main
 * Output's Record button. Video comes from a canvas (an output surface, E9) through
 * `captureStream`, never a per-frame read-back; sound from the master bus or a node's audio through
 * a MediaStream destination. Encoding is `@hackbuild/media`'s `record` (MediaRecorder with a
 * webm/mp4 ladder). Browser objects are injectable for tests.
 */
import * as Tone from 'tone'
import { pickMime, record } from '@hackbuild/media'
import { audioManager } from '@/services/audio/AudioManager'

/** Audio-only MIME types, best first. */
export const AUDIO_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']

export interface Recording {
  readonly mimeType: string
  readonly startedAt: number
  /** Stop and resolve the finished file. Safe to call twice (the same promise). */
  stop(): Promise<Blob>
}

/** The MediaRecorder shape `record` uses (injectable for tests). */
export type RecorderCtor = new (stream: unknown, opts: Record<string, unknown>) => {
  start(timeslice?: number): void
  stop(): void
  ondataavailable: ((e: { data: Blob }) => void) | null
  onstop: (() => void) | null
  readonly mimeType?: string
}

export interface RecordOptions {
  canvas?: HTMLCanvasElement | null
  fps?: number
  audio?: MediaStream | null
  /** Video bits per second. */
  bitsPerSecond?: number
  /** Test seams. */
  Recorder?: RecorderCtor
  isTypeSupported?: (t: string) => boolean
  now?: () => number
}

/** Start recording a canvas and/or an audio stream. Throws when there's nothing to record. */
export function startRecording(o: RecordOptions): Recording {
  const tracks: MediaStreamTrack[] = []
  if (o.canvas) {
    const capture = (o.canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }).captureStream
    if (typeof capture !== 'function') throw new Error("This browser can't record a canvas")
    tracks.push(...capture.call(o.canvas, o.fps ?? 30).getVideoTracks())
  }
  if (o.audio) tracks.push(...o.audio.getAudioTracks())
  if (!tracks.length) throw new Error('Nothing to record')
  const stream = new MediaStream(tracks)
  const audioOnly = !o.canvas
  const isSupported = o.isTypeSupported ?? ((t: string) => globalThis.MediaRecorder?.isTypeSupported(t) ?? false)
  const mimeType = audioOnly ? pickMime(isSupported, AUDIO_TYPES) : pickMime(isSupported)
  const rec = record(stream, { mimeType, bitsPerSecond: o.bitsPerSecond, Recorder: o.Recorder })
  let finished: Promise<Blob> | null = null
  return {
    mimeType: rec.mimeType,
    startedAt: (o.now ?? performance.now.bind(performance))(),
    stop() {
      if (!finished) {
        finished = rec.stop().finally(() => {
          // The canvas capture track would keep running; the audio tracks belong to their owner.
          for (const t of stream.getVideoTracks()) t.stop()
        })
      }
      return finished
    },
  }
}

/** A live MediaStream of a Tone node's sound (the master bus by default); `release` disconnects it. */
export function audioStreamOf(node?: Tone.ToneAudioNode | null): { stream: MediaStream; release: () => void } | null {
  let source: Tone.ToneAudioNode | null = node ?? null
  if (!source) {
    try {
      source = audioManager.getMasterOutput()
    } catch {
      return null // audio hasn't started: record without sound
    }
  }
  const raw = Tone.getContext().rawContext as unknown as AudioContext
  if (typeof raw?.createMediaStreamDestination !== 'function') return null
  const dest = raw.createMediaStreamDestination()
  Tone.connect(source, dest)
  // A destination fed only silence sends no audio frames in Chrome, and a recorder waiting on
  // them writes an empty file (found recording a silent output). A constant zero keeps it going.
  const keepAlive = typeof raw.createConstantSource === 'function' ? raw.createConstantSource() : null
  if (keepAlive) {
    keepAlive.offset.value = 0
    keepAlive.connect(dest)
    keepAlive.start()
  }
  return {
    stream: dest.stream,
    release: () => {
      try {
        Tone.disconnect(source!, dest)
      } catch {
        /* already gone */
      }
      try {
        keepAlive?.stop()
        keepAlive?.disconnect()
      } catch {
        /* already stopped */
      }
      for (const t of dest.stream.getTracks()) t.stop()
    },
  }
}

/** The file extension for a recording's MIME type. */
export function extensionFor(mime: string): string {
  if (mime.startsWith('video/mp4')) return 'mp4'
  if (mime.startsWith('audio/mp4')) return 'm4a'
  if (mime.startsWith('audio/ogg')) return 'ogg'
  if (mime.startsWith('audio/wav')) return 'wav'
  if (mime.startsWith('application/zip')) return 'zip'
  return 'webm'
}

/**
 * A file name from a template: `{date}` → 2026-11-29, `{time}` → 21-04-05; anything a file name
 * can't hold becomes `-`. Empty templates fall back to `latch-{date}-{time}`.
 */
export function fileNameFor(template: string, ext: string, d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const time = `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`
  const base = (template.trim() || 'latch-{date}-{time}').replace(/\{date\}/g, date).replace(/\{time\}/g, time)
  // Characters a file name can't hold (path separators, reserved, control) become `-`.
  const cleaned = [...base].map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? '\0' : ch)).join('')
  const safe = cleaned.replace(/\0+/g, '-').replace(/^\.+/, '').slice(0, 120) || 'latch'
  return `${safe}.${ext}`
}

/** Save a finished file through the browser's download. Replaceable for tests and checks. */
export let saveFile = (blob: Blob, name: string): void => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  // Give the download time to start before the URL goes.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Test and browser-check seam: replace how files are saved. Returns a restore function. */
export function setSaveFile(fn: (blob: Blob, name: string) => void): () => void {
  const previous = saveFile
  saveFile = fn
  return () => {
    saveFile = previous
  }
}
