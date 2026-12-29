/**
 * Record Audio's takes, by node: started and stopped by the node's buttons (whether the flow plays
 * or not) or its triggers, and finished and saved on Stop. Both engines' nodes drive them here, a
 * frame at a time ({@link recordAudioFrame}).
 */
import type * as Tone from 'tone'
import { defineNodeState } from '@/engine/nodeState'
import type { NodeAction } from '@/engine/nodeActions'
import { startPcmCapture, type PcmCapture } from './pcmCapture'
import { audioStreamOf, extensionFor, fileNameFor, saveFile, startRecording, type Recording } from './recorder'
import type { TakeNow } from './takes'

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

export const DEFAULT_NAME = 'latch-audio-{date}-{time}'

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

/** A frame of the node: its triggers, its wired sound (null: everything LATCH plays), its controls. */
export function recordAudioFrame(nodeId: string, { record, stop, audio, controls }: { record: boolean; stop: boolean; audio: Tone.ToneAudioNode | null; controls: { get: (k: string) => unknown } }): TakeNow {
  const s = recordAudioState.getOrCreate(nodeId, freshState)
  s.controls = controls
  const c = controlsFor(s)
  if (record) startTake(nodeId, s, c, audio)
  if ((stop || s.take?.pcm?.error) && s.take) {
    const take = s.take
    s.take = null
    void finish(s, take, c.str('filename', DEFAULT_NAME), c.bool('autoDownload', true))
  }
  const done = s.doneNext
  s.doneNext = false
  return { recording: !!s.take, seconds: s.take ? (performance.now() - s.take.startedAt) / 1000 : 0, file: s.lastName, take: s.last?.blob ?? null, done, status: s.status }
}

export const audioTakeActions: Record<'record' | 'stop' | 'save', NodeAction> = {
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
}
