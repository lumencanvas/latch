import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import * as Tone from 'tone'
import { audioManager } from '@/services/audio/AudioManager'
import { getOrCreateNode } from '../../shared/audio/shared'
import declaration from '@/registry/inputs/audio-input/node'

// Last failed microphone request (ms). Permission is page-global, so one shared throttle:
// a denied/dismissed prompt used to re-call getUserMedia on EVERY frame (re-prompting or
// rejecting ~60×/s). Retry at most every MIC_RETRY_MS.
let micFailedAt = 0
const MIC_RETRY_MS = 3000

const executor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const enabled = (ctx.controls.get('enabled') as boolean) ?? true

  if (!enabled) {
    const outputs = new Map<string, unknown>()
    outputs.set('audio', null)
    outputs.set('level', -Infinity)
    return outputs
  }

  // Ensure microphone is available
  if (!audioManager.hasMicrophone) {
    try {
      if (Date.now() - micFailedAt < MIC_RETRY_MS) throw new Error('throttled')
      await audioManager.requestMicrophoneAccess()
    } catch {
      if (!audioManager.hasMicrophone && Date.now() - micFailedAt >= MIC_RETRY_MS) micFailedAt = Date.now()
      const outputs = new Map<string, unknown>()
      outputs.set('audio', null)
      outputs.set('level', -Infinity)
      outputs.set('_error', 'Microphone access denied')
      return outputs
    }
  }

  const mic = audioManager.microphoneSource
  if (!mic) {
    const outputs = new Map<string, unknown>()
    outputs.set('audio', null)
    outputs.set('level', -Infinity)
    return outputs
  }

  // Get or create meter for this node
  const meter = getOrCreateNode(`${ctx.nodeId}_meter`, () => {
    const m = new Tone.Meter()
    mic.connect(m)
    return m
  })

  const level = meter.getValue()
  const normalizedLevel = typeof level === 'number' ? level : level[0]

  const outputs = new Map<string, unknown>()
  outputs.set('audio', mic)
  outputs.set('level', normalizedLevel)
  return outputs
}

export default defineNode({ ...declaration, executor })
