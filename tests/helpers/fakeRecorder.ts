/**
 * Recording for the vector stories: `MediaRecorder`, a canvas's `captureStream`, and a canvas's
 * `toBlob` (services/capture/recorder.ts, @hackbuild/media's `record()`, services/capture/
 * pngSequence.ts). Nothing here encodes, so a take is the record of what it took:
 *
 * - `new MediaRecorder(stream, options)` logs `['recStart', k, details]`: the take's number, the
 *   type and bit rate it was asked for, and its tracks. A canvas's track gives the frame rate, the
 *   canvas's size and what was drawn on it since it was last taken (fakeCanvas's log): what the
 *   take begins with. An audio track gives the stream's node (fakeAudio's).
 * - `stop()` logs `['recStop', k, ops, now]`, what was drawn on its canvas during the take, and
 *   its file lands as the next frame begins (the browser's `dataavailable` and `stop` are tasks):
 *   `fake take <k>` as text, of the type the recorder was given. A button's action (`now`), which
 *   the runner awaits, has it at once.
 * - `toBlob(cb, 'image/png')` is fakeCanvas's named read; its callback lands the same way.
 *
 * `MediaRecorder.isTypeSupported` answers from Chrome 150's types, or the story's (`recTypes`,
 * sticky). `{ recFail: message }` makes the next recorder throw that `NotSupportedError`. What
 * landed is logged as the frame begins (`recLanded`), with the `Date.now()` readings of what it
 * set going (a file's name, a zip's times), since no node is running.
 */
import type { NetCall, NetEvent } from './vectorFormat'
import { setCanvasEncoder, takeOps } from './fakeCanvas'
import { trackNode } from './fakeAudio'

/** What Chrome 150's MediaRecorder takes, of the types the app asks about. */
export const CHROME_TYPES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4',
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
]

const CANVAS = Symbol('latch.capture')

interface CanvasTrack {
  kind: 'video'
  [CANVAS]: { canvas: HTMLCanvasElement; fps: number | null }
  stop(): void
}

/** The canvas a stream captures (`captureStream` while installed), and the frame rate asked for. */
export function capturedCanvas(stream: unknown): { canvas: HTMLCanvasElement; fps: number | null } | null {
  const tracks = (stream as { getVideoTracks?: () => unknown[] } | null)?.getVideoTracks?.() ?? []
  const t = tracks[0] as Partial<CanvasTrack> | undefined
  return t?.[CANVAS] ?? null
}

export class FakeRecorder {
  private takes = 0
  private queued: Array<() => void> = []
  types = new Set(CHROME_TYPES)
  fail: string | null = null
  /** A button's action is running: the runner awaits it, so a take it stops lands at once. */
  acting = false

  constructor(private readonly log: (call: NetCall) => void) {}

  reset(): void {
    this.takes = 0
    this.queued = []
    this.types = new Set(CHROME_TYPES)
    this.fail = null
  }

  /** A story's script event; false for any other. */
  script(e: NetEvent): boolean {
    if ('recTypes' in e) this.types = new Set(e.recTypes)
    else if ('recFail' in e) this.fail = e.recFail
    else return false
    return true
  }

  get waiting(): boolean {
    return this.queued.length > 0
  }

  /** A frame begins: what was queued lands, in order. How many. */
  land(): number {
    const due = this.queued
    this.queued = []
    for (const f of due) f()
    return due.length
  }

  /** `MediaRecorder`, a canvas's `captureStream` and `toBlob`'s encoder, until the returned undo. */
  install(): () => void {
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- the recorder class's `this` is a take
    const fake = this
    const proto = HTMLCanvasElement.prototype
    const capture = Object.getOwnPropertyDescriptor(proto, 'captureStream')
    Object.defineProperty(proto, 'captureStream', {
      configurable: true,
      writable: true,
      value(this: HTMLCanvasElement, fps?: number) {
        const track: CanvasTrack = { kind: 'video', [CANVAS]: { canvas: this, fps: fps ?? null }, stop() {} }
        return new MediaStream([track as unknown as MediaStreamTrack])
      },
    })
    class Recorder {
      static isTypeSupported(t: string): boolean {
        return fake.types.has(t)
      }
      ondataavailable: ((e: { data: Blob }) => void) | null = null
      onstop: (() => void) | null = null
      readonly mimeType: string
      private readonly k: number
      private readonly canvas: HTMLCanvasElement | null
      private stopped = false
      constructor(stream: MediaStream, options: { mimeType?: string; videoBitsPerSecond?: number } = {}) {
        if (fake.fail !== null) {
          const message = fake.fail
          fake.fail = null
          throw new DOMException(message, 'NotSupportedError')
        }
        this.k = ++fake.takes
        this.mimeType = options.mimeType ?? ''
        const video = stream.getVideoTracks().map((t) => (t as unknown as Partial<CanvasTrack>)[CANVAS])
        if (video.some((v) => !v) || video.length > 1) throw new Error("fakeRecorder: a video track that isn't one canvas's isn't recorded")
        const audio = stream.getAudioTracks().map((t) => trackNode(t))
        if (audio.some((a) => a === null)) throw new Error("fakeRecorder: an audio track that isn't the fake's isn't recorded")
        const v = video[0]
        this.canvas = v?.canvas ?? null
        fake.log(['recStart', this.k, {
          mime: options.mimeType ?? null,
          bps: options.videoBitsPerSecond ?? null,
          video: v ? { fps: v.fps, w: v.canvas.width, h: v.canvas.height, ops: takeOps(v.canvas) } : null,
          audio: audio as string[],
        }])
      }
      start(timeslice?: number): void {
        if (timeslice !== 1000) throw new Error(`fakeRecorder: a timeslice of ${String(timeslice)} isn't recorded`)
      }
      stop(): void {
        if (this.stopped) throw new Error("fakeRecorder: a recorder stopped twice isn't recorded")
        this.stopped = true
        fake.log(['recStop', this.k, this.canvas ? takeOps(this.canvas) : null, fake.acting])
        const data = new Blob([`fake take ${this.k}`], { type: this.mimeType })
        const deliver = () => {
          this.ondataavailable?.({ data })
          this.onstop?.()
        }
        if (fake.acting) queueMicrotask(deliver)
        else fake.queued.push(deliver)
      }
    }
    const recorder = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder')
    Object.defineProperty(globalThis, 'MediaRecorder', { value: Recorder, writable: true, configurable: true })
    setCanvasEncoder((deliver) => fake.queued.push(deliver))
    return () => {
      setCanvasEncoder(null)
      if (capture) Object.defineProperty(proto, 'captureStream', capture)
      else delete (proto as { captureStream?: unknown }).captureStream
      if (recorder) Object.defineProperty(globalThis, 'MediaRecorder', recorder)
      else delete (globalThis as { MediaRecorder?: unknown }).MediaRecorder
    }
  }
}
