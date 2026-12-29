/**
 * Record Video's takes, by node: started and stopped by the node's buttons (whether the flow plays
 * or not) or its triggers, and finished and saved on Stop. Both engines' nodes drive them here, a
 * frame at a time ({@link recordVideoFrame}).
 */
import type * as Tone from 'tone'
import { defineNodeState } from '@/engine/nodeState'
import type { NodeAction } from '@/engine/nodeActions'
import { latestOutputSurface } from '@/services/output/surface'
import { createPngSequence, type PngSequence } from './pngSequence'
import { audioStreamOf, extensionFor, fileNameFor, saveFile, startRecording, type Recording } from './recorder'
import type { TakeNow } from './takes'

/** Controls by name, each with what it is when unset. */
export interface TakeControls {
  num: (k: string, d: number) => number
  str: (k: string, d: string) => string
  bool: (k: string, d: boolean) => boolean
}

interface Take {
  recording: Recording | null
  png: PngSequence | null
  releaseAudio: (() => void) | null
  startedAt: number
  /** PNG: when the next frame is due (ms). */
  nextFrameAt: number
}

interface RecorderState {
  take: Take | null
  /** The node's own canvas for a wired texture. */
  canvas: HTMLCanvasElement | null
  /** A folder picked in the Record click, for the next PNG take. */
  dir: unknown
  /** The last finished file, kept when Auto-download is off. */
  last: { blob: Blob; name: string } | null
  lastName: string
  doneNext: boolean
  status: string
  /** The latest control values, for actions (they run outside a frame) and for finishing on Stop. */
  controls: { get: (k: string) => unknown } | null
}

export const DEFAULT_NAME = 'latch-{date}-{time}'

function freshState(): RecorderState {
  return { take: null, canvas: null, dir: null, last: null, lastName: '', doneNext: false, status: 'ready', controls: null }
}

/** Finish a take: stop, build the file, save or keep it. */
async function finish(s: RecorderState, take: Take, name: string, autoDownload: boolean): Promise<void> {
  try {
    if (take.png) {
      const zip = await take.png.stop()
      if (zip) {
        const file = { blob: zip, name: fileNameFor(name, 'zip') }
        s.last = file
        s.lastName = file.name
        if (autoDownload) saveFile(file.blob, file.name)
      } else {
        s.lastName = `${take.png.frames} frames in the folder`
      }
      s.status = take.png.error ?? `saved ${take.png.frames} frames`
    } else if (take.recording) {
      const blob = await take.recording.stop()
      const file = { blob, name: fileNameFor(name, extensionFor(blob.type || take.recording.mimeType)) }
      s.last = file
      s.lastName = file.name
      if (autoDownload) saveFile(file.blob, file.name)
      s.status = autoDownload ? `saved ${file.name}` : `recorded ${file.name}: press Save`
    }
  } catch (err) {
    s.status = `failed: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    take.releaseAudio?.()
    s.doneNext = true
  }
}

/** Per-node recorder; a take in progress finishes and saves on Stop and when the node is deleted. */
export const recordVideoState = defineNodeState<RecorderState>({
  label: 'record-video',
  dispose: (s) => {
    const take = s.take
    s.take = null
    // Always saved: with Auto-download off the take would otherwise be lost with the node's state.
    if (take) void finish(s, take, controlsFor(s).str('filename', DEFAULT_NAME), true)
    if (s.canvas) {
      s.canvas.width = 0
      s.canvas.height = 0
    }
  },
})

/**
 * Control reader for actions and Stop: the values the button passed (what the panel shows, even
 * before the flow has played), then the last frame's, then the defaults.
 */
function controlsFor(s: RecorderState, given?: Readonly<Record<string, unknown>>): TakeControls {
  const get = (k: string) => (given && k in given ? given[k] : s.controls?.get(k))
  return {
    num: (k: string, d: number) => (typeof get(k) === 'number' ? (get(k) as number) : d),
    str: (k: string, d: string) => (typeof get(k) === 'string' ? (get(k) as string) : d),
    bool: (k: string, d: boolean) => (typeof get(k) === 'boolean' ? (get(k) as boolean) : d),
  }
}

function startTake(ctx: TakeControls, s: RecorderState, canvas: HTMLCanvasElement | null, audioNode: Tone.ToneAudioNode | null): void {
  if (s.take) return
  const fps = Math.max(1, Math.min(60, ctx.num('fps', 30)))
  if (!canvas) {
    s.status = 'nothing to record yet: play the flow with an output, or wire a texture'
    return
  }
  try {
    if (ctx.str('format', 'auto') === 'png') {
      s.take = { recording: null, png: createPngSequence({ dir: s.dir as never }), releaseAudio: null, startedAt: performance.now(), nextFrameAt: 0 }
      s.status = s.dir ? 'recording frames to the folder' : 'recording frames'
    } else {
      const audio = ctx.bool('sound', true) ? audioStreamOf(audioNode) : null
      try {
        const recording = startRecording({ canvas, fps, audio: audio?.stream ?? null, bitsPerSecond: Math.max(1, ctx.num('quality', 8)) * 1_000_000 })
        s.take = { recording, png: null, releaseAudio: audio?.release ?? null, startedAt: recording.startedAt, nextFrameAt: 0 }
        s.status = 'recording'
      } catch (err) {
        audio?.release()
        throw err
      }
    }
  } catch (err) {
    s.status = `can't record: ${err instanceof Error ? err.message : String(err)}`
  }
}

interface VideoFrame {
  record: boolean
  stop: boolean
  /** The canvas a wired texture was copied to; null without one: the latest output is recorded. */
  canvas: HTMLCanvasElement | null
  /** Wired sound; null: everything LATCH plays. */
  audio: Tone.ToneAudioNode | null
  /** The controls as this frame reads them (wired ones too), and as they're set, for the buttons. */
  now: TakeControls
  controls: { get: (k: string) => unknown }
}

/** A frame of the node. */
export function recordVideoFrame(nodeId: string, f: VideoFrame): TakeNow {
  const s = recordVideoState.getOrCreate(nodeId, freshState)
  s.controls = f.controls
  if (f.canvas) s.canvas = f.canvas
  const canvas = f.canvas ?? latestOutputSurface()?.canvas ?? null
  const name = f.now.str('filename', DEFAULT_NAME)
  const auto = f.now.bool('autoDownload', true)

  if (f.record) startTake(f.now, s, canvas, f.audio)
  if (s.take?.png && canvas) {
    const now = performance.now()
    if (now >= s.take.nextFrameAt) {
      s.take.png.addFrame(canvas)
      s.take.nextFrameAt = Math.max(now, s.take.nextFrameAt) + 1000 / Math.max(1, Math.min(60, f.now.num('fps', 30)))
    }
    if (s.take.png.error) {
      const take = s.take
      s.take = null
      void finish(s, take, name, auto)
    }
  }
  if (f.stop && s.take) {
    const take = s.take
    s.take = null
    void finish(s, take, name, auto)
  }

  const done = s.doneNext
  s.doneNext = false
  return { recording: !!s.take, seconds: s.take ? (performance.now() - s.take.startedAt) / 1000 : 0, file: s.lastName, take: s.last?.blob ?? null, done, status: s.status }
}

export const videoTakeActions: Record<'record' | 'stop' | 'save', NodeAction> = {
  record: async (nodeId, controls) => {
    const s = recordVideoState.getOrCreate(nodeId, freshState)
    if (s.take) return 'Already recording'
    const c = controlsFor(s, controls)
    // Inside the click: the only time the browser lets us open the folder picker.
    const picker = (globalThis as { showDirectoryPicker?: (o?: unknown) => Promise<unknown> }).showDirectoryPicker
    if (c.str('format', 'auto') === 'png' && typeof picker === 'function') {
      try {
        s.dir = await picker({ mode: 'readwrite' })
      } catch {
        s.dir = null // cancelled: use a zip
      }
    } else {
      s.dir = null
    }
    // A wired texture is copied by the running flow; otherwise the latest output works stopped too.
    startTake(c, s, s.canvas ?? latestOutputSurface()?.canvas ?? null, null)
    return s.status
  },
  stop: async (nodeId, controls) => {
    const s = recordVideoState.get(nodeId)
    if (!s?.take) return 'Not recording'
    const c = controlsFor(s, controls)
    const take = s.take
    s.take = null
    await finish(s, take, c.str('filename', DEFAULT_NAME), c.bool('autoDownload', true))
    return s.status
  },
  save: (nodeId) => {
    const s = recordVideoState.get(nodeId)
    if (!s?.last) return 'Nothing recorded yet'
    saveFile(s.last.blob, s.last.name)
    return `Saved ${s.last.name}`
  },
}
