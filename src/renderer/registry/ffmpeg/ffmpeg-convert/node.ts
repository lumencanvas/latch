import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { engineStatus, runJob, toBytes, useEngine } from '@/services/media/ffmpeg'
import { extOf, ffmpegOutputs, runFfmpegNode } from '../shared'
import { convertArgs, PRESETS, type Preset } from './logic'

export const FFMPEG_OUTPUTS: NodeDefinition['outputs'] = [
  { id: 'file', type: 'data', label: 'File', description: 'The result (a Blob): into Save File, or another FFmpeg node' },
  { id: 'url', type: 'string', label: 'URL', description: 'The result for Video Player, Audio Player or image nodes' },
  { id: 'progress', type: 'number', label: 'Progress', description: '0–1' },
  { id: 'busy', type: 'boolean', label: 'Working' },
  { id: 'done', type: 'trigger', label: 'Done' },
  { id: 'status', type: 'string', label: 'Status' },
  { id: 'error', type: 'string', label: 'Error' },
]

export const FFMPEG_INPUTS: NodeDefinition['inputs'] = [
  { id: 'source', type: 'any', label: 'Source', description: 'A file (Open File, Record Video\'s Last take) or a URL' },
  { id: 'run', type: 'trigger', label: 'Run', description: 'Run now (with Auto on it also runs when Source changes)' },
]

const definition: NodeDefinition = {
  id: 'ffmpeg-convert',
  name: 'FFmpeg Convert',
  version: '1.0.0',
  category: 'ffmpeg',
  description: 'Converts video and audio: WebM to MP4, any video to GIF, or the sound out as MP3 or WAV.',
  icon: 'file-video',
  platforms: ['web', 'electron'],
  inputs: FFMPEG_INPUTS,
  outputs: FFMPEG_OUTPUTS,
  controls: [
    { id: 'preset', type: 'select', label: 'Convert to', default: 'mp4', props: { options: Object.entries(PRESETS).map(([value, p]) => ({ value, label: p.label })) } },
    { id: 'width', type: 'number', label: 'Width (px)', default: 0, description: '0 keeps the size (GIF: 480)', props: { min: 0, max: 3840, step: 2 } },
    { id: 'fps', type: 'number', label: 'Frame rate', default: 0, description: '0 keeps it (GIF: 12)', props: { min: 0, max: 60, step: 1 } },
    { id: 'auto', type: 'toggle', label: 'Run when Source changes', default: true },
  ],
  tags: ['ffmpeg', 'convert', 'transcode', 'mp4', 'webm', 'gif', 'mp3', 'wav', 'h264', 'export', 'video', 'audio'],
  info: {
    overview:
      'Converts a video or sound file with FFmpeg, right in the browser or desktop app: Record Video\'s WebM into an MP4 that plays everywhere, any clip into an animated GIF (with a proper palette), or just the sound as MP3 or WAV. The first FFmpeg node to run downloads FFmpeg (about 31 MB, once; it is kept for next time). Long or large videos take a while: Progress shows how far it is.',
    tips: [
      'Record Video\'s Last take into Source and File into Save File gives you an MP4 of your piece.',
      'Width 480 and Frame rate 12 make a GIF small enough to share.',
      'MP3 pulls the soundtrack out of a video.',
    ],
    pairsWith: ['record-video', 'file-open', 'file-save', 'video-player', 'ffmpeg-trim'],
  },
}

const executor = (ctx: ExecutionContext) => {
  useEngine(ctx.nodeId)
  const preset = (ctx.str('preset', 'mp4') in PRESETS ? ctx.str('preset', 'mp4') : 'mp4') as Preset
  const width = ctx.num('width', 0)
  const fps = ctx.num('fps', 0)
  const s = runFfmpegNode(ctx, async (src, progress) => {
    const ext = PRESETS[preset].ext
    const input = `in.${extOf(src)}`
    const output = `out.${ext}`
    const result = await runJob([{ name: input, data: await toBytes(src) }], convertArgs(preset, input, output, width, fps), output, progress)
    return { result, ext }
  })
  const st = engineStatus()
  return new Map<string, unknown>(ffmpegOutputs(s, st.state, st.progress))
}

export default defineNode({ definition, executor })
