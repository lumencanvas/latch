import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { audioStreamOf, extensionFor, fileNameFor, saveFile, startRecording, type Recording } from '@/services/capture/recorder'
import { startPcmCapture, type PcmCapture } from '@/services/capture/pcmCapture'

interface Take {
  recording: Recording | null
  pcm: PcmCapture | null
  releaseAudio: (() => void) | null
  startedAt: number
}

interface AudioRecorderState {
  take: Take | null
  /** A WAV take that is still starting (loading the worklet). */
  starting: boolean
  last: { blob: Blob; name: string } | null
  lastName: string
  doneNext: boolean
  status: string
  controls: { get: (k: string) => unknown } | null
}

const DEFAULT_NAME = 'latch-audio-{date}-{time}'

const freshState = (): AudioRecorderState => ({ take: null, starting: false, last: null, lastName: '', doneNext: false, status: 'ready', controls: null })

function controlsFor(s: AudioRecorderState, given?: Readonly<Record<string, unknown>>) {
  const get = (k: string) => (given && k in given ? given[k] : s.controls?.get(k))
  return {
    str: (k: string, d: string) => (typeof get(k) === 'string' ? (get(k) as string) : d),
    bool: (k: string, d: boolean) => (typeof get(k) === 'boolean' ? (get(k) as boolean) : d),
  }
}

async function finish(s: AudioRecorderState, take: Take, name: string, autoDownload: boolean): Promise<void> {
  try {
    const blob = take.pcm ? await take.pcm.stop() : await take.recording!.stop()
    const file = { blob, name: fileNameFor(name, take.pcm ? 'wav' : extensionFor(blob.type || take.recording!.mimeType)) }
    s.last = file
    s.lastName = file.name
    if (autoDownload) saveFile(file.blob, file.name)
    s.status = take.pcm?.error ?? (autoDownload ? `saved ${file.name}` : `recorded ${file.name}: press Save`)
  } catch (err) {
    s.status = `failed: ${err instanceof Error ? err.message : String(err)}`
  } finally {
    take.releaseAudio?.()
    s.doneNext = true
  }
}

/** Per-node recorder; a take in progress finishes and saves on Stop and when the node is deleted. */
export const recordAudioState = defineNodeState<AudioRecorderState>({
  label: 'record-audio',
  dispose: (s) => {
    const take = s.take
    s.take = null
    if (take) void finish(s, take, controlsFor(s).str('filename', DEFAULT_NAME), true)
  },
})

const definition: NodeDefinition = {
  id: 'record-audio',
  name: 'Record Audio',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['audio'],
  description: 'Records LATCH\'s sound (or a wired audio input) to a compressed file or a lossless WAV.',
  icon: 'mic',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio', description: 'Sound to record; everything LATCH plays when not wired' },
    { id: 'record', type: 'trigger', label: 'Record' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
  ],
  outputs: [
    { id: 'recording', type: 'boolean', label: 'Recording' },
    { id: 'seconds', type: 'number', label: 'Seconds' },
    { id: 'file', type: 'string', label: 'File', description: 'The last saved file\'s name' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a take has been saved' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    {
      id: 'format', type: 'select', label: 'Format', default: 'compressed',
      description: 'Compressed: small (Opus in WebM or Ogg, AAC in Safari). WAV: lossless 16-bit, about 10 MB a minute.',
      props: { options: [{ value: 'compressed', label: 'Compressed' }, { value: 'wav', label: 'WAV' }] },
    },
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
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'filename', label: 'File Name' }] },
      { surfaces: ['panel'], widgets: [{ type: 'toggle', bind: 'autoDownload', label: 'Auto-download' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['record', 'recording', 'audio', 'sound', 'wav', 'bounce', 'export', 'capture', 'sfrecord', 'writesf', 'audio file out'],
  info: {
    overview:
      'Records sound to a file: everything LATCH plays, or whatever is wired into Audio. Compressed is small and plays anywhere; WAV is lossless for editing. Audio must be running (press Play on a flow that makes sound, or any audio node). A take ends with Stop, the Stop trigger, stopping the flow, or deleting the node, and is saved then. Two sounds can\'t be recorded: the browser\'s built-in speech (Text to Speech; Bellows Speak can) and the emulator\'s.',
    tips: [
      'Wire a single instrument into Audio to record it on its own, without the rest of the mix.',
      'Use WAV when you\'ll edit or master the take; Compressed to share it.',
      'Record Video records sound too; use this when you only want the audio.',
    ],
    pairsWith: ['audio-output', 'bellows-instrument', 'record-video', 'cue-list'],
  },
}

function startTake(nodeId: string, s: AudioRecorderState, c: ReturnType<typeof controlsFor>, node: Tone.ToneAudioNode | null): void {
  if (s.take || s.starting) return
  if (c.str('format', 'compressed') === 'wav') {
    s.starting = true
    s.status = 'starting'
    startPcmCapture(node).then(
      (pcm) => {
        s.starting = false
        // Stopped or deleted while the worklet loaded: don't leave a capture running.
        if (recordAudioState.get(nodeId) !== s) {
          void pcm.stop()
          return
        }
        s.take = { recording: null, pcm, releaseAudio: null, startedAt: performance.now() }
        s.status = 'recording WAV'
      },
      (err: unknown) => {
        s.starting = false
        s.status = `can't record: ${err instanceof Error ? err.message : 'audio hasn\'t started; play something first'}`
      },
    )
    return
  }
  const audio = audioStreamOf(node)
  if (!audio) {
    s.status = "can't record: audio hasn't started; play something first"
    return
  }
  try {
    const recording = startRecording({ audio: audio.stream })
    s.take = { recording, pcm: null, releaseAudio: audio.release, startedAt: recording.startedAt }
    s.status = 'recording'
  } catch (err) {
    audio.release()
    s.status = `can't record: ${err instanceof Error ? err.message : String(err)}`
  }
}

const executor = (ctx: ExecutionContext) => {
  const s = recordAudioState.getOrCreate(ctx.nodeId, freshState)
  s.controls = ctx.controls
  const c = controlsFor(s)
  if (ctx.trig('record')) startTake(ctx.nodeId, s, c, (ctx.inputs.get('audio') as Tone.ToneAudioNode | undefined) ?? null)
  if ((ctx.trig('stop') || s.take?.pcm?.error) && s.take) {
    const take = s.take
    s.take = null
    void finish(s, take, c.str('filename', DEFAULT_NAME), c.bool('autoDownload', true))
  }
  const done = s.doneNext
  s.doneNext = false
  return new Map<string, unknown>([
    ['recording', !!s.take],
    ['seconds', s.take ? (performance.now() - s.take.startedAt) / 1000 : 0],
    ['file', s.lastName],
    ['done', done ? TRIGGER : 0],
    ['status', s.status],
  ])
}

export default defineNode({
  definition,
  executor,
  actions: {
    record: async (nodeId, controls) => {
      const s = recordAudioState.getOrCreate(nodeId, freshState)
      if (s.take) return 'Already recording'
      startTake(nodeId, s, controlsFor(s, controls), null)
      // A WAV take finishes starting asynchronously.
      if (s.starting) await new Promise((r) => setTimeout(r, 300))
      return s.status
    },
    stop: async (nodeId, controls) => {
      const s = recordAudioState.get(nodeId)
      if (!s?.take) return 'Not recording'
      const c = controlsFor(s, controls)
      const take = s.take
      s.take = null
      await finish(s, take, c.str('filename', DEFAULT_NAME), c.bool('autoDownload', true))
      return s.status
    },
    save: (nodeId) => {
      const s = recordAudioState.get(nodeId)
      if (!s?.last) return 'Nothing recorded yet'
      saveFile(s.last.blob, s.last.name)
      return `Saved ${s.last.name}`
    },
  },
})
