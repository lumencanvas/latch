import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { textToSpeechService } from '@/services/ai/TextToSpeechService'
import { KOKORO_NOTICE, KOKORO_VOICES, agreeToKokoro, kokoroAgreed } from '@/services/ai/kokoro'
import { isNodeDisposed, hasTriggerValue, ttsState, type TTSState } from '../shared'
import { setParam } from '@/registry/audio/shared'
import { kokoroFor, kokoroStates } from './kokoroVoice'
import { press, takePress } from '@/engine/nodePresses'

const definition: NodeDefinition = {
  id: 'text-to-speech',
  name: 'Text to Speech',
  version: '1.0.0',
  category: 'ai',
  description: "Speak text aloud: the system's voice (offline, no download) or Kokoro (natural, through the master, opt in)",
  icon: 'volume-2',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'text', type: 'string', label: 'Text' },
    { id: 'trigger', type: 'trigger', label: 'Speak' },
    { id: 'stop', type: 'trigger', label: 'Stop', description: "Stops speaking at once: wire Speech to Text's Barge In here" },
  ],
  outputs: [
    { id: 'speaking', type: 'boolean', label: 'Speaking' },
    { id: 'level', type: 'number', label: 'Level', description: "The voice's loudness, 0–1, for a mouth or a light (Kokoro)" },
    { id: 'status', type: 'string', label: 'Status' },
    {
      id: 'spoken',
      type: 'number',
      label: 'Spoken',
      description: "How many characters of the text the voice has reached; the whole length once it's done. Wire it into Speech Actions' Spoken so an avatar acts as the voice reaches each tag",
    },
  ],
  controls: [
    { id: 'text', type: 'text', label: 'Text', default: '' },
    { id: 'autoSpeak', type: 'toggle', label: 'Auto Speak', default: false },
    {
      id: 'engine',
      type: 'select',
      label: 'Engine',
      default: 'system',
      description: "The system voice is offline with no download, but recordings can't hear it; Kokoro is natural-sounding, plays through the master and is opt in (92 MB, once)",
      props: {
        options: [
          { value: 'system', label: 'System voice' },
          { value: 'kokoro', label: 'Kokoro (92 MB)' },
        ],
      },
    },
    { id: 'voice', type: 'text', label: 'Voice (name match)', default: '', when: { engine: 'system' } },
    { id: 'kokoroVoice', type: 'select', label: 'Voice', default: 'af_heart', when: { engine: 'kokoro' }, props: { options: KOKORO_VOICES } },
    { id: 'rate', type: 'slider', label: 'Rate', default: 1, props: { min: 0.1, max: 2, step: 0.05 } },
    { id: 'pitch', type: 'slider', label: 'Pitch', default: 1, when: { engine: 'system' }, props: { min: 0, max: 2, step: 0.05 } },
    { id: 'volume', type: 'slider', label: 'Volume', default: 1, props: { min: 0, max: 1, step: 0.05 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'speak', label: 'Speak' }, { type: 'button', bind: 'stop', label: 'Stop' }] },
      { widgets: [{ type: 'text', bind: 'text', label: 'Text' }] },
      { widgets: [{ type: 'select', bind: 'engine', label: 'Engine' }] },
      { widgets: [{ type: 'text', bind: 'voice', label: 'Voice' }], when: { engine: 'system' } },
      { widgets: [{ type: 'select', bind: 'kokoroVoice', label: 'Voice' }], when: { engine: 'kokoro' } },
      { widgets: [{ type: 'button', bind: 'allowKokoro', label: 'Allow Kokoro…' }], when: { engine: 'kokoro' } },
      { widgets: [{ type: 'toggle', bind: 'autoSpeak', label: 'Auto Speak' }] },
      { widgets: [{ type: 'slider', bind: 'rate', label: 'Rate' }] },
      { widgets: [{ type: 'slider', bind: 'pitch', label: 'Pitch' }], when: { engine: 'system' } },
      { widgets: [{ type: 'slider', bind: 'volume', label: 'Volume' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['text to speech', 'tts', 'speech', 'voice', 'synthesis', 'speak', 'ai', 'audio', 'kokoro'],
  info: {
    overview:
      "Speaks text aloud. The System voice is the browser's own: offline, no download, but the browser plays it, so recordings don't hear it. Kokoro is a natural-sounding voice model that plays through LATCH's master (so Record Audio and Main Output's recording hear it) and gives a Level for a mouth. Kokoro is opt in: its text-to-sound step is GPL-licensed, so LATCH doesn't include it; press Allow Kokoro to load it in this browser (about 92 MB, once). Trigger to speak once, or turn on Auto Speak to read the text whenever it changes.",
    tips: [
      'Pair with Speech to Text or LLM for a full voice loop.',
      'Auto Speak re-reads only when the text actually changes, so it will not repeat every frame.',
      'Some browsers require a user interaction on the page before audio will play.',
      "For barge-in, wire Speaking into Speech to Text's Talking (Voice mode) and its Barge In into Stop.",
      'Kokoro runs in its own worker, so a long sentence never stalls the visuals.',
      "Spoken follows the voice word by word. Some system voices (network ones) report no words: there it's estimated from the time.",
    ],
    pairsWith: ['speech-recognition', 'llm', 'llm-json', 'record-audio', 'string-template', 'speech-actions'],
  },
}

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
  const engine = ctx.controls.get('engine') === 'kokoro' ? 'kokoro' : 'system'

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

  if (engine === 'kokoro') {
    if (state.speaking) {
      textToSpeechService.cancel() // switched from the system voice mid-sentence
      state.speaking = false
    }
    if (!kokoroAgreed()) {
      outputs.set('speaking', false)
      outputs.set('status', 'Kokoro is opt in: press Allow Kokoro… to read what it loads')
      outputs.set('_error', 'Kokoro needs your OK first: press Allow Kokoro… on the node')
      return outputs
    }
    const ks = kokoroFor(ctx.nodeId, (ctx.controls.get('kokoroVoice') as string) || 'af_heart', rate)
    setParam(ks.out.gain, volume) // only on a change: each write reschedules the param (D5)
    if (stopped) {
      ks.speaker.stop()
      ks.said++ // its say() resolves now: not an end
    }
    if (shouldSpeak && !stopped) {
      ks.speaker.stop()
      ks.error = ''
      ks.spoken = 0
      ks.spokenText = text
      const said = ++ks.said
      // Resolves when it has played (or was stopped): the end, when no report of it came (a last
      // piece with nothing to speak, such as an emoji or an action).
      ks.speaker.say(text).then(() => {
        if (ks.said === said) ks.spoken = text.length
      }, (e) => {
        ks.error = `Kokoro: ${e instanceof Error ? e.message : String(e)}`
      })
    }
    outputs.set('speaking', ks.speaker.speaking)
    outputs.set('level', ks.speaker.level())
    outputs.set('status', ks.error || ks.status)
    outputs.set('spoken', ks.spoken)
    outputs.set('_error', ks.error || null)
    return outputs
  }

  kokoroStates.delete(ctx.nodeId) // switched back to the system voice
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

export default defineNode({
  definition,
  executor: textToSpeechExecutor,
  actions: {
    speak: (nodeId) => press(nodeId, 'trigger'),
    stop: (nodeId) => press(nodeId, 'stop'),
    // The notice is shown, and agreed to, before anything of kokoro-js is fetched.
    allowKokoro: () => {
      if (kokoroAgreed()) return 'Kokoro is allowed in this browser'
      if (typeof window === 'undefined' || !window.confirm(`${KOKORO_NOTICE}\n\nLoad Kokoro in this browser?`)) return 'Kokoro was not loaded'
      agreeToKokoro()
      return 'Kokoro allowed in this browser: press Speak'
    },
  },
})
