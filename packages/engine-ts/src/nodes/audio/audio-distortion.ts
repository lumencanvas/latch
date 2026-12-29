import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { getOrCreateNode, connectEffectInput } from '../../shared/audio/shared'
import { setParam, setProp } from '@/services/audio/params'
import declaration from '@/registry/audio/audio-distortion/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  const amount = (ctx.inputs.get('amount') as number) ?? (ctx.controls.get('amount') as number) ?? 0.4
  const wet = Math.min(1, Math.max(0, ctx.num('wet', 1) || 0))

  const outputs = new Map<string, unknown>()
  if (!audio) {
    outputs.set('audio', null)
    return outputs
  }

  const dist = getOrCreateNode(
    ctx.nodeId,
    () => new Tone.Distortion({ distortion: amount, wet })
  ) as Tone.Distortion
  // `distortion` is a setter that rebuilds the WaveShaper curve — only on change.
  setProp(dist, 'distortion', amount)
  setParam(dist.wet, wet)
  connectEffectInput(ctx.nodeId, audio, dist)

  outputs.set('audio', dist)
  return outputs
}

export default defineNode({ ...declaration, executor })
