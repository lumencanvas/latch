/** A bellows-voice node's controls as the singer's settings, and its readout as outputs. Pure. */
import type { SingerConfig, SingerReadout } from './singerManager'
import { safeVoice, safeAccent, safeShape } from '@/registry/audio/bellows-singer/voiceData'

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)
const clamp01 = (v: number): number => clamp(Number.isFinite(v) ? v : 0, 0, 1)

/** PURE: a node's controls → the singer config. */
export function resolveSingerConfig(controls: Map<string, unknown>, defaultVoice: string): SingerConfig {
  return {
    voice: safeVoice(controls.get('voice'), defaultVoice),
    accent: safeAccent(controls.get('accent')),
    shape: safeShape(controls.get('shape')),
    gain: Math.max(0, num(controls.get('gain'), 0.8)),
    pan: clamp(num(controls.get('pan'), 0), -1, 1),
    send: clamp(num(controls.get('sendLevel'), 0), 0, 1),
    mouth: controls.get('mouth') !== false,
    dictionary: controls.get('dictionary') !== false,
  }
}

/** PURE: write the readout onto the node's outputs (held values before the first frame). */
export function writeVoiceOutputs(out: Map<string, unknown>, r: SingerReadout): void {
  const f = r.frame
  out.set('jaw', f ? clamp01(f.jaw / 2.6) : 0)
  out.set('mouthOpen', f ? clamp01(f.lipAperture / 2) : 0)
  out.set('lipRound', f ? clamp01(f.lipProtrusion / 1.4) : 0)
  out.set('lipWidth', f ? clamp01(f.lipWidth) : 0)
  out.set('nasal', f ? clamp01(f.velum / 1.2) : 0)
  out.set('voicing', f ? clamp01(f.glottal) : 0)
  out.set('tongueX', f && Number.isFinite(f.tongueBodyX) ? f.tongueBodyX : 0)
  out.set('tongueY', f && Number.isFinite(f.tongueBodyY) ? f.tongueBodyY : 0)
  out.set('phoneme', f?.phoneme ?? '')
  out.set('sounding', !!f?.sounding && r.busy)
  out.set('ipa', r.ipa)
  out.set('busy', r.busy)
  out.set('done', r.done ? 1 : 0)
}
