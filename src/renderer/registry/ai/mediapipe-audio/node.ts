import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { mediaPipeService } from '@/services/ai/MediaPipeService'
import { pendingOperations, getCached, setCached, isToneAudioNode, isNodeDisposed, getAudioClassifierState, SPEECH_CATEGORIES, MUSIC_CATEGORIES } from '../shared'

import { markRaw } from 'vue'
import MediaPipeAudioNode from './MediaPipeAudioNode.vue'

const definition: NodeDefinition = {
  id: 'mediapipe-audio',
  component: markRaw(MediaPipeAudioNode),
  name: 'Audio Classifier',
  version: '1.0.0',
  category: 'ai',
  description: 'Classify audio using MediaPipe YamNet model',
  icon: 'audio-waveform',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
  ],
  outputs: [
    { id: 'category', type: 'string', label: 'Category' },
    { id: 'confidence', type: 'number', label: 'Confidence' },
    { id: 'categories', type: 'data', label: 'All Categories' },
    { id: 'scores', type: 'data', label: 'Scores' },
    { id: 'isSpeech', type: 'boolean', label: 'Is Speech' },
    { id: 'isMusic', type: 'boolean', label: 'Is Music' },
    { id: 'detected', type: 'boolean', label: 'Detected' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
  ],
  controls: [
    {
      id: 'enabled',
      type: 'toggle',
      label: 'Enabled',
      default: true,
    },
    {
      id: 'classifyInterval',
      type: 'number',
      label: 'Interval (ms)',
      default: 500,
      props: { min: 100, max: 5000, step: 100 },
    },
    {
      id: 'maxResults',
      type: 'slider',
      label: 'Max Results',
      default: 5,
      props: { min: 1, max: 20, step: 1 },
    },
    {
      id: 'scoreThreshold',
      type: 'slider',
      label: 'Min Score',
      default: 0.3,
      props: { min: 0, max: 1, step: 0.05 },
    },
  ],
  tags: ['audio classification', 'mediapipe', 'yamnet', 'sound', 'audio', 'ai'],
  info: {
    overview: 'Classifies audio input using the MediaPipe YamNet model, identifying sounds like speech, music, and environmental noise (521 kinds). Outputs the top category, confidence score, and convenience booleans for speech and music detection. All Categories lists the top few (Max Results, above Min Score); Scores holds every kind by name, so a sound can be listened for even when it is not the loudest.',
    tips: [
      'Raise the min score threshold to filter out low-confidence classifications.',
      'Use the isSpeech output to trigger speech recognition only when someone is actually talking.',
      'Listen for one sound: wire Scores into Object Get with its name as the path ("Clapping", "Whistling", "Finger snapping", "Singing", "Laughter") and set Default to 0. The score goes from 0 to 1; Edge turns it into a trigger.',
    ],
    pairsWith: ['audio-input', 'object-get', 'edge', 'smooth', 'speech-recognition', 'monitor'],
  },
}

export interface AudioCategory {
  categoryName: string
  score: number
}

export interface AudioSummary {
  category: string
  confidence: number
  categories: AudioCategory[]
  scores: Record<string, number>
  isSpeech: boolean
  isMusic: boolean
  detected: boolean
}

const EMPTY: AudioSummary = { category: '', confidence: 0, categories: [], scores: {}, isSpeech: false, isMusic: false, detected: false }

/**
 * One classification as the node's outputs. The model scores every class; the node keeps the top
 * `maxResults` above `scoreThreshold` (All Categories, the top category, speech and music), and
 * Scores holds them all by name.
 */
export function summarizeAudio(all: readonly AudioCategory[], maxResults: number, scoreThreshold: number): AudioSummary {
  const scores: Record<string, number> = {}
  for (const c of all) if (!(c.categoryName in scores)) scores[c.categoryName] = c.score
  const kept = [...all]
    .sort((a, b) => b.score - a.score)
    .filter((c) => c.score >= scoreThreshold)
    .slice(0, Math.max(1, Math.round(maxResults)))
  if (kept.length === 0) return { ...EMPTY, scores }
  const names = kept.map((c) => c.categoryName.toLowerCase())
  return {
    category: kept[0].categoryName,
    confidence: kept[0].score,
    categories: kept,
    scores,
    isSpeech: names.some((name) => SPEECH_CATEGORIES.some((speech) => name.includes(speech.toLowerCase()))),
    isMusic: names.some((name) => MUSIC_CATEGORIES.some((music) => name.includes(music.toLowerCase()))),
    detected: true,
  }
}

export const mediapipeAudioExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const audioInput = ctx.inputs.get('audio')
  const enabled = (ctx.controls.get('enabled') as boolean) ?? true
  const classifyInterval = (ctx.controls.get('classifyInterval') as number) ?? 500 // ms
  const maxResults = (ctx.controls.get('maxResults') as number) ?? 5
  const scoreThreshold = (ctx.controls.get('scoreThreshold') as number) ?? 0.3

  // Get node-specific state
  const state = getAudioClassifierState(ctx.nodeId)
  const now = Date.now()
  // Why the last connection or classification failed (shown until one works), and the source a
  // connection failed for (not tried again every frame; another source is). Cleared on Stop.
  const errorKey = `${ctx.nodeId}:error`
  const failedKey = `${ctx.nodeId}:connectFailed`

  /** The last classification's outputs; `detected` false unless `keepDetected`. */
  const last = (loading: boolean, keepDetected = false): Map<string, unknown> => {
    const r = getCached<AudioSummary>(`${ctx.nodeId}:summary`, EMPTY)
    return new Map<string, unknown>([
      ['category', r.category],
      ['confidence', r.confidence],
      ['categories', r.categories],
      ['scores', r.scores],
      ['isSpeech', r.isSpeech],
      ['isMusic', r.isMusic],
      ['detected', keepDetected ? r.detected : false],
      ['loading', loading],
      ['_error', getCached<string | null>(errorKey, null)],
    ])
  }

  if (!enabled || !audioInput) return last(mediaPipeService.isLoading('audio'))

  // Check if loading
  if (mediaPipeService.isLoading('audio')) return last(true)

  // Handle audio input - can be Tone.js node
  if (isToneAudioNode(audioInput)) {
    // Connect AudioBufferService to Tone.js node if not already connected
    if (state.connectedAudioNode !== audioInput && !state.connecting && getCached(failedKey, null) !== audioInput) {
      state.connecting = true
      state.connectedAudioNode = audioInput

      state.audioBufferService
        .connectSource(audioInput, {
          bufferDuration: 2, // 2 seconds buffer
          sampleRate: 16000, // YAMNet expects 16kHz
        })
        .then(() => {
          state.connecting = false
          setCached(errorKey, null)
        })
        .catch((err) => {
          console.error('[MediaPipe Audio] Failed to connect AudioBufferService:', err)
          state.connecting = false
          state.connectedAudioNode = null
          setCached(failedKey, audioInput)
          setCached(errorKey, `Couldn't listen to the audio: ${err instanceof Error ? err.message : String(err)}`)
        })
    }
  }

  // If connecting or not connected, return cached values
  if (state.connecting || !state.audioBufferService.connected) {
    const outputs = last(state.connecting)
    if (state.connecting) outputs.set('_error', 'Connecting to audio source...')
    return outputs
  }

  // Rate limit classification
  if (now - state.lastClassifyTime < classifyInterval) return last(false, true)

  // Check if already processing
  if (pendingOperations.has(ctx.nodeId)) return last(true, true)

  // Get audio buffer for classification (1 second of audio)
  const audioBuffer = state.audioBufferService.getBuffer(1000)
  if (audioBuffer.length === 0) return last(false)

  state.lastClassifyTime = now

  const operation = (async () => {
    try {
      const result = await mediaPipeService.classifyAudio(audioBuffer, 16000)
      // Stopped while the model loaded or classified: the cache was cleared, keep it that way.
      if (isNodeDisposed(ctx.nodeId)) return
      setCached(errorKey, null)
      if (!result || result.categories.length === 0) {
        setCached(`${ctx.nodeId}:summary`, { ...getCached<AudioSummary>(`${ctx.nodeId}:summary`, EMPTY), detected: false })
        return
      }
      setCached(`${ctx.nodeId}:summary`, summarizeAudio(result.categories, maxResults, scoreThreshold))
    } catch (error) {
      // e.g. the model failed to load: it used to go only to the console
      console.error('[MediaPipe Audio] Classification error:', error)
      if (isNodeDisposed(ctx.nodeId)) return
      setCached(errorKey, error instanceof Error ? error.message : String(error))
    } finally {
      pendingOperations.delete(ctx.nodeId)
    }
  })()

  pendingOperations.set(ctx.nodeId, operation)
  return last(true, true)
}

export default defineNode({ definition, executor: mediapipeAudioExecutor })
