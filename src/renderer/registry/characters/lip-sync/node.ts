import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { avatarOf } from '@/services/visual/avatars'
import { voiceMouthOf } from '@/services/audio/voiceMouths'
import type { Avatar } from '@hackbuild/avatar/three'
import type { LipFrame, LipSync } from '@hackbuild/lipsync'
import type { ArticulatorFrame } from '@hackbuild/lipsync/articulatory'

/**
 * Lip Sync (parity plan 6.4): an avatar's mouth moves with a sound. From a bellows voice (Speak,
 * Singer, Vocal Keys, Beatbox) it follows the jaw, lips and tongue the voice is actually sounding,
 * by `@hackbuild/lipsync`'s articulatory map; from any other audio (a microphone, a file, a TTS
 * voice) it reads the level and the vowel colour of the sound. A voice it can't hear (the system
 * voice speaks outside the page) it follows by its words: Text, and Text to Speech's Spoken and
 * Speaking, shape each word from its spelling as the voice reaches it (1.11.0 D). It writes the five
 * VRM mouth shapes (aa, ih, ou, ee, oh), which every avatar has or maps.
 */

interface LipLib {
  LipSync: typeof import('@hackbuild/lipsync').LipSync
  drive: typeof import('@hackbuild/lipsync').drive
  rms: typeof import('@hackbuild/lipsync').rms
  bandsFromSpectrum: typeof import('@hackbuild/lipsync').bandsFromSpectrum
  articulatoryFrame: typeof import('@hackbuild/lipsync/articulatory').articulatoryFrame
}

let loading: Promise<LipLib> | null = null
let lib: LipLib | null = null

export function loadLipSync(): Promise<LipLib> {
  if (!loading) {
    const p = Promise.all([import('@hackbuild/lipsync'), import('@hackbuild/lipsync/articulatory')]).then(
      ([core, art]) =>
        (lib = { LipSync: core.LipSync, drive: core.drive, rms: core.rms, bandsFromSpectrum: core.bandsFromSpectrum, articulatoryFrame: art.articulatoryFrame }),
    )
    loading = p
    p.catch(() => {
      if (loading === p) loading = null
    })
  }
  return loading
}

const VOWELS = ['aa', 'ih', 'ou', 'ee', 'oh'] as const
const FFT = 1024

interface LipState {
  avatar: Avatar | null
  lip: LipSync
  t: number
  audio: Tone.ToneAudioNode | null
  analyser: AnalyserNode | null
  wave: Float32Array<ArrayBuffer>
  spectrum: Uint8Array<ArrayBuffer>
  /** Writing the mouth: between words it closes it once and lets go (a camera mouth or an expression shows). */
  speaking: boolean
  /** Following a voice by its words: the text, where each word starts, the next one to say. */
  words: { text: string; starts: number[]; words: string[]; next: number; voiced: boolean; spoken: number } | null
}

/**
 * Words mode: each word goes on the timeline as the voice reaches it (its mouth from its spelling,
 * its length from its letters, until the next word). A new text waits while the voice is still on
 * the old one (a reply streams in while the last is said), and is taken when the voice ends or starts
 * over (Spoken drops); then it begins from the word the voice is at. The voice ending closes the mouth.
 */
function followWords(st: LipState, text: string, spoken: number, voiced: boolean): void {
  let w = st.words
  if (!w || (w.text !== text && (!w.voiced || spoken < w.spoken))) {
    if (w?.voiced) st.lip.stop()
    const found = [...text.matchAll(/\S+/g)]
    w = st.words = { text, starts: found.map((m) => m.index ?? 0), words: found.map((m) => m[0]), next: 0, voiced: false, spoken }
  }
  w.spoken = spoken
  if (voiced && !w.voiced) {
    st.lip.stop()
    w.next = 0
    while (w.next + 1 < w.starts.length && w.starts[w.next + 1] <= spoken) w.next++
    if (w.next < w.words.length) st.lip.push({ type: 'word', time: st.t, text: w.words[w.next++] })
  } else if (voiced) {
    while (w.next < w.starts.length && w.starts[w.next] <= spoken) st.lip.push({ type: 'word', time: st.t, text: w.words[w.next++] })
  } else if (w.voiced) {
    st.lip.push({ type: 'end', time: st.t })
  }
  w.voiced = voiced
}

function closeMouth(avatar: Avatar | null): void {
  if (avatar) for (const v of VOWELS) avatar.expressions.setValue(v, 0)
}

function unlisten(st: LipState): void {
  if (st.audio && st.analyser) {
    try {
      st.audio.disconnect(st.analyser)
    } catch {
      /* already gone */
    }
  }
  st.audio = null
}

export const lipStates = defineNodeState<LipState>({
  label: 'lip-sync',
  dispose: (st) => {
    unlisten(st)
    closeMouth(st.avatar)
  },
})

/** Listen to `audio` (level mode): an analyser on the audio context, connected once per source. */
function listen(st: LipState, audio: Tone.ToneAudioNode | null): void {
  if (st.audio === audio) return
  unlisten(st)
  if (!audio) return
  if (!st.analyser) {
    st.analyser = Tone.getContext().rawContext.createAnalyser()
    st.analyser.fftSize = FFT
  }
  audio.connect(st.analyser)
  st.audio = audio
}

const definition: NodeDefinition = {
  id: 'lip-sync',
  name: 'Lip Sync',
  version: '1.0.0',
  category: 'characters',
  description: 'Moves an avatar\'s mouth with a voice: the exact mouth of a bellows voice, or any sound by its level',
  icon: 'mic-vocal',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'From an Avatar (or Alive)' },
    { id: 'audio', type: 'audio', label: 'Voice', description: 'Speak, Singer, Vocal Keys or Beatbox for an exact mouth; any audio by its level' },
    { id: 'strength', type: 'number', label: 'Strength', description: 'Overrides the control, 0–1' },
    {
      id: 'text',
      type: 'string',
      label: 'Text',
      description: "What a voice Lip Sync can't hear is saying (the system voice): Speech Actions' Say, or Text to Speech's text. With Spoken and Speaking",
    },
    { id: 'spoken', type: 'number', label: 'Spoken', description: "Text to Speech's Spoken: each word's mouth as the voice reaches it. Needs Speaking" },
    { id: 'speaking', type: 'boolean', label: 'Speaking', description: "Text to Speech's Speaking: when the voice starts and stops. Needs Spoken" },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'The same avatar: on to Scene 3D' },
    { id: 'open', type: 'number', label: 'Open', description: 'How open the mouth is, 0–1' },
    { id: 'vowel', type: 'string', label: 'Vowel', description: 'The strongest mouth shape now: aa, ih, ou, ee, oh, or empty when closed' },
    { id: 'source', type: 'string', label: 'Source', description: 'voice (a bellows voice\'s own mouth), level (read from the sound), words (from Text and Spoken) or silent' },
  ],
  controls: [
    { id: 'strength', type: 'slider', label: 'Strength', default: 1, description: 'How far the mouth moves', props: { min: 0, max: 1, step: 0.01 } },
    {
      id: 'mode', type: 'select', label: 'Read', default: 'auto', description: 'Auto follows a bellows voice\'s mouth when the audio is one, and the level otherwise',
      props: { options: [{ value: 'auto', label: 'Auto' }, { value: 'level', label: 'Level only' }] },
    },
    { id: 'sensitivity', type: 'slider', label: 'Sensitivity', default: 4, description: 'Level mode: how much a quiet sound opens the mouth', props: { min: 0.5, max: 20, step: 0.1 } },
  ],
  tags: ['lip sync', 'lipsync', 'mouth', 'visemes', 'talking', 'speech', 'avatar', 'character', 'vtuber', 'puppet', 'voice'],
  info: {
    overview:
      'Makes an avatar talk or sing. Wire the avatar into Avatar and a sound into Voice. A bellows voice (Speak, Singer, Vocal Keys, Beatbox) gives the exact mouth it is sounding, jaw, lips and tongue; any other sound (a microphone, a music file, text to speech) moves the mouth by its loudness and vowel colour, with Sensitivity for quiet sources. The mouth shapes are the five every VRM has (aa, ih, ou, ee, oh); other avatars map them.',
    tips: [
      'Speak → Lip Sync for a talking head: the mouth matches every word, because it reads the voice itself.',
      'The Voice wire only listens: send the voice to an Audio Output too to hear it.',
      'Open and Vowel are outputs: light a mouth LED or drive a shader with them.',
      'Works with Alive: its face keeps the mood while Lip Sync moves the mouth. Between words Lip Sync lets go of the mouth, so a Face → Avatar or the Avatar\'s Expression shows.',
      "Text to Speech's system voice can't be heard by the page: wire the text it says into Text, and its Spoken and Speaking, and the mouth shapes each word as the voice reaches it.",
    ],
    pairsWith: ['avatar', 'avatar-presence', 'bellows-speak', 'bellows-singer', 'audio-input', 'text-to-speech', 'speech-actions'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const out = new Map<string, unknown>([['object', obj ?? null], ['open', 0], ['vowel', ''], ['source', 'silent']])
  const handle = obj ? avatarOf(obj) : null
  if (obj && !handle) out.set('_error', 'Wire an Avatar into Avatar (a plain 3D model has no mouth shapes)')
  const l = lib
  if (!l) {
    void loadLipSync()
    return out
  }

  let st = lipStates.get(ctx.nodeId)
  if (!st) {
    st = { avatar: null, lip: new l.LipSync(), t: 0, audio: null, analyser: null, wave: new Float32Array(FFT), spectrum: new Uint8Array(FFT / 2), speaking: false, words: null }
    lipStates.set(ctx.nodeId, st)
  }
  const avatar = handle?.avatar ?? null
  if (st.avatar !== avatar) {
    closeMouth(st.avatar)
    st.avatar = avatar
  }

  const dt = Math.min(0.1, Math.max(0, ctx.deltaTime))
  st.t += dt
  const audio = (ctx.inputs.get('audio') as Tone.ToneAudioNode | null | undefined) ?? null
  // A bellows voice's own mouth, when it reads one out (Mouth Voice doesn't, nor a voice with Mouth
  // Outputs off): those, and any other audio, are followed by their level.
  const voice = ctx.str('mode', 'auto') === 'level' ? null : voiceMouthOf(audio)

  let frame: LipFrame
  if (voice) {
    unlisten(st)
    frame = l.articulatoryFrame(voice as unknown as ArticulatorFrame)
    out.set('source', frame.source === 'silent' ? 'silent' : 'voice')
  } else {
    listen(st, audio)
    if (st.audio && st.analyser) {
      st.analyser.getFloatTimeDomainData(st.wave)
      st.analyser.getByteFrequencyData(st.spectrum)
      st.lip.opts.gain = Math.max(0.1, ctx.num('sensitivity', 4))
      st.lip.setLevel(l.rms(st.wave), l.bandsFromSpectrum(st.spectrum, st.analyser.context.sampleRate, FFT))
    } else {
      st.lip.setLevel(0)
    }
    // Spoken stays at the end after the voice stops, so it can't say when a voice speaks: Speaking does.
    if (ctx.inputs.has('spoken') && ctx.inputs.has('speaking')) {
      followWords(st, ctx.str('text'), Math.max(0, ctx.num('spoken')), ctx.level('speaking'))
    }
    frame = st.lip.update(st.t, dt)
    out.set('source', frame.source === 'silent' ? 'silent' : frame.source === 'timeline' ? 'words' : 'level')
  }

  const strength = Math.min(1, Math.max(0, ctx.num('strength', 1)))
  const quiet = frame.source === 'silent' && VOWELS.every((v) => frame.vowels[v] < 1e-3)
  if (avatar && !quiet) l.drive({ setValue: (name, w) => avatar.expressions.setValue(name, w * strength) }, frame, 'vrm')
  else if (st.speaking) closeMouth(avatar)
  st.speaking = !!avatar && !quiet

  let top = ''
  let best = 0.05
  for (const v of VOWELS) {
    if (frame.vowels[v] > best) {
      best = frame.vowels[v]
      top = v
    }
  }
  out.set('open', Math.min(1, Math.max(0, frame.open)))
  out.set('vowel', top)
  return out
}

export default defineNode({ definition, executor })
