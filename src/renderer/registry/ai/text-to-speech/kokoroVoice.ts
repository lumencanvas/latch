/**
 * Text to Speech's Kokoro engine: `@hackbuild/speak`'s speaker over `kokoroEngine`, whose kokoro-js
 * runs in its own worker (`services/ai/kokoro.ts`). It plays into LATCH's master bus (the gain the
 * recorders tap, before Tone's destination), so the master volume and mute, Record Audio and Main
 * Output's recording hear it, unlike the system voice, which the browser plays itself.
 */
import * as Tone from 'tone'
import { createSpeaker, kokoroEngine, type AudioContextLike, type Speaker } from '@hackbuild/speak'
import { defineNodeState } from '@/engine/nodeState'
import { kokoroModule } from '@/services/ai/kokoro'
import { audioManager } from '@/services/audio/AudioManager'

export interface KokoroState {
  speaker: Speaker
  out: GainNode
  /**
   * The speaker's voice settings. It reads them for each sentence it starts, so a new voice or rate
   * is changed here, in place: dragging Rate doesn't cut off what's being said.
   */
  voice: { voice: string; rate: number }
  status: string
  error: string
  /** How many characters of `spokenText`, the sentence being said, the voice has reached. */
  spoken: number
  spokenText: string
  /** Counts each say and stop: a say whose promise resolves after another began isn't the end. */
  said: number
}

/** The audio context, its output sent into LATCH's master bus instead of straight to the speakers. */
export function masterContext(): { ctx: AudioContextLike; out: GainNode } {
  const raw = Tone.getContext().rawContext as unknown as AudioContext
  const out = raw.createGain()
  let master: Tone.InputNode
  try {
    master = audioManager.getMasterOutput()
  } catch {
    master = Tone.getDestination() // audio hasn't started: heard, but not on the master bus
  }
  Tone.connect(out, master)
  const ctx: AudioContextLike = {
    get currentTime() { return raw.currentTime },
    get sampleRate() { return raw.sampleRate },
    get state() { return raw.state },
    resume: () => raw.resume(),
    destination: out,
    createBuffer: (c, l, r) => raw.createBuffer(c, l, r),
    createBufferSource: () => raw.createBufferSource(),
    createAnalyser: () => raw.createAnalyser(),
    createGain: () => raw.createGain(),
  }
  return { ctx, out }
}

export const kokoroStates = defineNodeState<KokoroState>({
  label: 'tts-kokoro',
  dispose: (st) => {
    st.speaker.stop()
    st.speaker.dispose()
    st.out.disconnect()
  },
})

export function kokoroFor(nodeId: string, voice: string, rate: number): KokoroState {
  const had = kokoroStates.get(nodeId)
  if (had) {
    had.voice.voice = voice
    had.voice.rate = rate
    return had
  }
  const { ctx, out } = masterContext()
  const st: KokoroState = { speaker: null as unknown as Speaker, out, voice: { voice, rate }, status: '', error: '', spoken: 0, spokenText: '', said: 0 }
  st.speaker = createSpeaker({
    ctx,
    engines: [kokoroEngine({ runtime: async () => kokoroModule(), allowGplPhonemizer: true, device: 'wasm', voice })],
    voice: st.voice,
    // Offsets in the text of the sentence being said; an older sentence's late reports don't count.
    // Its last segment ends before any trailing space: that end is the whole text.
    onProgress: (p) => {
      if (p.utterance !== st.speaker.utterance) return
      const done = p.kind === 'end' && p.offset >= st.spokenText.trimEnd().length
      st.spoken = done ? st.spokenText.length : Math.max(st.spoken, p.offset)
    },
    onStatus: (s) => {
      if (s.kind === 'loading') st.status = `Loading Kokoro${s.progress !== undefined ? ` ${Math.round(s.progress)}%` : '…'}`
      else if (s.kind === 'ready') st.status = 'Kokoro ready'
      else if (s.kind === 'failed' || s.kind === 'watchdog') st.error = `Kokoro: ${s.text}`
    },
  })
  kokoroStates.set(nodeId, st)
  return st
}
