/**
 * Main Output's Record button (node parity plan, 2.1): one click records that output's surface and
 * the master sound, no wiring. Held here by output node id, not in the component, because the
 * canvas only renders visible nodes: scrolling an output off-screen must not end its recording.
 * Recordings finish and save on Stop and when their output is deleted.
 */
import { defineLifecycle } from '@/engine/nodeState'
import { getOutputSurface } from '@/services/output/surface'
import { audioStreamOf, extensionFor, fileNameFor, saveFile, startRecording, type Recording } from './recorder'

interface Active {
  recording: Recording
  releaseAudio: (() => void) | null
}

const active = new Map<string, Active>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((fn) => fn())

export function isRecordingOutput(id: string): boolean {
  return active.has(id)
}

export function outputRecordingStartedAt(id: string): number | null {
  return active.get(id)?.recording.startedAt ?? null
}

export function onOutputRecordingChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Start recording output `id` (its surface at `fps`, plus the master sound when audio is on). */
export function startOutputRecording(id: string, fps = 30): void {
  if (active.has(id)) return
  const audio = audioStreamOf()
  try {
    const recording = startRecording({ canvas: getOutputSurface(id).canvas, fps, audio: audio?.stream ?? null, bitsPerSecond: 8_000_000 })
    active.set(id, { recording, releaseAudio: audio?.release ?? null })
  } catch (err) {
    audio?.release()
    throw err
  }
  notify()
}

/** Stop recording output `id` and save the file. Resolves the file name, or null if it wasn't recording. */
export async function stopOutputRecording(id: string): Promise<string | null> {
  const a = active.get(id)
  if (!a) return null
  active.delete(id)
  notify()
  try {
    const blob = await a.recording.stop()
    const name = fileNameFor('latch-{date}-{time}', extensionFor(blob.type || a.recording.mimeType))
    saveFile(blob, name)
    return name
  } finally {
    a.releaseAudio?.()
  }
}

// Finish (and save) on Stop, and when the output node is deleted.
defineLifecycle({
  label: 'output-recording',
  disposeAll: () => {
    for (const id of [...active.keys()]) void stopOutputRecording(id)
  },
  gc: (valid) => {
    for (const id of [...active.keys()]) if (!valid.has(id)) void stopOutputRecording(id)
  },
})
