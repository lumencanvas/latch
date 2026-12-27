import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { engineStatus, useEngine } from '@/services/media/ffmpeg'
import { extOf, ffmpegOutputs, runFfmpegNode } from '../../shared/ffmpeg/shared'
import declaration, { MAX_FRAMES } from '@/registry/ffmpeg/ffmpeg-extract-frames/node'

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

export default defineNode({ ...declaration, executor })
