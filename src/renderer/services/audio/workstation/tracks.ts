/**
 * The Bellows Workstation's tracks: how many instruments play, what each one plays and on which
 * sound. The composer writes parts (kick … arp) for the whole band; a track takes a role, plays
 * that role's notes on its own bellows instrument, and has its own level, pan, octave, density
 * and reverb, like a strip on the bellows workbench. Tracks can share a role (two leads an octave
 * apart), and the Harmony role follows the lead a third below in the key.
 *
 * Pure (no bellows, no stores): the node, its panel and the manager all read it.
 */
import { SCALES, euclid, styleOf, type Bar, type Part, type Style } from './composer'
import { ENGINES, PRESETS } from '@/registry/audio/bellows-instrument/engineParams'

export type Role = 'drums' | 'bass' | 'chords' | 'pad' | 'lead' | 'harmony' | 'arp'

export interface RoleInfo {
  id: Role
  label: string
  /** The composer parts this role plays (Pad and Harmony are made from the chords and the lead). */
  parts: Part[]
  /** The part whose energy threshold brings this role in (arrangement). */
  enter: Part
  /** Reverb send a new track starts with. */
  reverb: number
  /** Delay send a new track starts with. */
  delay: number
}

export const ROLES: readonly RoleInfo[] = [
  { id: 'drums', label: 'Drums', parts: ['kick', 'snare', 'hat', 'clap'], enter: 'kick', reverb: 0.1, delay: 0.06 },
  { id: 'bass', label: 'Bass', parts: ['bass'], enter: 'bass', reverb: 0, delay: 0 },
  { id: 'chords', label: 'Chords', parts: ['chords'], enter: 'chords', reverb: 0.35, delay: 0.05 },
  { id: 'pad', label: 'Pad', parts: [], enter: 'chords', reverb: 0.5, delay: 0.05 },
  { id: 'lead', label: 'Lead', parts: ['lead'], enter: 'lead', reverb: 0.35, delay: 0.2 },
  { id: 'harmony', label: 'Harmony', parts: [], enter: 'lead', reverb: 0.35, delay: 0.2 },
  { id: 'arp', label: 'Arpeggio', parts: ['arp'], enter: 'arp', reverb: 0.2, delay: 0.3 },
]
export const roleInfo = (r: Role): RoleInfo => ROLES.find((x) => x.id === r) ?? ROLES[0]
const isRole = (r: unknown): r is Role => ROLES.some((x) => x.id === r)

export const MAX_TRACKS = 8

export interface Track {
  /** Stable within the node: names the track's level inlet. */
  id: string
  role: Role
  /** A bellows preset or engine id; '' plays the style's choice for the role. */
  sound: string
  /** 0 … 1.5, on top of the instrument's own trim. */
  level: number
  /** -1 (left) … 1 (right). */
  pan: number
  /** Octaves up or down, -2 … 2 (not for drums). */
  octave: number
  /** Share of the role's notes this track plays, 0 … 1, the same ones every pass. */
  density: number
  /** Reverb send, 0 … 1. */
  reverb: number
  /** Delay send, 0 … 1 (echoes in time with the song). */
  delay: number
  /**
   * Its own rhythm: hits spread evenly over the bar's 16 steps (Euclidean), rotated by `rot`; 0
   * plays the composer's rhythm for the role. Drums: the hats (kick and snare keep the groove).
   */
  hits: number
  rot: number
  /** Engine settings by macro key (see `macrosFor`); a key not set keeps the instrument's own. */
  macros: Record<string, number>
  mute: boolean
  solo: boolean
}

export function newTrack(role: Role, id: string): Track {
  const r = roleInfo(role)
  return { id, role, sound: '', level: 1, pan: 0, octave: 0, density: 1, reverb: r.reverb, delay: r.delay, hits: 0, rot: 0, macros: {}, mute: false, solo: false }
}

// ── Macros: two or three settings per engine, the bellows workbench's picks ──────────────────

export interface Macro {
  /** The key in `Track.macros`: the param, or `part.param` for one drum of the kit. */
  key: string
  label: string
  param: string
  min: number
  max: number
  /** The drum it sets (a kit), or every voice of the track. */
  target?: Part
}

const M = (label: string, param: string, min: number, max: number, target?: Part): Macro =>
  ({ key: target ? `${target}.${param}` : param, label, param, min, max, ...(target ? { target } : {}) })

const ENGINE_MACROS: Record<string, Macro[]> = {
  va: [M('Cutoff', 'cutoff', 120, 12000), M('Resonance', 'resonance', 0, 0.95), M('Env amount', 'envAmount', 0, 5)],
  fm: [M('Brightness', 'brightness', 0, 2), M('Feedback', 'feedback', 0, 1), M('Decay', 'decay', 0.05, 4)],
  additive: [M('Rolloff', 'rolloff', 0.3, 1), M('Inharmonic', 'inharm', 0, 0.02), M('Decay', 'decay', 0.1, 12)],
  wavetable: [M('Position', 'position', 0, 1), M('Scan', 'scanDepth', 0, 1), M('Cutoff', 'cutoff', 120, 14000)],
  pluck: [M('Damping', 'damp', 0, 1), M('Pick', 'pickPos', 0.02, 0.95), M('Decay', 'decay', 0.2, 8)],
  string: [M('Damping', 'damp', 0, 1), M('Sustain', 'sustain', 0, 1), M('Bow', 'bow', 0, 1)],
  tube: [M('Breath', 'breath', 0, 1), M('Noise', 'noise', 0, 1)],
  modal: [M('Brightness', 'brightness', 0, 1), M('Decay', 'decay', 0.1, 10), M('Strike', 'strikeHardness', 0, 1)],
  westcoast: [M('Fold', 'foldAmount', 0, 1), M('Colour', 'lpgColor', 0, 1), M('LPG decay', 'lpgDecay', 0.02, 3)],
  formant: [M('Vowel', 'vowel', 0, 4), M('Breath', 'breath', 0, 1), M('Vibrato', 'vibratoDepth', 0, 2)],
  harmonic: [M('Brightness', 'brightness', 0, 1), M('Even/odd', 'evenOdd', 0, 1), M('Noise', 'noiseMix', 0, 1)],
}
const KIT_MACROS: Macro[] = [M('Kick drive', 'drive', 0, 10, 'kick'), M('Snare tone', 'tone', 0, 1, 'snare'), M('Hat decay', 'decay', 0.02, 0.35, 'hat')]

/** The bellows engine a sound runs on (a preset's engine, or the engine itself). */
export function engineOf(sound: string): string {
  return PRESETS.find((p) => p.id === sound)?.engineId ?? (ENGINES.includes(sound) ? sound : '')
}

/** The macros a track offers: the kit's three for a drum kit, else its engine's. */
export function macrosFor(track: Track, style: Style | string): Macro[] {
  if (track.role === 'drums' && !track.sound) return KIT_MACROS
  return ENGINE_MACROS[engineOf(soundFor(track, style))] ?? []
}

/**
 * The notes a track with its own rhythm plays at `step`: nothing off its pattern; on it, what its
 * role is playing then (the composer's note sounding, or the latest in the bar), or the bar's
 * chord when the role is silent. Lengths run to the track's next hit.
 */
export function euclidNotes(track: Track, bar: Bar, step: number): Array<{ midi: number; vel: number; len: number }> {
  if (track.hits <= 0 || track.role === 'drums') return []
  const pat = euclid(track.hits, 16, track.rot)
  if (!pat[step]) return []
  let next = 1
  while (next < 16 && !pat[(step + next) % 16]) next++
  const index = pat.slice(0, step).filter(Boolean).length
  const voicing = bar.chord.midi
  const latest = (part: Part) => {
    let best: Bar['events'][number] | null = null
    for (const e of bar.events) if (e.part === part && e.step <= step && (!best || e.step >= best.step)) best = e
    return best
  }
  switch (track.role) {
    case 'bass': {
      const e = latest('bass')
      const root = e ? e.midi : voicing[0] - 12 * Math.ceil(Math.max(0, voicing[0] - 52) / 12)
      return [{ midi: root, vel: 0.8, len: Math.min(next, 4) }]
    }
    case 'chords':
    case 'pad':
      return voicing.map((m) => ({ midi: m, vel: track.role === 'pad' ? 0.5 : 0.58, len: next }))
    case 'lead':
    case 'harmony': {
      const e = latest('lead')
      return [{ midi: e ? e.midi : voicing[index % voicing.length] + 12, vel: 0.66, len: Math.min(next, 4) }]
    }
    case 'arp': {
      const tones = [...voicing, ...voicing.map((m) => m + 12)]
      return [{ midi: tones[index % tones.length], vel: 0.45, len: 1 }]
    }
  }
  return []
}

/** The hats a drum track with its own rhythm plays at `step` (accents on the beat). */
export function euclidHat(track: Track, step: number): { midi: number; vel: number } | null {
  if (track.role !== 'drums' || track.hits <= 0) return null
  return euclid(track.hits, 16, track.rot)[step] ? { midi: 42, vel: step % 4 === 0 ? 0.68 : 0.44 } : null
}

/** The band a new Workstation starts with (and what a 1.0 node's part switches became). */
export function defaultTracks(): Track[] {
  return (['drums', 'bass', 'chords', 'lead', 'arp'] as Role[]).map((r, i) => newTrack(r, `t${i + 1}`))
}

/** An id no track in the list has (t1, t2 …). */
export function nextTrackId(tracks: readonly Track[]): string {
  const used = new Set(tracks.map((t) => t.id))
  for (let i = 1; ; i++) if (!used.has(`t${i}`)) return `t${i}`
}

const num = (v: unknown, lo: number, hi: number, dflt: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt
}
const SOUND_RE = /^[a-z0-9][a-z0-9-]{0,40}$/

/**
 * A usable track list from saved data or a wired Tracks input: anything that isn't a list of
 * tracks gives the defaults, bad fields fall back, at most MAX_TRACKS, ids made unique. A track
 * may be given as just a role name ('lead'), or as an object with any of the fields.
 */
export function normalizeTracks(raw: unknown): Track[] {
  if (!Array.isArray(raw) || raw.length === 0) return defaultTracks()
  const out: Track[] = []
  for (const item of raw.slice(0, MAX_TRACKS)) {
    const o = (typeof item === 'string' ? { role: item } : item) as Partial<Record<keyof Track, unknown>> | null
    if (!o || typeof o !== 'object' || !isRole(o.role)) continue
    const id = typeof o.id === 'string' && /^[a-z0-9_-]{1,12}$/i.test(o.id) && !out.some((t) => t.id === o.id) ? o.id : nextTrackId(out)
    const base = newTrack(o.role, id)
    out.push({
      ...base,
      sound: typeof o.sound === 'string' && (o.sound === '' || SOUND_RE.test(o.sound)) ? o.sound : '',
      level: num(o.level, 0, 1.5, base.level),
      pan: num(o.pan, -1, 1, 0),
      octave: Math.round(num(o.octave, -2, 2, 0)),
      density: num(o.density, 0, 1, 1),
      reverb: num(o.reverb, 0, 1, base.reverb),
      delay: num(o.delay, 0, 1, base.delay),
      hits: Math.round(num(o.hits, 0, 16, 0)),
      rot: Math.round(num(o.rot, 0, 15, 0)),
      macros: cleanMacros(o.macros),
      mute: o.mute === true,
      solo: o.solo === true,
    })
  }
  return out.length ? out : defaultTracks()
}

/** Saved macros: finite numbers under keys that could be a macro ('cutoff', 'hat.decay'). */
function cleanMacros(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^([a-z]+\.)?[a-zA-Z]{1,24}$/.test(k) && typeof v === 'number' && Number.isFinite(v)) out[k] = v
  }
  return out
}

/** Tracks that sound: the soloed ones if any are, else every track not muted (mute wins over solo). */
export function audibleTracks(tracks: readonly Track[]): Track[] {
  const soloing = tracks.some((t) => t.solo && !t.mute)
  return tracks.filter((t) => !t.mute && (!soloing || t.solo))
}

/** What a track plays on: its own sound, or the style's choice for its role. */
export function soundFor(track: Track, style: Style | string): string {
  if (track.sound) return track.sound
  const s = typeof style === 'string' ? styleOf(style) : style
  switch (track.role) {
    case 'drums': return 'kit'
    case 'pad': return s.chords === 'pad' ? s.sound.chords : 'motion-pad'
    case 'harmony': return s.sound.lead
    default: return s.sound[track.role]
  }
}

/** The bellows voices a track needs, by the part each one plays (a drum kit is four voices). */
export function voicesFor(track: Track, style: Style | string): Array<[Part | 'any', string]> {
  const sound = soundFor(track, style)
  if (track.role !== 'drums') return [['any', sound]]
  const s = typeof style === 'string' ? styleOf(style) : style
  // A drums track plays the kit; a sound chosen for it replaces every drum (a tom kit, a noise kit).
  return (['kick', 'snare', 'hat', 'clap'] as Part[]).map((p) => [p, track.sound || s.sound[p]])
}

/** The node's per-track level inlets, one a track, named after the track. */
export function trackPorts(tracks: readonly Track[]): Array<{ id: string; type: 'number'; label: string }> {
  const count = new Map<Role, number>()
  for (const t of tracks) count.set(t.role, (count.get(t.role) ?? 0) + 1)
  const seen = new Map<Role, number>()
  return tracks.map((t) => {
    const n = (seen.get(t.role) ?? 0) + 1
    seen.set(t.role, n)
    const name = roleInfo(t.role).label + ((count.get(t.role) ?? 0) > 1 ? ` ${n}` : '')
    return { id: `level_${t.id}`, type: 'number', label: `${name} Level` }
  })
}

/** A track's name for people: its role, numbered when the role is used twice. */
export function trackName(tracks: readonly Track[], track: Track): string {
  const same = tracks.filter((t) => t.role === track.role)
  return roleInfo(track.role).label + (same.length > 1 ? ` ${same.indexOf(track) + 1}` : '')
}

/**
 * The note `steps` scale degrees from `midi` in the key (tonic pitch class, scale name): -2 is a
 * third below. A note outside the scale moves from the nearest scale note below it.
 */
export function diatonicShift(midi: number, tonicPc: number, scale: string, steps: number): number {
  const sc = SCALES[scale] ?? SCALES.major
  const rel = midi - tonicPc
  const octave = Math.floor(rel / 12)
  const pc = rel - octave * 12
  let deg = 0
  for (let i = 0; i < sc.length; i++) if (sc[i] <= pc) deg = i
  const d = deg + steps
  const o = Math.floor(d / sc.length)
  return tonicPc + (octave + o) * 12 + sc[d - o * sc.length]
}

/** Whether a track keeps the note at (bar, step, n-th note there): stable, so a pass repeats. */
export function keepsNote(track: Track, seed: string, bar: number, step: number, n: number): boolean {
  if (track.density >= 1) return true
  if (track.density <= 0) return false
  let h = 2166136261
  for (const c of `${seed}|${track.id}|${bar}|${step}|${n}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return ((h >>> 0) % 10000) / 10000 < track.density
}
