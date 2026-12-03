import { markRaw } from 'vue'
import type * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { CODE_DISABLED_MESSAGE } from '@/engine/executors/code'
import { CODE_DISABLED_KEY } from '@/services/security/flowTrust'
import { AUDIO_CODE_PARAMS, createAudioCode, type AudioCodeVoice } from '@/services/audio/audioCode'
import AudioCodeNode from './AudioCodeNode.vue'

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

export const AUDIO_CODE_STARTER = `// Runs for every block of 128 samples, in the audio thread.
// input, output: [left, right] arrays of samples (-1 to 1).
// params: p1–p4 (the node's inputs), sampleRate, time, frame,
//         state (an object kept between blocks, for filters and phases).
function process(input, output, params) {
  const drive = 1 + params.p1 * 20
  for (let ch = 0; ch < output.length; ch++) {
    for (let i = 0; i < output[ch].length; i++) {
      output[ch][i] = Math.tanh(input[ch][i] * drive) * 0.8
    }
  }
}`

const definition: NodeDefinition = {
  id: 'audio-code',
  name: 'Audio Code',
  version: '1.0.0',
  category: 'audio',
  alsoIn: ['code'],
  description: 'Write your own audio effect or sound generator in JavaScript, running sample by sample.',
  icon: 'audio-waveform',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    ...AUDIO_CODE_PARAMS.map((id) => ({ id, type: 'number' as const, label: id.toUpperCase() })),
  ],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'code', type: 'code', label: 'Code', default: AUDIO_CODE_STARTER, props: { language: 'javascript' } },
    ...AUDIO_CODE_PARAMS.map((id) => ({ id, type: 'number' as const, label: id.toUpperCase(), default: 0, props: { step: 0.01 } })),
  ],
  component: markRaw(AudioCodeNode),
  tags: ['audio code', 'audioworklet', 'dsp', 'gen~', 'custom effect', 'javascript', 'synthesis', 'code', 'waveshaper', 'filter'],
  info: {
    overview:
      'Your own DSP in JavaScript. Define process(input, output, params): it runs on every block of 128 samples in the audio thread, with the incoming sound in input, the result written to output, and P1–P4 (wired numbers or the controls) in params. Keep values between blocks in params.state, for filters, phases and delays. A mistake shows in Error and silences the node until you fix it; output is limited to ±1 so a bug can\'t blast your speakers. Like the Function node, it runs code: a flow imported from a file asks before its code runs.',
    tips: [
      'No input wired? Generate sound: a sine is output[ch][i] = Math.sin(2 * Math.PI * 220 * (params.frame + i) / params.sampleRate).',
      'A one-pole lowpass: state.y = (state.y ?? 0) + params.p1 * (x - state.y).',
      'Keep it fast: it runs about 375 times a second, and a slow loop glitches all audio.',
    ],
    pairsWith: ['audio-input', 'oscillator', 'audio-output', 'slider', 'lfo'],
  },
}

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
    v.setInput((ctx.inputs.get('audio') as Tone.ToneAudioNode | null | undefined) ?? null)
    for (const p of AUDIO_CODE_PARAMS) v.setParam(p, ctx.num(p, 0))
  }
  return new Map<string, unknown>([
    ['audio', v?.output ?? null],
    ['error', disabled ? CODE_DISABLED_MESSAGE : (v?.error() ?? s.error ?? '')],
  ])
}

export default defineNode({ definition, executor })
