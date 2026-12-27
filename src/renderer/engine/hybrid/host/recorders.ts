/**
 * Record Video's and Record Audio's takes, for the Rust nodes: the app's capture services hold
 * them, started and stopped with the nodes' buttons whether the flow plays or not.
 */
import type * as Tone from 'tone'
import { recordAudioFrame } from '@/services/capture/audioTakes'
import { recordVideoFrame } from '@/services/capture/videoTakes'
import type { TakeNow } from '@/services/capture/takes'

/** The controls Record Video reads a frame with, by their ids. */
interface VideoControls {
  fps: number
  format: string
  sound: boolean
  quality: number
  filename: string
  autoDownload: boolean
}

interface TakeFrame {
  record: boolean
  stop: boolean
  audio?: Tone.ToneAudioNode | null
  controls: Map<string, unknown>
}

export class RecordersHost {
  audio(node: string, { record, stop, audio, controls }: TakeFrame): TakeNow {
    return recordAudioFrame(node, { record, stop, audio: audio ?? null, controls })
  }

  video(node: string, { record, stop, audio, controls }: TakeFrame, canvas: HTMLCanvasElement | undefined, now: VideoControls): TakeNow {
    // The core has read each already, its default filled in.
    const read = <T>(k: string): T => now[k as keyof VideoControls] as T
    return recordVideoFrame(node, { record, stop, audio: audio ?? null, controls, canvas: canvas ?? null, now: { num: read, str: read, bool: read } })
  }
}
