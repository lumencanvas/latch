import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { engineStatus, useEngine } from '@/services/media/ffmpeg'
import { extOf, ffmpegOutputs, runFfmpegNode } from '../shared'
import { FFMPEG_INPUTS, FFMPEG_OUTPUTS } from '../ffmpeg-convert/node'

/** At most this many frames from one run (each is kept in memory as an image). */
export const MAX_FRAMES = 1000

/** FFmpeg arguments to pull frames out of a video (pure, for tests). */
export function extractArgs(input: string, start: number, fps: number, width: number, max: number, format: 'png' | 'jpg'): string[] {
  const filters = [`fps=${fps > 0 ? fps : 1}`]
  if (width > 0) filters.push(`scale=${Math.round(width)}:-2`)
  return [
    ...(start > 0 ? ['-ss', String(start)] : []),
    '-i', input,
    '-vf', filters.join(','),
    '-frames:v', String(Math.max(1, Math.min(MAX_FRAMES, Math.round(max)))),
    ...(format === 'jpg' ? ['-q:v', '3'] : []),
    `f%05d.${format}`,
  ]
}

const definition: NodeDefinition = {
  id: 'ffmpeg-extract-frames',
  name: 'FFmpeg Extract Frames',
  version: '1.0.0',
  category: 'ffmpeg',
  description: 'Pulls still frames out of a video: a list of images, and a zip of them.',
  icon: 'images',
  platforms: ['web', 'electron'],
  inputs: FFMPEG_INPUTS,
  outputs: [
    { id: 'frames', type: 'array', label: 'Frames', description: 'One image URL per frame, in order: Array Get → Image Loader shows one' },
    { id: 'count', type: 'number', label: 'Count' },
    ...FFMPEG_OUTPUTS!.map((o) => (o.id === 'file' ? { ...o, description: 'A zip of the frames, for Save File' } : o.id === 'url' ? { ...o, description: 'The zip of the frames' } : o)),
  ],
  controls: [
    { id: 'fps', type: 'number', label: 'Frames per Second', default: 1, description: 'How many frames to take for each second of video', props: { min: 0.01, max: 60, step: 0.1 } },
    { id: 'start', type: 'number', label: 'Start (s)', default: 0, props: { min: 0, step: 0.1 } },
    { id: 'max', type: 'number', label: 'Most Frames', default: 100, description: `Stops after this many (up to ${MAX_FRAMES})`, props: { min: 1, max: MAX_FRAMES, step: 1 } },
    { id: 'width', type: 'number', label: 'Width (px)', default: 0, description: '0 keeps the size', props: { min: 0, max: 3840, step: 2 } },
    {
      id: 'format', type: 'select', label: 'Format', default: 'png', description: 'PNG is lossless; JPEG is far smaller',
      props: { options: [{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPEG' }] },
    },
    { id: 'auto', type: 'toggle', label: 'Run When Source Changes', default: true },
  ],
  tags: ['ffmpeg', 'frames', 'extract', 'stills', 'thumbnail', 'images', 'png', 'jpeg', 'video', 'contact sheet'],
  info: {
    overview:
      'Takes still images out of a video with FFmpeg: Frames per Second of them, from Start, up to Most Frames. Frames is a list of image URLs in order (Array Get picks one for Image Loader); File is a zip of them all, for Save File. One frame per second of a minute-long clip is 60 images; a thumbnail is Most Frames 1.',
    tips: [
      'Most Frames 1 and Start where you like makes a thumbnail.',
      'An LFO or Counter into Array Get\'s index flips through the frames: a stop-motion loop.',
      'Frames to Video puts a list of frames back together.',
    ],
    pairsWith: ['array-get', 'image-loader', 'file-save', 'ffmpeg-frames-to-video', 'record-video'],
  },
}

const executor = (ctx: ExecutionContext) => {
  useEngine(ctx.nodeId)
  const fps = ctx.num('fps', 1)
  const start = ctx.num('start', 0)
  const max = ctx.num('max', 100)
  const width = ctx.num('width', 0)
  const format = ctx.str('format', 'png') === 'jpg' ? 'jpg' : 'png'
  const s = runFfmpegNode(ctx, `${fps}|${start}|${max}|${width}|${format}`, (src) => {
    const input = `in.${extOf(src)}`
    return { input, output: new RegExp(`^f\\d{5}\\.${format}$`), ext: format, args: extractArgs(input, start, fps, width, max, format) }
  })
  const st = engineStatus()
  const out = new Map<string, unknown>(ffmpegOutputs(s, st.state, st.progress))
  out.set('frames', s.frames?.urls ?? [])
  out.set('count', s.frames?.urls.length ?? 0)
  return out
}

export default defineNode({ definition, executor })
