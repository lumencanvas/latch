import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { engineStatus, parseProbe, useEngine } from '@/services/media/ffmpeg'
import { extOf, ffmpegOutputs, runFfmpegNode } from '../../shared/ffmpeg/shared'
import declaration from '@/registry/ffmpeg/ffmpeg-probe/node'

const executor = (ctx: ExecutionContext) => {
  useEngine(ctx.nodeId)
  const s = runFfmpegNode(ctx, 'probe', (src) => {
    const input = `in.${extOf(src)}`
    // FFmpeg describes its input before complaining that no output was given: read the log.
    return {
      input,
      output: null,
      args: ['-hide_banner', '-i', input],
      info: (log) => {
        const info = parseProbe(log)
        if (!info.duration && !info.video && !info.audio) throw new Error('not a video or sound file FFmpeg can read')
        return info
      },
    }
  })
  const st = engineStatus()
  const out = new Map<string, unknown>(ffmpegOutputs(s, st.state, st.progress))
  const i = s.info ?? {}
  for (const k of ['duration', 'width', 'height', 'fps']) out.set(k, (i[k] as number) ?? 0)
  for (const k of ['video', 'audio']) out.set(k, (i[k] as string) ?? '')
  for (const k of ['file', 'url', 'progress', 'busy']) out.delete(k)
  return out
}

export default defineNode({ ...declaration, executor })
