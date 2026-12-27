import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { getOrCreateNode, connectEffectInput } from '../../shared/audio/shared'
import { setParam } from '@/services/audio/params'
import declaration from '@/registry/audio/audio-bitcrusher/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  const bits = (ctx.inputs.get('bits') as number) ?? (ctx.controls.get('bits') as number) ?? 4
  const wet = Math.min(1, Math.max(0, ctx.num('wet', 1) || 0))

  const outputs = new Map<string, unknown>()
  if (!audio) {
    outputs.set('audio', null)
    return outputs
  }

  const crusher = getOrCreateNode(
    ctx.nodeId,
    () => new Tone.BitCrusher({ bits })
  ) as Tone.BitCrusher
  setParam(crusher.bits, bits)
  setParam(crusher.wet, wet)
  connectEffectInput(ctx.nodeId, audio, crusher)

  outputs.set('audio', crusher)
  return outputs
}

export default defineNode({ ...declaration, executor })
