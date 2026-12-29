import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { textToSpeechService } from '@/services/ai/TextToSpeechService'
import { kokoroAgreed } from '@/services/ai/kokoro'
import { isNodeDisposed, hasTriggerValue, ttsState, type TTSState } from '../../shared/ai/shared'
import { madeVoices, playVoice, type VoiceEngine } from '@/registry/ai/text-to-speech/madeVoice'
import { zonosVoiceOf } from '@/services/ai/zonosVoices'
import { takePress } from '@/engine/nodePresses'
import declaration from '@/registry/ai/text-to-speech/node'

/**
 * A system voice that reports no word boundaries (Chrome's network voices) is estimated: about
 * this many characters a second at rate 1, once nothing has come for BOUNDARY_GRACE_MS.
 */
const CHARS_PER_SECOND = 14
const BOUNDARY_GRACE_MS = 700

export const textToSpeechExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>([['level', 0], ['status', ''], ['spoken', 0]])
  const text = String(ctx.inputs.get('text') ?? ctx.controls.get('text') ?? '')
  const trigger = ctx.inputs.get('trigger')
  const autoSpeak = (ctx.controls.get('autoSpeak') as boolean) ?? false
  const rate = (ctx.controls.get('rate') as number) ?? 1
  const pitch = (ctx.controls.get('pitch') as number) ?? 1
  const volume = (ctx.controls.get('volume') as number) ?? 1
  const voiceName = (ctx.controls.get('voice') as string) ?? ''
  const picked = ctx.controls.get('engine')
  const engine: VoiceEngine | 'system' = picked === 'kokoro' || picked === 'zonos' ? picked : 'system'

  let state = ttsState.get(ctx.nodeId)
  if (!state) {
    state = { lastText: '', lastTriggerHigh: false, speaking: false, utterance: null }
    ttsState.set(ctx.nodeId, state)
  }

  // Speak on a rising-edge trigger, or (when Auto Speak) whenever text changes.
  const triggerHigh = hasTriggerValue(trigger)
  const risingTrigger = (triggerHigh && !state.lastTriggerHigh) || takePress(ctx.nodeId, 'trigger')
  state.lastTriggerHigh = triggerHigh
  const shouldSpeak =
    text.trim().length > 0 && (risingTrigger || (autoSpeak && text !== state.lastText))
  // Stop (a barge-in): silence the voice now. Auto Speak doesn't start the same text again.
  const stopHigh = hasTriggerValue(ctx.inputs.get('stop'))
  const stopped = (stopHigh && !state.lastStopHigh) || takePress(ctx.nodeId, 'stop')
  state.lastStopHigh = stopHigh
  state.lastText = text

  if (engine !== 'system') {
    if (state.speaking) {
      textToSpeechService.cancel() // switched from the system voice mid-sentence
      state.speaking = false
    }
    if (engine === 'kokoro' && !kokoroAgreed()) {
      outputs.set('speaking', false)
      outputs.set('status', 'Kokoro is opt in: press Allow Kokoro… to read what it loads')
      outputs.set('_error', 'Kokoro needs your OK first: press Allow Kokoro… on the node')
      return outputs
    }
    const now = playVoice(ctx.nodeId, {
      engine,
      voice: engine === 'kokoro'
        ? String(ctx.controls.get('kokoroVoice') || 'af_heart')
        : zonosVoiceOf(ctx.inputs.get('cloned'), ctx.controls.get('zonosVoice')),
      language: engine === 'zonos' ? String(ctx.controls.get('language') || 'en_us') : '',
      mood: engine === 'zonos' ? String(ctx.controls.get('mood') || '') : '',
      rate,
      volume,
      stop: stopped,
      say: shouldSpeak && !stopped ? text : null,
    })
    for (const port of ['speaking', 'level', 'status', 'spoken'] as const) outputs.set(port, now[port])
    outputs.set('_error', now.error || null)
    return outputs
  }

  madeVoices.delete(ctx.nodeId) // switched back to the system voice
  if (!textToSpeechService.isSupported()) {
    outputs.set('speaking', false)
    outputs.set('_error', 'Text-to-speech is not supported in this browser.')
    return outputs
  }
  if (stopped && state.speaking) {
    state.utterance = null // its late end event is not the end of the text: Spoken stays where it was
    textToSpeechService.cancel()
    state.speaking = false
  }

  if (shouldSpeak && !stopped) {
    state.utterance = null // the one being cut off: its events no longer count
    textToSpeechService.cancel() // interrupt any in-progress utterance first
    const nodeId = ctx.nodeId
    // Events of this utterance only: a cancelled one ends late, after the next has begun.
    const mine = (): TTSState | null => {
      const s = ttsState.get(nodeId)
      return s && !isNodeDisposed(nodeId) && s.utterance === utterance ? s : null
    }
    const utterance: SpeechSynthesisUtterance | null = textToSpeechService.speak(text, {
      rate,
      pitch,
      volume,
      voiceName,
      onstart: () => { const s = mine(); if (s) s.startedAt = performance.now() },
      onboundary: (i) => {
        const s = mine()
        if (!s) return
        s.boundaries = true
        s.spoken = Math.max(s.spoken ?? 0, i)
      },
      onend: () => {
        const s = mine()
        if (!s) return
        s.speaking = false
        s.spoken = text.length
      },
      onerror: () => { const s = mine(); if (s) s.speaking = false },
    })
    state.spoken = 0
    state.spokenText = text
    state.boundaries = false
    state.startedAt = null
    if (utterance) {
      state.speaking = true
      state.utterance = utterance
    }
  }

  // No word boundaries from this voice: estimate from the time since it began.
  if (state.speaking && !state.boundaries && state.startedAt != null) {
    const elapsed = performance.now() - state.startedAt
    if (elapsed > BOUNDARY_GRACE_MS) {
      const estimate = Math.floor((elapsed / 1000) * CHARS_PER_SECOND * rate)
      state.spoken = Math.max(state.spoken ?? 0, Math.min((state.spokenText ?? '').length - 1, estimate))
    }
  }

  outputs.set('speaking', state.speaking)
  outputs.set('spoken', state.spoken ?? 0)
  return outputs
}

export default defineNode({ ...declaration, executor: textToSpeechExecutor })
