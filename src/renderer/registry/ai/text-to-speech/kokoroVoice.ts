/**
 * Text to Speech's Kokoro engine: `@hackbuild/speak`'s speaker over `kokoroEngine`, whose kokoro-js
 * runs in its own worker (`services/ai/kokoro.ts`). It plays through LATCH's master (a gain into
 * Tone's destination), so the master volume, recorders and Main Output's recording hear it, unlike
 * the system voice, which the browser plays itself.
 */
import * as Tone from 'tone'
import { createSpeaker, kokoroEngine, type AudioContextLike, type Speaker } from '@hackbuild/speak'
import { defineNodeState } from '@/engine/nodeState'
import { kokoroModule } from '@/services/ai/kokoro'

export interface KokoroState {
  speaker: Speaker
  out: GainNode
  /** The voice and rate the speaker was made with (a change makes a new one; the model stays loaded). */
  key: string
  status: string
  error: string
}

/** The audio context, its output sent into LATCH's master instead of straight to the speakers. */
function masterContext(): { ctx: AudioContextLike; out: GainNode } {
  const raw = Tone.getContext().rawContext as unknown as AudioContext
  const out = raw.createGain()
  Tone.connect(out, Tone.getDestination())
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
  const key = `${voice}|${rate}`
  const had = kokoroStates.get(nodeId)
  if (had && had.key === key) return had
  if (had) kokoroStates.delete(nodeId) // a new voice or rate: a new speaker (the worker keeps the model)
  const { ctx, out } = masterContext()
  const st: KokoroState = { speaker: null as unknown as Speaker, out, key, status: '', error: '' }
  st.speaker = createSpeaker({
    ctx,
    engines: [kokoroEngine({ runtime: async () => kokoroModule(), allowGplPhonemizer: true, device: 'wasm', voice })],
    voice: { voice, rate },
    onStatus: (s) => {
      if (s.kind === 'loading') st.status = `Loading Kokoro${s.progress !== undefined ? ` ${Math.round(s.progress)}%` : '…'}`
      else if (s.kind === 'ready') st.status = 'Kokoro ready'
      else if (s.kind === 'failed' || s.kind === 'watchdog') st.error = `Kokoro: ${s.text}`
    },
  })
  kokoroStates.set(nodeId, st)
  return st
}
