import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { getOrCreateNode, connectEffectInput } from '../../shared/audio/shared'
import { setParam } from '@/services/audio/params'
import declaration from '@/registry/audio/audio-compressor/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  const threshold = (ctx.inputs.get('threshold') as number) ?? (ctx.controls.get('threshold') as number) ?? -24
  const ratio = Math.min(20, Math.max(1, ctx.num('ratio', 4) || 1))
  const attack = (ctx.controls.get('attack') as number) ?? 0.003
  const release = (ctx.controls.get('release') as number) ?? 0.25
  const knee = (ctx.controls.get('knee') as number) ?? 30

  const outputs = new Map<string, unknown>()
  if (!audio) {
    outputs.set('audio', null)
    outputs.set('reduction', 0)
    return outputs
  }

  const comp = getOrCreateNode(
    ctx.nodeId,
    () => new Tone.Compressor({ threshold, ratio, attack, release, knee })
  ) as Tone.Compressor
  setParam(comp.threshold, threshold)
  setParam(comp.ratio, ratio)
  setParam(comp.attack, attack)
  setParam(comp.release, release)
  setParam(comp.knee, knee)
  connectEffectInput(ctx.nodeId, audio, comp)

  outputs.set('audio', comp)
  outputs.set('reduction', comp.reduction)
  return outputs
}

export default defineNode({ ...declaration, executor })
