import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  configureVoice,
  queueNote,
  setMonoGate,
  routeChannel,
  getVoice,
} from '@/registry/audio/bellows-instrument/bellowsManager'
import { readMacros, type VoiceConfig } from '@/registry/audio/bellows-instrument/engineParams'
import declaration from '@/registry/audio/synth/node'
import { SYNTH_SOUNDS } from '@/registry/audio/synth/sounds'

const SOUND_BY_VALUE = new Map(SYNTH_SOUNDS.map((s) => [s.value, s]))

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

/** Control map → bellows voice config. Pure (tested). */
export function synthVoiceConfig(controls: Map<string, unknown>): VoiceConfig {
  const n = (id: string, d: number) => {
    const v = controls.get(id)
    return typeof v === 'number' && Number.isFinite(v) ? v : d
  }
  const sound = SOUND_BY_VALUE.get(String(controls.get('instrument') ?? 'sine')) ?? SYNTH_SOUNDS[0]
  // -6 dB (the old default) lands near bellows' usual 0.8 level.
  const gain = clamp(1.6 * Math.pow(10, n('volume', -6) / 20), 0, 2)
  const base = { insertFx: null, fxParams: {}, send: 0, gain, pan: 0 }
  if (sound.preset) return { ...base, preset: sound.preset, engine: 'va', params: {}, macros: readMacros(controls) }

  const env = {
    attack: clamp(n('attack', 0.01), 0.001, 10),
    decay: clamp(n('decay', 0.2), 0.001, 10),
    sustain: clamp(n('sustain', 0.7), 0, 1),
    release: clamp(n('release', 0.4), 0.001, 10),
  }
  const cutoff = clamp(n('cutoff', 2000), 20, 20000)
  // The old knob was a filter Q (0.1–30); bellows wants 0–1.
  const resonance = clamp(n('resonance', 1) / 12, 0, 0.95)
  switch (sound.value) {
    case 'moog':
      return { ...base, preset: '', engine: 'va', params: {
        shape: 0, detune: 4, sub: 0.35, filterType: 0, cutoff: Math.min(cutoff, 8000), resonance,
        envAmount: n('filterEnv', 0.5) * 4, fAttack: 0.002, fDecay: Math.max(0.05, env.decay), fSustain: 0.2, fRelease: env.release,
        ...env, velFilter: 1,
      } }
    case 'pad':
      return { ...base, preset: '', engine: 'va', params: {
        shape: 0, detune: clamp(n('detune', 10) * 2, 0, 100), sub: 0.15, filterType: 1, cutoff, resonance: 0.1,
        envAmount: 0.6, fAttack: Math.max(0.2, env.attack), fDecay: 1, fSustain: 0.6, fRelease: env.release,
        drift: 0.4, ...env,
      } }
    case 'pluck':
      return { ...base, preset: '', engine: 'pluck', params: {
        damp: clamp(1 - n('brightness', 0.5), 0, 1), pickPos: 0.22, exciteType: 0,
        decay: clamp(0.4 + (1 - n('damping', 0.5)) * 5, 0.05, 20), level: 0.9,
      } }
    default: // sine
      return { ...base, preset: '', engine: 'va', params: {
        shape: 3, detune: 0, sub: 0, filterType: 1, cutoff: 16000, resonance: 0, envAmount: 0, ...env, velLevel: 0.6,
      } }
  }
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const wired = !!ctx.connectedOutputs?.has('audio')
  configureVoice(ctx.nodeId, synthVoiceConfig(ctx.controls))

  const note = ctx.num('note', 60)
  const velRaw = ctx.num('velocity', 100)
  const vel = clamp(velRaw > 1 ? velRaw / 127 : velRaw, 0, 1)

  if (ctx.trig('trigger')) queueNote(ctx.nodeId, note, vel)
  // Level-based gate in the shared manager: holds exactly one note id, follows note changes while
  // held, and always releases the note it is actually holding.
  setMonoGate(ctx.nodeId, ctx.level('gate'), note, vel)

  const audio = routeChannel(ctx.nodeId, getVoice(ctx.nodeId)?.instrument ?? null, wired)
  return new Map<string, unknown>([['audio', audio]])
}

export default defineNode({ ...declaration, executor })
