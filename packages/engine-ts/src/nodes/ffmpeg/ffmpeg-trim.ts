import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { engineStatus, useEngine } from '@/services/media/ffmpeg'
import { extOf, ffmpegOutputs, runFfmpegNode } from '../../shared/ffmpeg/shared'
import declaration from '@/registry/ffmpeg/ffmpeg-trim/node'

/** FFmpeg arguments for a trim (pure, for tests). `end` 0 = to the end. Fast cuts copy the streams. */
export function trimArgs(input: string, output: string, start: number, end: number, exact: boolean): string[] {
  const from = Math.max(0, start)
  const to = end > from ? ['-to', String(end)] : []
  return exact
    ? ['-i', input, '-ss', String(from), ...to, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', output]
    : ['-ss', String(from), ...to, '-i', input, '-c', 'copy', '-avoid_negative_ts', 'make_zero', output]
}

const executor = (ctx: ExecutionContext) => {
  useEngine(ctx.nodeId)
  const start = ctx.num('start', 0)
  const end = ctx.num('end', 0)
  const exact = ctx.bool('exact', false)
  const s = runFfmpegNode(ctx, `${start}|${end}|${exact}`, (src) => {
    const inExt = extOf(src)
    // A stream-copy cut keeps the source's format; unknown sources and exact cuts become MP4.
    const ext = exact || inExt === 'bin' ? 'mp4' : inExt
    const input = `in.${inExt}`
    const output = `out.${ext}`
    return { input, output, ext, args: trimArgs(input, output, start, end, exact) }
  })
  const st = engineStatus()
  return new Map<string, unknown>(ffmpegOutputs(s, st.state, st.progress))
}

export default defineNode({ ...declaration, executor })
