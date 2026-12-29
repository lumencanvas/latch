import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { audioNodes, getOrCreateNode } from '../../shared/audio/shared'
import { setParam } from '@/services/audio/params'
import declaration from '@/registry/audio/reverb/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  const decay = (ctx.controls.get('decay') as number) ?? 1.5
  const wet = Math.min(1, Math.max(0, ctx.num('wet', 0.5) || 0))
  const preDelay = (ctx.controls.get('preDelay') as number) ?? 0.01

  if (!audio) {
    const outputs = new Map<string, unknown>()
    outputs.set('audio', null)
    return outputs
  }

  // Get or create reverb
  const reverb = getOrCreateNode(ctx.nodeId, () => {
    return new Tone.Reverb({
      decay,
      wet,
      preDelay,
    })
  }) as Tone.Reverb

  // Update parameters. IMPORTANT: `decay` and `preDelay` are Tone.Reverb SETTERS that each call
  // generate() — building a fresh OfflineContext and rendering a seconds-long impulse response.
  // Assigning them every frame triggered ~120 IR renders/sec (heavy CPU + audible glitches as the
  // convolver buffer is continuously swapped). Only assign on an actual change. `wet` goes through
  // setParam (also change-only).
  if (reverb.decay !== decay) reverb.decay = decay
  if (reverb.preDelay !== preDelay) reverb.preDelay = preDelay
  setParam(reverb.wet, wet)

  // Connect input
  const prevInput = audioNodes.get(`${ctx.nodeId}_input`)
  if (prevInput !== audio) {
    if (prevInput) {
      prevInput.disconnect(reverb)
    }
    audio.connect(reverb)
    audioNodes.set(`${ctx.nodeId}_input`, audio)
  }

  const outputs = new Map<string, unknown>()
  outputs.set('audio', reverb)
  return outputs
}

export default defineNode({ ...declaration, executor })
