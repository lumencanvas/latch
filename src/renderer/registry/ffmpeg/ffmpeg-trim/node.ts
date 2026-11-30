import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { engineStatus, runJob, toBytes, useEngine } from '@/services/media/ffmpeg'
import { extOf, ffmpegOutputs, runFfmpegNode } from '../shared'
import { FFMPEG_INPUTS, FFMPEG_OUTPUTS } from '../ffmpeg-convert/node'

/** FFmpeg arguments for a trim (pure, for tests). `end` 0 = to the end. Fast cuts copy the streams. */
export function trimArgs(input: string, output: string, start: number, end: number, exact: boolean): string[] {
  const from = Math.max(0, start)
  const to = end > from ? ['-to', String(end)] : []
  return exact
    ? ['-i', input, '-ss', String(from), ...to, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', output]
    : ['-ss', String(from), ...to, '-i', input, '-c', 'copy', '-avoid_negative_ts', 'make_zero', output]
}

const definition: NodeDefinition = {
  id: 'ffmpeg-trim',
  name: 'FFmpeg Trim',
  version: '1.0.0',
  category: 'ffmpeg',
  description: 'Cuts a video or sound file down to a start and end time.',
  icon: 'scissors',
  platforms: ['web', 'electron'],
  inputs: FFMPEG_INPUTS,
  outputs: FFMPEG_OUTPUTS,
  controls: [
    { id: 'start', type: 'number', label: 'Start (s)', default: 0, props: { min: 0, step: 0.1 } },
    { id: 'end', type: 'number', label: 'End (s)', default: 0, description: '0 = to the end', props: { min: 0, step: 0.1 } },
    { id: 'exact', type: 'toggle', label: 'Exact cut', default: false, description: 'Re-encode for a frame-exact start (slower); off cuts instantly at the nearest keyframe' },
    { id: 'auto', type: 'toggle', label: 'Run when Source changes', default: true },
  ],
  tags: ['ffmpeg', 'trim', 'cut', 'clip', 'video', 'audio', 'edit'],
  info: {
    overview:
      'Cuts a clip down to the part between Start and End. By default it copies the video and sound without re-encoding, which is instant but starts at the nearest keyframe; turn on Exact cut for a frame-exact start (re-encoded, slower). The result keeps the source\'s format.',
    tips: [
      'Trim a long recording, then Convert it to a GIF.',
      'Exact cut matters for short clips: keyframes can be a few seconds apart.',
    ],
    pairsWith: ['ffmpeg-convert', 'record-video', 'file-open', 'file-save'],
  },
}

const executor = (ctx: ExecutionContext) => {
  useEngine(ctx.nodeId)
  const start = ctx.num('start', 0)
  const end = ctx.num('end', 0)
  const exact = ctx.bool('exact', false)
  const s = runFfmpegNode(ctx, async (src, progress) => {
    const ext = extOf(src) === 'bin' ? 'mp4' : extOf(src)
    const outExt = exact ? 'mp4' : ext
    const input = `in.${ext}`
    const output = `out.${outExt}`
    const result = await runJob([{ name: input, data: await toBytes(src) }], trimArgs(input, output, start, end, exact), output, progress)
    return { result, ext: outExt }
  })
  const st = engineStatus()
  return new Map<string, unknown>(ffmpegOutputs(s, st.state, st.progress))
}

export default defineNode({ definition, executor })
