/**
 * Text to Speech's voices made as samples: `@hackbuild/speak`'s speaker over Kokoro (kokoro-js in its
 * own worker, `services/ai/kokoro.ts`) or ZONOS3 Mini (`services/ai/zonos.ts`). They play into
 * LATCH's master bus (the gain the recorders tap, before Tone's destination), so the master volume
 * and mute, Record Audio and Main Output's recording hear them, unlike the system voice, which the
 * browser plays itself.
 */
import * as Tone from 'tone'
import { createSpeaker, kokoroEngine, type AudioContextLike, type PcmEngine, type Speaker, type SpeakerOptions } from '@hackbuild/speak'
import { defineNodeState } from '@/engine/nodeState'
import { kokoroModule } from '@/services/ai/kokoro'
import { ZONOS_RATE, loadZonos, zonosSpeak, type ZonosVoice } from '@/services/ai/zonos'
import { setParam } from '@/services/audio/params'
import { audioManager } from '@/services/audio/AudioManager'

export type VoiceEngine = 'kokoro' | 'zonos'

export interface MadeVoiceState {
  engine: VoiceEngine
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

export const madeVoices = defineNodeState<MadeVoiceState>({
  label: 'tts-voice',
  dispose: (st) => {
    st.speaker.stop()
    st.speaker.dispose()
    st.out.disconnect()
  },
})

const NAMES: Record<VoiceEngine, string> = { kokoro: 'Kokoro', zonos: 'Zonos3 mini' }

/** ZONOS3 Mini as one of the speaker's engines. Its `voice` is everything about how it speaks but the
 *  rate, as text, since the speaker keeps what it said by that. */
function zonosEngine(): PcmEngine {
  return {
    kind: 'pcm',
    id: 'zonos',
    licence: 'Apache-2.0',
    async load({ onStatus }) {
      const say = (kind: 'loading' | 'ready', progress?: number) => onStatus?.({ engine: 'zonos', kind, text: '', progress })
      say('loading')
      await loadZonos((p) => say('loading', p))
      say('ready')
    },
    async *synth(text, { voice, rate }, signal) {
      const as = JSON.parse(voice!) as Omit<ZonosVoice, 'rate'>
      for await (const samples of zonosSpeak(text, { ...as, rate: rate ?? 1 }, signal)) yield { samples, sampleRate: ZONOS_RATE }
    },
  }
}

const MADE: Record<VoiceEngine, (voice: string) => Pick<SpeakerOptions, 'engines' | 'cutter' | 'cacheSamples'>> = {
  kokoro: (voice) => ({
    engines: [kokoroEngine({ runtime: async () => kokoroModule(), allowGplPhonemizer: true, device: 'wasm', voice })],
  }),
  // It starts speaking a seventh of a second in, so there's no need to cut a first sentence short at
  // a comma, and a whole one sounds better. What it said lately is kept for as long as Kokoro's is.
  zonos: () => ({ engines: [zonosEngine()], cutter: { firstClause: Infinity, maxChars: 300 }, cacheSamples: 3 * 60 * ZONOS_RATE }),
}

/** How `ask` has its engine speak, but for the rate. */
const manner = (ask: VoiceAsk) =>
  ask.engine === 'zonos' ? JSON.stringify({ voice: ask.voice, language: ask.language, mood: ask.mood }) : ask.voice

function voiceFor(nodeId: string, ask: VoiceAsk): MadeVoiceState {
  const voice = manner(ask)
  const had = madeVoices.get(nodeId)
  if (had?.engine === ask.engine) {
    had.voice.voice = voice
    had.voice.rate = ask.rate
    return had
  }
  madeVoices.delete(nodeId) // another engine's: silent from here
  const { ctx, out } = masterContext()
  const name = NAMES[ask.engine]
  const st: MadeVoiceState = {
    engine: ask.engine, speaker: null as unknown as Speaker, out, voice: { voice, rate: ask.rate }, status: '', error: '', spoken: 0, spokenText: '', said: 0,
  }
  st.speaker = createSpeaker({
    ctx,
    ...MADE[ask.engine](voice),
    voice: st.voice,
    // Offsets in the text of the sentence being said; an older sentence's late reports don't count.
    // Its last segment ends before any trailing space: that end is the whole text.
    onProgress: (p) => {
      if (p.utterance !== st.speaker.utterance) return
      const done = p.kind === 'end' && p.offset >= st.spokenText.trimEnd().length
      st.spoken = done ? st.spokenText.length : Math.max(st.spoken, p.offset)
    },
    onStatus: (s) => {
      if (s.kind === 'loading') st.status = `Loading ${name}${s.progress !== undefined ? ` ${Math.round(s.progress)}%` : '…'}`
      else if (s.kind === 'ready') st.status = `${name} ready`
      // (It says why as "<engine>: …", then that no engine was left, which here is the same news again.)
      else if (s.engine === ask.engine && (s.kind === 'failed' || s.kind === 'watchdog')) {
        st.error = `${name}: ${s.text.slice(s.text.indexOf(': ') + 2)}`
      }
    },
  })
  madeVoices.set(nodeId, st)
  return st
}

/** What a node asks of its voice in a frame. */
export interface VoiceAsk {
  engine: VoiceEngine
  /** Kokoro's voice, or Zonos3 mini's (`ZonosVoice.voice`). */
  voice: string
  /** Zonos3 mini's alone. */
  language: string
  mood: string
  rate: number
  volume: number
  /** Be silent now. */
  stop: boolean
  /** Say this, cutting off what's being said (null: nothing new). */
  say: string | null
}

export interface VoiceNow {
  speaking: boolean
  level: number
  status: string
  /** How many characters of the text have been said. */
  spoken: number
  error: string
}

/** A node's frame of its voice, from either engine: its settings, what it says or stops, how it's going. */
export function playVoice(nodeId: string, ask: VoiceAsk): VoiceNow {
  const st = voiceFor(nodeId, ask)
  setParam(st.out.gain, ask.volume) // only on a change: each write reschedules the param (D5)
  if (ask.stop) {
    st.speaker.stop()
    st.said++ // its say() resolves now: not an end
  }
  if (ask.say !== null) {
    const text = ask.say
    st.speaker.stop()
    st.speaker.resetEngines() // one that couldn't load is tried again
    st.error = ''
    st.spoken = 0
    st.spokenText = text
    const said = ++st.said
    // Resolves when it has played (or was stopped): the end, when no report of it came (a last
    // piece with nothing to speak, such as an emoji or an action).
    st.speaker.say(text).then(() => {
      if (st.said === said) st.spoken = text.length
    }, (e) => {
      st.error = `${NAMES[st.engine]}: ${e instanceof Error ? e.message : String(e)}`
    })
  }
  return { speaking: st.speaker.speaking, level: st.speaker.level(), status: st.error || st.status, spoken: st.spoken, error: st.error }
}
