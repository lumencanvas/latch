import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { engineStatus, parseProbe, runJob, toBytes, useEngine } from '@/services/media/ffmpeg'
import { extOf, ffmpegOutputs, runFfmpegNode } from '../shared'
import { FFMPEG_INPUTS } from '../ffmpeg-convert/node'

const definition: NodeDefinition = {
  id: 'ffmpeg-probe',
  name: 'FFmpeg Probe',
  version: '1.0.0',
  category: 'ffmpeg',
  description: 'Tells you what a video or sound file is: length, size, frame rate and codecs.',
  icon: 'file-search',
  platforms: ['web', 'electron'],
  inputs: FFMPEG_INPUTS,
  outputs: [
    { id: 'duration', type: 'number', label: 'Duration (s)' },
    { id: 'width', type: 'number', label: 'Width' },
    { id: 'height', type: 'number', label: 'Height' },
    { id: 'fps', type: 'number', label: 'Frame rate' },
    { id: 'video', type: 'string', label: 'Video codec' },
    { id: 'audio', type: 'string', label: 'Audio codec' },
    { id: 'done', type: 'trigger', label: 'Done' },
    { id: 'status', type: 'string', label: 'Status' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'auto', type: 'toggle', label: 'Run when Source changes', default: true },
  ],
  tags: ['ffmpeg', 'probe', 'ffprobe', 'duration', 'codec', 'metadata', 'info', 'video', 'audio'],
  info: {
    overview:
      'Reads a video or sound file\'s description with FFmpeg: how long it is, its size and frame rate, and which codecs it uses. Handy before trimming (Duration sets the end) or to check what a recording produced.',
    tips: [
      'Duration into FFmpeg Trim\'s End (minus a few seconds) cuts the tail off.',
      'Check Video codec before converting: an MP4 that is already H.264 may not need it.',
    ],
    pairsWith: ['ffmpeg-trim', 'ffmpeg-convert', 'file-open', 'record-video'],
  },
}

const executor = (ctx: ExecutionContext) => {
  useEngine(ctx.nodeId)
  const s = runFfmpegNode(ctx, async (src) => {
    const input = `in.${extOf(src)}`
    // FFmpeg describes its input before complaining that no output was given: read the log.
    const result = await runJob([{ name: input, data: await toBytes(src) }], ['-hide_banner', '-i', input], null)
    const info = parseProbe(result.log)
    if (!info.duration && !info.video && !info.audio) throw new Error('not a video or sound file FFmpeg can read')
    return { info }
  })
  const st = engineStatus()
  const out = new Map<string, unknown>(ffmpegOutputs(s, st.state, st.progress))
  const i = s.info ?? {}
  for (const k of ['duration', 'width', 'height', 'fps']) out.set(k, (i[k] as number) ?? 0)
  for (const k of ['video', 'audio']) out.set(k, (i[k] as string) ?? '')
  for (const k of ['file', 'url', 'progress', 'busy']) out.delete(k)
  return out
}

export default defineNode({ definition, executor })
