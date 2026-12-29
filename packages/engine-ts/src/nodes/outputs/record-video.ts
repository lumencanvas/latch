import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { TRIGGER } from '@/engine/trigger'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { recordVideoFrame, recordVideoState } from '@/services/capture/videoTakes'
import { resolveEffectSource } from '../../shared/visual/shared'
import declaration from '@/registry/outputs/record-video/node'

/** The wired texture copied to a canvas of the node's; null without one. */
function wiredCanvas(ctx: ExecutionContext): HTMLCanvasElement | null {
  const wired = ctx.inputs.get('texture')
  if (!wired) return null
  const canvas = recordVideoState.get(ctx.nodeId)?.canvas ?? null
  const src = resolveEffectSource(ctx.nodeId, getThreeShaderRenderer(), wired)
  if (!src) return canvas
  const own = canvas ?? document.createElement('canvas')
  getThreeShaderRenderer().blitToCanvas(src.tex, own)
  return own
}

const executor = (ctx: ExecutionContext) => {
  const t = recordVideoFrame(ctx.nodeId, {
    canvas: wiredCanvas(ctx),
    record: ctx.trig('record'),
    stop: ctx.trig('stop'),
    audio: (ctx.inputs.get('audio') as Tone.ToneAudioNode | undefined) ?? null,
    now: ctx,
    controls: ctx.controls,
  })
  return new Map<string, unknown>([
    ['recording', t.recording],
    ['seconds', t.seconds],
    ['file', t.file],
    ['take', t.take],
    ['done', t.done ? TRIGGER : 0],
    ['status', t.status],
  ])
}

export default defineNode({ ...declaration, executor })
