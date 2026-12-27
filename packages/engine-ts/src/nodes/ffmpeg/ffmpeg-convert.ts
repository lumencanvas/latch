import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { engineStatus, useEngine } from '@/services/media/ffmpeg'
import { extOf, ffmpegOutputs, runFfmpegNode } from '../../shared/ffmpeg/shared'
import { convertArgs, PRESETS, type Preset } from '@/registry/ffmpeg/ffmpeg-convert/logic'
import declaration from '@/registry/ffmpeg/ffmpeg-convert/node'

const executor = (ctx: ExecutionContext) => {
  useEngine(ctx.nodeId)
  const preset = (ctx.str('preset', 'mp4') in PRESETS ? ctx.str('preset', 'mp4') : 'mp4') as Preset
  const width = ctx.num('width', 0)
  const fps = ctx.num('fps', 0)
  const s = runFfmpegNode(ctx, `${preset}|${width}|${fps}`, (src) => {
    const ext = PRESETS[preset].ext
    const input = `in.${extOf(src)}`
    const output = `out.${ext}`
    return { input, output, ext, args: convertArgs(preset, input, output, width, fps) }
  })
  const st = engineStatus()
  return new Map<string, unknown>(ffmpegOutputs(s, st.state, st.progress))
}

export default defineNode({ ...declaration, executor })
