import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { aiInference } from '@/services/ai/AIInference'
import { reportModelNeed, clearModelNeed } from '@/services/ai/modelNeeds'
import { pendingOperations, getCached, setCached, triggerFired, getSTTState, isToneAudioNode, isNodeDisposed } from '../shared'
import { defineNodeState } from '@/engine/nodeState'
import { newVoiceState, voiceStep, type Detector, type VoiceState } from './voice'

let voiceStreams = 0
/** Voice mode's detector per node; its Silero state in the AI worker goes with it (Stop, delete). */
export const voiceStates = defineNodeState<VoiceState>({
  label: 'stt-voice',
  dispose: (st) => {
    st.released = true
    aiInference.releaseVad(st.key)
  },
})
/** Speaking last frame, for Speech Start in the other modes. */
const wasSpeaking = defineNodeState<boolean>({ label: 'stt-was-speaking' })

const definition: NodeDefinition = {
  id: 'speech-recognition',
  name: 'Speech to Text',
  version: '2.0.0',
  category: 'ai',
  description: 'Transcribe audio to text (Whisper or Moonshine) on a trigger, continuously, or as people speak, with barge-in',
  icon: 'mic',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'trigger', type: 'trigger', label: 'Transcribe' },
    { id: 'talking', type: 'boolean', label: 'Talking', feedback: true, description: "Wire a voice's Speaking here: while on, only clear speech counts, and it fires Barge In. It reads the voice a frame late, so the voice can be one this node stops" },
  ],
  outputs: [
    { id: 'text', type: 'string', label: 'Transcribed Text' },
    { id: 'partial', type: 'string', label: 'Partial Text' },
    { id: 'speaking', type: 'boolean', label: 'Speaking' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'error', type: 'string', label: 'Error' },
    { id: 'speechStart', type: 'trigger', label: 'Speech Start' },
    { id: 'bargeIn', type: 'trigger', label: 'Barge In' },
  ],
  controls: [
    {
      id: 'mode',
      type: 'select',
      label: 'Mode',
      default: 'manual',
      props: {
        options: [
          { value: 'manual', label: 'Manual (on trigger)' },
          { value: 'continuous', label: 'Continuous (auto-chunk)' },
          { value: 'vad', label: 'VAD (voice detection)' },
          { value: 'voice', label: 'Voice (barge-in)' },
        ],
      },
    },
    {
      id: 'detector',
      type: 'select',
      label: 'Detector',
      default: 'silero',
      when: { mode: 'voice' },
      description: 'Silero hears speech, not music or noise (a 2 MB download); Level needs none',
      props: {
        options: [
          { value: 'silero', label: 'Silero (2 MB)' },
          { value: 'level', label: 'Level (no download)' },
        ],
      },
    },
    {
      id: 'bufferDuration',
      type: 'number',
      label: 'Buffer (s)',
      description: 'How much audio to keep for one transcription',
      when: { mode: { in: ['manual', 'continuous', 'vad'] } },
      default: 5,
      props: { min: 1, max: 30, step: 1 },
    },
    {
      id: 'vadThreshold',
      type: 'number',
      label: 'Level Threshold',
      description: 'How loud counts as speech in VAD mode',
      when: { mode: 'vad' },
      default: 0.01,
      props: { min: 0.001, max: 0.1, step: 0.001 },
    },
    {
      id: 'vadSilenceDuration',
      type: 'number',
      label: 'Pause (ms)',
      description: 'The quiet that ends what someone says',
      when: { mode: { in: ['vad', 'voice'] } },
      default: 500,
      props: { min: 100, max: 2000, step: 50 },
    },
    {
      id: 'chunkInterval',
      type: 'number',
      label: 'Chunk (ms)',
      description: 'How often Continuous mode transcribes',
      when: { mode: 'continuous' },
      default: 3000,
      props: { min: 1000, max: 10000, step: 500 },
    },
  ],
  tags: ['speech recognition', 'stt', 'whisper', 'transcribe', 'voice', 'audio', 'ai'],
  info: {
    overview: 'Transcribes audio to text in the browser, with Whisper or Moonshine (pick the model; Moonshine Tiny is quick enough for live talk). Manual transcribes on a trigger, Continuous in chunks, VAD when the level drops after speech, and Voice transcribes each whole thing someone says, found by Silero voice detection (or the level), and supports barge-in: wire your voice node\'s Speaking into Talking and Barge In into its Stop, and it stops talking when someone talks over it.',
    tips: [
      'Voice mode is the one for conversations: it waits for the end of a sentence (Pause) and ignores clicks, music and noise that the level-based VAD mode would hear.',
      'Speech Start pulses as soon as someone starts talking: use it to show the character listening.',
      'Increase the buffer duration in continuous mode to get longer, more coherent transcription chunks.',
      'Use headphones or a microphone with echo cancellation, so the voice coming from the speakers is not heard as a person.',
    ],
    pairsWith: ['audio-input', 'bellows-speak', 'text-to-speech', 'llm-json', 'text-generation'],
  },
}

export const speechRecognitionExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>([['speechStart', false], ['bargeIn', false]])
  const audioInput = ctx.inputs.get('audio')
  // Edge-deduped, computed every frame before any early return: a held trigger in manual mode
  // used to re-copy/resample the whole buffer and re-transcribe on every frame.
  // The request is latched until a transcription actually starts, so a press that lands while
  // the audio source is still connecting (early return below) isn't lost.
  const trigPendingKey = `${ctx.nodeId}:sttTrigPending`
  if (triggerFired(ctx.nodeId, ctx.inputs.get('trigger'))) setCached(trigPendingKey, true)

  // Get controls
  const mode = (ctx.controls.get('mode') as string) ?? 'manual'
  const bufferDuration = (ctx.controls.get('bufferDuration') as number) ?? 5
  const vadThreshold = (ctx.controls.get('vadThreshold') as number) ?? 0.01
  const vadSilenceDuration = (ctx.controls.get('vadSilenceDuration') as number) ?? 500
  const chunkInterval = (ctx.controls.get('chunkInterval') as number) ?? 3000
  const modelId = ctx.controls.get('model') as string | undefined

  // Check if model is loaded
  const isLoaded = aiInference.isModelLoaded('automatic-speech-recognition', modelId)

  // Hearing (Speaking, Speech Start, Barge In) needs no model: only transcribing waits for one, below.
  if (!isLoaded) reportModelNeed(ctx.nodeId, 'automatic-speech-recognition', modelId)
  else clearModelNeed(ctx.nodeId)

  // Get node-specific STT state
  const state = getSTTState(ctx.nodeId)
  const now = Date.now()

  // Update AudioBufferService settings
  state.audioBufferService.setVadThreshold(vadThreshold)
  state.audioBufferService.setVadSilenceDuration(vadSilenceDuration)

  // Handle audio input - can be Tone.js node, Float32Array, or null
  let hasAudioSource = false

  if (isToneAudioNode(audioInput)) {
    hasAudioSource = true
    // Connect AudioBufferService to Tone.js node if not already connected or if node changed
    if (state.connectedAudioNode !== audioInput && !state.connecting) {
      state.connecting = true
      state.connectedAudioNode = audioInput

      // Connect async - will be ready on next frame
      state.audioBufferService
        .connectSource(audioInput, {
          bufferDuration,
          sampleRate: 16000, // Whisper requires 16kHz
          vadThreshold,
          vadSilenceDuration,
        })
        .then(() => {
          state.connecting = false
        })
        .catch((err) => {
          console.error('[STT] Failed to connect AudioBufferService:', err)
          state.connecting = false
          state.connectedAudioNode = null
        })
    }
  } else if (audioInput === null || audioInput === undefined) {
    // No audio input - disconnect if was connected
    if (state.connectedAudioNode !== null) {
      state.audioBufferService.disconnect()
      state.connectedAudioNode = null
    }
  }

  // If connecting or not connected, return early
  if (state.connecting || !state.audioBufferService.connected) {
    outputs.set('text', getCached(`${ctx.nodeId}:text`, ''))
    outputs.set('partial', getCached(`${ctx.nodeId}:partial`, ''))
    outputs.set('speaking', false)
    outputs.set('loading', state.connecting)
    if (!hasAudioSource) {
      outputs.set('_error', 'No audio input connected')
    } else if (state.connecting) {
      outputs.set('_error', 'Connecting to audio source...')
    }
    return outputs
  }

  // Get VAD state from AudioBufferService
  const vadState = state.audioBufferService.getVadState()
  const isSpeaking = vadState.speaking
  outputs.set('speaking', isSpeaking)
  const talking = Boolean(ctx.inputs.get('talking'))
  let voice: VoiceState | undefined
  let voiceAudio: Float32Array | null = null
  if (mode === 'voice') {
    const detector: Detector = ctx.controls.get('detector') === 'level' ? 'level' : 'silero'
    voice = voiceStates.get(ctx.nodeId)
    if (!voice || voice.chosen !== detector || voice.pauseMs !== vadSilenceDuration) {
      voiceStates.delete(ctx.nodeId) // frees the old one's Silero state
      voice = newVoiceState(`${ctx.nodeId}#${++voiceStreams}`, detector, vadSilenceDuration)
      voiceStates.set(ctx.nodeId, voice)
    }
    state.audioBufferService.startTap()
    const tick = voiceStep(voice, state.audioBufferService.takeTap(), talking, (key, frames) => aiInference.vadProbs(key, frames))
    outputs.set('speaking', tick.speaking)
    outputs.set('speechStart', tick.speechStart)
    outputs.set('bargeIn', tick.bargeIn)
    if (!isLoaded) voice.utterances.length = 0 // nothing to transcribe them with yet
    else if (!pendingOperations.has(ctx.nodeId) && voice.utterances.length) voiceAudio = voice.utterances.shift()!
  } else {
    state.audioBufferService.stopTap()
    voiceStates.delete(ctx.nodeId)
    const start = isSpeaking && !(wasSpeaking.get(ctx.nodeId) ?? false)
    outputs.set('speechStart', start)
    outputs.set('bargeIn', start && talking)
  }
  wasSpeaking.set(ctx.nodeId, isSpeaking)
  // Surface a previously-swallowed transcription failure on the public error port
  // (badge via the engine latch); cleared by the next successful transcribe. The
  // transient connecting/no-audio states stay on the internal `_error` channel.
  outputs.set('error', getCached<string | null>(`${ctx.nodeId}:sttError`, null) || voice?.error || '')

  if (!isLoaded) {
    outputs.set('text', getCached(`${ctx.nodeId}:text`, ''))
    outputs.set('partial', getCached(`${ctx.nodeId}:partial`, ''))
    outputs.set('loading', false)
    outputs.set('_error', 'Model not loaded. Open AI Model Manager to load.')
    return outputs
  }

  // Determine if we should transcribe based on mode
  let shouldTranscribe = false
  let audioToTranscribe: Float32Array | null = null

  if (mode === 'manual') {
    // Manual mode: transcribe on trigger
    if (getCached(trigPendingKey, false)) {
      // Get the full buffer (resampled to 16kHz)
      const buffer = state.audioBufferService.getBuffer(bufferDuration * 1000)
      if (buffer.length > 0) {
        shouldTranscribe = true
        audioToTranscribe = buffer
      }
    }
  } else if (mode === 'continuous') {
    setCached(trigPendingKey, false) // trigger is a manual-mode concept
    // Continuous mode: transcribe at regular intervals
    if (now - state.lastChunkTime >= chunkInterval) {
      // Get recent audio buffer (resampled to 16kHz)
      const buffer = state.audioBufferService.getBuffer(chunkInterval)
      if (buffer.length > 0) {
        shouldTranscribe = true
        audioToTranscribe = buffer
        state.lastChunkTime = now
      }
    }
  } else if (mode === 'vad') {
    // VAD mode: transcribe on speech→silence transition, or once an utterance has run for the whole
    // buffer (continuous talking or background noise would otherwise never reach a silence).
    const speechStart = vadState.speechStartTime
    const tooLong = isSpeaking && speechStart != null && now - speechStart >= bufferDuration * 1000
    if (tooLong) {
      const buffer = state.audioBufferService.getFullBuffer()
      if (buffer.length > 0) {
        shouldTranscribe = true
        audioToTranscribe = buffer
        state.audioBufferService.clearBuffer()
        state.audioBufferService.restartUtterance()
      }
    } else if (!isSpeaking && state.vadWasSpeaking) {
      // Speech just ended - transcribe the captured speech
      const buffer = state.audioBufferService.getFullBuffer()
      if (buffer.length > 0) {
        shouldTranscribe = true
        audioToTranscribe = buffer
        // Clear buffer after capturing for VAD mode
        state.audioBufferService.clearBuffer()
      }
    }
    state.vadWasSpeaking = isSpeaking
  } else if (mode === 'voice') {
    setCached(trigPendingKey, false) // the trigger is a manual-mode concept
    if (voiceAudio) {
      shouldTranscribe = true
      audioToTranscribe = voiceAudio
    }
  }

  // If not transcribing, return cached values
  if (!shouldTranscribe || !audioToTranscribe || audioToTranscribe.length === 0) {
    outputs.set('text', getCached(`${ctx.nodeId}:text`, ''))
    outputs.set('partial', getCached(`${ctx.nodeId}:partial`, ''))
    outputs.set('loading', getCached(`${ctx.nodeId}:loading`, false))
    return outputs
  }

  // Check if already processing
  if (pendingOperations.has(ctx.nodeId)) {
    outputs.set('text', getCached(`${ctx.nodeId}:text`, ''))
    outputs.set('partial', getCached(`${ctx.nodeId}:partial`, ''))
    outputs.set('loading', true)
    return outputs
  }

  setCached(trigPendingKey, false) // the latched manual request is consumed by this op
  setCached(`${ctx.nodeId}:loading`, true)

  const audioData = audioToTranscribe // Capture for closure

  const operation = (async () => {
    try {
      const text = await aiInference.transcribe(audioData, modelId)

      // The node may have been removed while transcribe() was in flight — don't resurrect its
      // cache/state after disposal (mirrors depth-estimation and the other async AI ops).
      if (isNodeDisposed(ctx.nodeId)) return

      if (mode === 'continuous') {
        // In continuous mode, update partial and accumulate text
        setCached(`${ctx.nodeId}:partial`, text)
        if (text.trim()) {
          state.fullText = state.fullText ? `${state.fullText} ${text}` : text
          setCached(`${ctx.nodeId}:text`, state.fullText)
        }
      } else {
        // In manual/vad mode, replace text
        setCached(`${ctx.nodeId}:text`, text)
        setCached(`${ctx.nodeId}:partial`, text)
      }

      setCached(`${ctx.nodeId}:loading`, false)
      setCached(`${ctx.nodeId}:sttError`, null)
    } catch (error) {
      console.error('[STT] Speech recognition error:', error)
      setCached(`${ctx.nodeId}:loading`, false)
      setCached(`${ctx.nodeId}:sttError`, error instanceof Error ? error.message : String(error))
    } finally {
      pendingOperations.delete(ctx.nodeId)
    }
  })()

  pendingOperations.set(ctx.nodeId, operation)

  outputs.set('text', getCached(`${ctx.nodeId}:text`, ''))
  outputs.set('partial', getCached(`${ctx.nodeId}:partial`, ''))
  outputs.set('loading', true)
  return outputs
}

export default defineNode({ definition, executor: speechRecognitionExecutor, models: [{ task: 'automatic-speech-recognition' }] })
