import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import {
  configureSinger,
  readSinger,
  routeSinger,
  vocalSyllables,
  vocalVowel,
  vocalKeyDown,
  vocalKeyUp,
  vocalBend,
  vocalHeld,
} from './bellows-singer/singerManager'
import { resolveSingerConfig, writeVoiceOutputs } from './bellows-singer/voiceConfig'
import declaration, { DEFAULT_VOICE } from '@/registry/audio/bellows-vocal-keys/node'

interface KeysState {
  index: number
  lyricsKey: string
  prevGate: boolean
  prevNote: number
  /** Context-free release time for a trigger one-shot (performance.now ms), 0 when none. */
  oneShotUntil: number
  lastSyllable: string
}

const keyState = defineNodeState<KeysState>({ label: 'bellows-vocal-keys' })
const freshKeys = (): KeysState => ({
  index: 0, lyricsKey: '', prevGate: false, prevNote: -1, oneShotUntil: 0, lastSyllable: '',
})

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = !!ctx.connectedOutputs?.has('audio')
  const cfg = resolveSingerConfig(ctx.controls, DEFAULT_VOICE)
  cfg.send = 0
  configureSinger(ctx.nodeId, cfg)

  const st = keyState.getOrCreate(ctx.nodeId, freshKeys)
  const mode = ctx.str('mode', 'lyrics') === 'vowel' ? 'vowel' : 'lyrics'
  const lyrics = ctx.str('lyrics', '').trim()
  const legato = ctx.bool('legato', false)
  const note = Math.max(0, Math.min(127, Math.round(ctx.num('note', 60))))
  const velRaw = ctx.num('velocity', 100)
  const vel = clamp01(velRaw > 1 ? velRaw / 127 : velRaw)

  const syllables = mode === 'lyrics' && lyrics ? vocalSyllables(ctx.nodeId, lyrics) : null
  if (mode === 'lyrics' && lyrics !== st.lyricsKey) {
    st.lyricsKey = lyrics
    st.index = 0
  }
  if (ctx.trig('reset')) st.index = 0

  /** The next sound to sing (advancing the lyric), or null while loading / at the end. */
  const nextPhones = () => {
    if (mode === 'vowel') return vocalVowel(ctx.nodeId, ctx.str('vowel', 'ɑ'))
    if (!syllables || syllables.length === 0) return null
    if (st.index >= syllables.length) {
      if (!ctx.bool('loop', true)) return null
      st.index = 0
    }
    const p = syllables[st.index]
    st.index++
    return p
  }

  const gate = ctx.level('gate')
  const now = performance.now()
  if (gate && !st.prevGate) {
    const p = nextPhones()
    if (p) { vocalKeyDown(ctx.nodeId, p, note, vel, false); st.lastSyllable = p.text }
    st.prevNote = note
  } else if (gate && note !== st.prevNote) {
    // a new key while the gate stays high (MIDI legato playing)
    if (legato) {
      if (mode === 'vowel') vocalBend(ctx.nodeId, note)
      else {
        const p = nextPhones()
        if (p) { vocalKeyDown(ctx.nodeId, p, note, vel, true); st.lastSyllable = p.text }
      }
    } else {
      const p = nextPhones()
      if (p) { vocalKeyDown(ctx.nodeId, p, note, vel, false); st.lastSyllable = p.text }
    }
    st.prevNote = note
  } else if (!gate && st.prevGate) {
    vocalKeyUp(ctx.nodeId)
  }
  st.prevGate = gate

  if (ctx.trig('trigger')) {
    const p = nextPhones()
    if (p) {
      vocalKeyDown(ctx.nodeId, p, note, vel, false)
      st.lastSyllable = p.text
      st.oneShotUntil = now + Math.max(0.05, Math.min(4, ctx.num('length', 0.4))) * 1000
    }
  }
  if (st.oneShotUntil && now >= st.oneShotUntil) {
    st.oneShotUntil = 0
    if (!gate) vocalKeyUp(ctx.nodeId)
  }

  const r = readSinger(ctx.nodeId)
  const out = new Map<string, unknown>()
  const isHeld = vocalHeld(ctx.nodeId)
  writeVoiceOutputs(out, { ...r, busy: isHeld, done: false })
  out.delete('busy')
  out.delete('done')
  out.delete('sounding')
  out.set('held', isHeld)
  out.set('syllable', st.lastSyllable)
  out.set('syllableIndex', st.index)
  out.set('audio', routeSinger(ctx.nodeId, wired))
  return out
}

export default defineNode({ ...declaration, executor })
