import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { audioNodes, getOrCreateNode } from '../../shared/audio/shared'
import { setParam } from '@/services/audio/params'
import declaration from '@/registry/audio/audio-delay/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const audio = ctx.inputs.get('audio') as Tone.ToneAudioNode | null
  const delayTime = (ctx.inputs.get('time') as number) ?? (ctx.controls.get('time') as number) ?? 0.25
  // Wired values (an LFO's −1…1, say) are clamped: feedback at 1 or more never dies away.
  const feedback = Math.min(0.95, Math.max(0, ctx.num('feedback', 0.5) || 0))
  const wet = Math.min(1, Math.max(0, ctx.num('wet', 0.5) || 0))

  if (!audio) {
    const outputs = new Map<string, unknown>()
    outputs.set('audio', null)
    return outputs
  }

  // Get or create delay
  const delay = getOrCreateNode(ctx.nodeId, () => {
    return new Tone.FeedbackDelay({
      delayTime,
      feedback,
      wet,
    })
  }) as Tone.FeedbackDelay

  // Update parameters
  setParam(delay.delayTime, delayTime)
  setParam(delay.feedback, feedback)
  setParam(delay.wet, wet)

  // Connect input
  const prevInput = audioNodes.get(`${ctx.nodeId}_input`)
  if (prevInput !== audio) {
    if (prevInput) {
      prevInput.disconnect(delay)
    }
    audio.connect(delay)
    audioNodes.set(`${ctx.nodeId}_input`, audio)
  }

  const outputs = new Map<string, unknown>()
  outputs.set('audio', delay)
  return outputs
}

export default defineNode({ ...declaration, executor })
