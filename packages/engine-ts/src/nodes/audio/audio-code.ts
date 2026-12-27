import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { CODE_DISABLED_MESSAGE } from '../../executors/code'
import { CODE_DISABLED_KEY } from '@/services/security/flowTrust'
import { AUDIO_CODE_PARAMS, createAudioCode, type AudioCodeVoice } from '@/services/audio/audioCode'
import declaration, { AUDIO_CODE_STARTER } from '@/registry/audio/audio-code/node'

interface AudioCodeState {
  voice: AudioCodeVoice | null
  starting: boolean
  error: string | null
  retryAt: number
  /** The code the processor has (null: none sent yet). */
  sent: string | null
}

/** Per node: its worklet processor, freed on Stop and delete. */
export const audioCodeState = defineNodeState<AudioCodeState>({
  label: 'audio-code',
  dispose: (s) => {
    s.voice?.dispose()
    s.voice = null
  },
})

const executor = (ctx: ExecutionContext) => {
  const s = audioCodeState.getOrCreate(ctx.nodeId, () => ({ voice: null, starting: false, error: null, retryAt: 0, sent: null }))
  const disabled = ctx.controls.has(CODE_DISABLED_KEY) // fails closed: only "Enable code" removes it
  if (!s.voice && !s.starting && performance.now() >= s.retryAt) {
    s.starting = true
    createAudioCode().then(
      (v) => {
        s.starting = false
        if (audioCodeState.get(ctx.nodeId) !== s) v.dispose()
        else {
          s.voice = v
          s.error = null
        }
      },
      () => {
        s.starting = false
        s.error = "audio hasn't started: play something first"
        s.retryAt = performance.now() + 2000
      },
    )
  }
  const v = s.voice
  if (v) {
    // A disabled node (imported from a file, not yet reviewed) never sends its code to run.
    const code = disabled ? '' : ctx.str('code', AUDIO_CODE_STARTER)
    if (code !== s.sent) {
      s.sent = code
      v.setCode(code)
    }
    v.setInput(ctx.inputs.get('audio'))
    for (const p of AUDIO_CODE_PARAMS) v.setParam(p, ctx.num(p, 0))
  }
  return new Map<string, unknown>([
    ['audio', v?.output ?? null],
    ['error', disabled ? CODE_DISABLED_MESSAGE : (v?.error() ?? s.error ?? '')],
  ])
}

export default defineNode({ ...declaration, executor })
