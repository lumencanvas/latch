/**
 * The Bellows Workstation's tracks: how many instruments play, what each one plays and on which
 * sound. The composer writes parts (kick … arp) for the whole band; a track takes a role, plays
 * that role's notes on its own bellows instrument, and has its own level, pan, octave, density
 * and reverb, like a strip on the bellows workbench. Tracks can share a role (two leads an octave
 * apart), and the Harmony role follows the lead a third below in the key.
 *
 * Pure (no bellows, no stores): the node, its panel and the manager all read it.
 */
import { SCALES, styleOf, type Part, type Style } from './composer'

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
}

export const ROLES: readonly RoleInfo[] = [
  { id: 'drums', label: 'Drums', parts: ['kick', 'snare', 'hat', 'clap'], enter: 'kick', reverb: 0.1 },
  { id: 'bass', label: 'Bass', parts: ['bass'], enter: 'bass', reverb: 0 },
  { id: 'chords', label: 'Chords', parts: ['chords'], enter: 'chords', reverb: 0.35 },
  { id: 'pad', label: 'Pad', parts: [], enter: 'chords', reverb: 0.5 },
  { id: 'lead', label: 'Lead', parts: ['lead'], enter: 'lead', reverb: 0.35 },
  { id: 'harmony', label: 'Harmony', parts: [], enter: 'lead', reverb: 0.35 },
  { id: 'arp', label: 'Arpeggio', parts: ['arp'], enter: 'arp', reverb: 0.2 },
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
  mute: boolean
  solo: boolean
}

export function newTrack(role: Role, id: string): Track {
  return { id, role, sound: '', level: 1, pan: 0, octave: 0, density: 1, reverb: roleInfo(role).reverb, mute: false, solo: false }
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
      mute: o.mute === true,
      solo: o.solo === true,
    })
  }
  return out.length ? out : defaultTracks()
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
