import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { latestOutputSurface } from '@/services/output/surface'
import { audioStreamOf, extensionFor, fileNameFor, saveFile, startRecording, type Recording } from '@/services/capture/recorder'
import { createPngSequence, type PngSequence } from '@/services/capture/pngSequence'
import { resolveEffectSource } from '../../visual/shared'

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

const DEFAULT_NAME = 'latch-{date}-{time}'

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

const definition: NodeDefinition = {
  id: 'record-video',
  name: 'Record Video',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['visual'],
  description: 'Records the output (or a wired texture) and the sound to a video file or a PNG sequence.',
  icon: 'video',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'texture', type: 'texture', label: 'Texture', description: 'What to record; the output shown last when not wired' },
    { id: 'audio', type: 'audio', label: 'Audio', description: 'Sound to record; all of LATCH\'s sound when not wired and Record sound is on' },
    { id: 'record', type: 'trigger', label: 'Record' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
  ],
  outputs: [
    { id: 'recording', type: 'boolean', label: 'Recording' },
    { id: 'seconds', type: 'number', label: 'Seconds', description: 'Length of the take so far' },
    { id: 'file', type: 'string', label: 'File', description: 'The last saved file\'s name' },
    { id: 'take', type: 'data', label: 'Last Take', description: 'The recording itself (a Blob): into FFmpeg Convert for MP4 or GIF, or Save File' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a take has been saved' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    {
      id: 'format', type: 'select', label: 'Format', default: 'auto',
      description: 'Video: the best the browser records (WebM, or MP4 in Safari). PNG sequence: one lossless image per frame, into a folder or a zip.',
      props: { options: [{ value: 'auto', label: 'Video' }, { value: 'png', label: 'PNG sequence' }] },
    },
    { id: 'fps', type: 'number', label: 'Frames per Second', default: 30, props: { min: 1, max: 60, step: 1 } },
    { id: 'quality', type: 'number', label: 'Quality (Mbit/s)', default: 8, description: 'Video bit rate: higher is sharper and larger', when: { format: 'auto' }, props: { min: 1, max: 50, step: 1 } },
    { id: 'sound', type: 'toggle', label: 'Record Sound', default: true, description: 'Video: include the sound (the Audio input, or everything LATCH plays)', when: { format: 'auto' } },
    { id: 'filename', type: 'text', label: 'File Name', default: DEFAULT_NAME, description: '{date} and {time} are filled in; the extension is added' },
    { id: 'autoDownload', type: 'toggle', label: 'Auto-download', default: true, description: 'Save each take when it ends; off keeps it until you press Save' },
  ],
  ui: {
    rows: [
      {
        widgets: [
          { type: 'button', bind: 'record', label: 'Record' },
          { type: 'button', bind: 'stop', label: 'Stop' },
          { type: 'button', bind: 'save', label: 'Save' },
        ],
      },
      { widgets: [{ type: 'select', bind: 'format', label: 'Format' }] },
      { widgets: [{ type: 'number', bind: 'fps', label: 'FPS' }] },
      { surfaces: ['panel'], when: { format: 'auto' }, widgets: [{ type: 'number', bind: 'quality', label: 'Quality (Mbit/s)' }] },
      { surfaces: ['panel'], when: { format: 'auto' }, widgets: [{ type: 'toggle', bind: 'sound', label: 'Record Sound' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'filename', label: 'File Name' }] },
      { surfaces: ['panel'], widgets: [{ type: 'toggle', bind: 'autoDownload', label: 'Auto-download' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['record', 'recording', 'video', 'capture', 'export', 'render', 'movie', 'webm', 'mp4', 'png sequence', 'moviefileout', 'jit.record', 'screen record'],
  info: {
    overview:
      'Records what LATCH shows to a file. With nothing wired it records the output that drew last, with all of LATCH\'s sound; wire Texture or Audio to record something else. Video picks the best format the browser records (WebM in Chrome and Firefox, MP4 in Safari). PNG sequence saves every frame losslessly: click Record to choose a folder, or frames go into a zip. A take ends with Stop, the Stop trigger, stopping the flow, or deleting the node, and is saved then. Two sounds can\'t be recorded: the browser\'s built-in speech (Text to Speech\'s System voice; its Kokoro voice and Bellows Speak can) and the emulator\'s.',
    tips: [
      'For one-click recording without wiring, use the Record button under Main Output instead.',
      'Wire a Cue List\'s Cue fired or a Counter\'s At Max into Record and Stop to film a scripted piece hands-free.',
      'PNG sequence into a folder keeps every frame for editing; turn the FPS down to keep up at high resolutions.',
    ],
    pairsWith: ['main-output', 'cue-list', 'audio-output', 'record-audio'],
  },
}

function startTake(ctx: { num: (k: string, d: number) => number; str: (k: string, d: string) => string; bool: (k: string, d: boolean) => boolean }, s: RecorderState, canvas: HTMLCanvasElement | null, audioNode: Tone.ToneAudioNode | null): void {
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

/** The canvas to record this frame: the wired texture copied into the node's canvas, or the latest output. */
function sourceCanvas(ctx: ExecutionContext, s: RecorderState): HTMLCanvasElement | null {
  const wired = ctx.inputs.get('texture')
  if (wired) {
    const src = resolveEffectSource(ctx.nodeId, getThreeShaderRenderer(), wired)
    if (!src) return s.canvas
    s.canvas ??= document.createElement('canvas')
    getThreeShaderRenderer().blitToCanvas(src.tex, s.canvas)
    return s.canvas
  }
  return latestOutputSurface()?.canvas ?? null
}

const executor = (ctx: ExecutionContext) => {
  const s = recordVideoState.getOrCreate(ctx.nodeId, freshState)
  s.controls = ctx.controls
  const canvas = sourceCanvas(ctx, s)
  const name = ctx.str('filename', DEFAULT_NAME)
  const auto = ctx.bool('autoDownload', true)

  if (ctx.trig('record')) startTake(ctx, s, canvas, (ctx.inputs.get('audio') as Tone.ToneAudioNode | undefined) ?? null)
  if (s.take?.png && canvas) {
    const now = performance.now()
    if (now >= s.take.nextFrameAt) {
      s.take.png.addFrame(canvas)
      s.take.nextFrameAt = Math.max(now, s.take.nextFrameAt) + 1000 / Math.max(1, Math.min(60, ctx.num('fps', 30)))
    }
    if (s.take.png.error) {
      const take = s.take
      s.take = null
      void finish(s, take, name, auto)
    }
  }
  if (ctx.trig('stop') && s.take) {
    const take = s.take
    s.take = null
    void finish(s, take, name, auto)
  }

  const done = s.doneNext
  s.doneNext = false
  return new Map<string, unknown>([
    ['recording', !!s.take],
    ['seconds', s.take ? (performance.now() - s.take.startedAt) / 1000 : 0],
    ['file', s.lastName],
    ['take', s.last?.blob ?? null],
    ['done', done ? TRIGGER : 0],
    ['status', s.status],
  ])
}

/**
 * Control reader for actions and Stop: the values the button passed (what the panel shows, even
 * before the flow has played), then the last frame's, then the defaults.
 */
function controlsFor(s: RecorderState, given?: Readonly<Record<string, unknown>>) {
  const get = (k: string) => (given && k in given ? given[k] : s.controls?.get(k))
  return {
    num: (k: string, d: number) => (typeof get(k) === 'number' ? (get(k) as number) : d),
    str: (k: string, d: string) => (typeof get(k) === 'string' ? (get(k) as string) : d),
    bool: (k: string, d: boolean) => (typeof get(k) === 'boolean' ? (get(k) as boolean) : d),
  }
}

export default defineNode({
  definition,
  executor,
  actions: {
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
  },
})
