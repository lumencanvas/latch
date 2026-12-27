/** What Bellows Singer sings: a melody read, fitted to the words, or made up for them. Pure. */
import type { SingNote } from 'bellows-voice'
import { IMPROV_SCALES } from '@/registry/audio/bellows-singer/voiceNodeShared'

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)

// ── Melody parsing (bellows-singer) ──────────────────────────────────────────
const NOTE_NAME = /^[A-Ga-g](#|b)?-?\d$/
const REST = new Set(['r', 'R', '-', '_', '.', 'rest'])

type Pitch = number | string | null

function pitchOf(v: unknown): Pitch | undefined {
  if (v === null) return null
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? clamp(Math.round(v), 0, 127) : null
  if (typeof v === 'string') {
    const t = v.trim()
    if (REST.has(t)) return null
    if (NOTE_NAME.test(t)) return t.charAt(0).toUpperCase() + t.slice(1)
    const n = Number(t)
    if (t !== '' && Number.isFinite(n)) return n >= 0 ? clamp(Math.round(n), 0, 127) : null
  }
  return undefined // unparseable → dropped
}

/**
 * PURE: a melody → bellows `SingNote[]`, every duration in SECONDS at the node's own tempo (so
 * a singer never depends on — or changes — the shared kernel's global bpm).
 *
 * Accepts a data array (MIDI numbers, note names like 'C#4', null/'-' for a rest, or
 * `{ note, beats }` objects) or a text melody: `C4 C4 G4 G4 A4:2 - G4` where `:n` sets that
 * note's length in beats and `-` / `r` is a rest.
 */
export function parseMelody(raw: unknown, beatsPerNote: number, bpm: number): SingNote[] {
  const secPerBeat = 60 / clamp(num(bpm, 100), 20, 400)
  const defBeats = clamp(num(beatsPerNote, 1), 1 / 16, 16)
  const notes: SingNote[] = []
  const push = (p: Pitch | undefined, beats: number) => {
    if (p === undefined) return
    notes.push({ note: p, dur: { seconds: clamp(beats, 1 / 32, 32) * secPerBeat } })
  }
  if (Array.isArray(raw)) {
    for (const item of raw as unknown[]) {
      if (item && typeof item === 'object') {
        const o = item as { note?: unknown; beats?: unknown }
        push(pitchOf(o.note ?? null), num(o.beats, defBeats))
      } else {
        push(pitchOf(item), defBeats)
      }
    }
    return notes
  }
  if (typeof raw === 'number') {
    push(pitchOf(raw), defBeats)
    return notes
  }
  if (typeof raw !== 'string') return notes
  for (const tok of raw.split(/[\s,]+/)) {
    if (!tok) continue
    const [p, b] = tok.split(':')
    const beats = b !== undefined && b !== '' && Number.isFinite(Number(b)) ? Number(b) : defBeats
    push(pitchOf(p), beats)
  }
  return notes
}

// ── Fitting a melody to the words ────────────────────────────────────────────

/** What the melody fitter needs to know about each sung syllable. */
export interface SyllableShape { stress: number; wordEnd: boolean; phraseEnd: boolean }

/**
 * PURE: repeat `notes` until there is one pitched note per syllable (rests are kept where they
 * fall and don't use a syllable). A melody already long enough is returned unchanged.
 */
export function loopNotesToFit(notes: SingNote[], syllables: number): SingNote[] {
  const pitched = (n: SingNote) => n.note !== null
  const have = notes.filter(pitched).length
  if (have === 0 || have >= syllables) return notes
  const out: SingNote[] = []
  let count = 0
  for (let i = 0; count < syllables && i < syllables * 4 + notes.length; i++) {
    const n = notes[i % notes.length]
    out.push(n)
    if (pitched(n)) count++
  }
  return out
}

function seededRng(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return () => { h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296 }
}

/**
 * PURE: make up a singable melody for a line. Each phrase arcs up and comes home: stressed syllables
 * sit higher and longer, steps are mostly small, the last syllable of a phrase lands on the root
 * (or the fifth mid-line) and is held. Same words in, same tune out (seeded from the text).
 */
export function improviseMelody(
  syls: SyllableShape[],
  opts: { root: number; scale: string; bpm: number; beat: number; seed: string },
): SingNote[] {
  const scale = IMPROV_SCALES[opts.scale] ?? IMPROV_SCALES.major
  const secPerBeat = 60 / clamp(opts.bpm, 20, 400)
  const beat = clamp(opts.beat, 1 / 8, 4)
  const rnd = seededRng(opts.seed)
  const toMidi = (deg: number) => {
    const oct = Math.floor(deg / scale.length)
    const i = ((deg % scale.length) + scale.length) % scale.length
    return clamp(opts.root + oct * 12 + scale[i], 36, 96)
  }
  const fifth = scale.indexOf(7) >= 0 ? scale.indexOf(7) : Math.floor(scale.length / 2)
  const out: SingNote[] = []
  // Split into phrases at phraseEnd (and keep phrases a breath long).
  let start = 0
  let deg = 0
  let phraseNo = 0
  for (let i = 0; i < syls.length; i++) {
    const endHere = syls[i].phraseEnd || i === syls.length - 1 || i - start >= 11
    if (!endHere) continue
    const len = i - start + 1
    const peak = scale.length - 1 + Math.round(rnd() * 3) // how high this phrase climbs
    const lastLine = i === syls.length - 1
    for (let k = 0; k < len; k++) {
      const s = syls[start + k]
      const t = len === 1 ? 1 : k / (len - 1)
      const arc = Math.sin(Math.PI * Math.min(1, t * 1.15)) // up, then home
      let target = Math.round(arc * peak * 0.75)
      if (s.stress > 0) target += 1
      // mostly stepwise from the last note
      const step = clamp(target - deg, -2, 3)
      deg += step === 0 && rnd() < 0.3 ? (rnd() < 0.5 ? 1 : -1) : step
      const isEnd = k === len - 1
      if (isEnd) deg = lastLine || phraseNo % 2 === 1 ? 0 : fifth
      let beats = s.stress > 0 ? beat : beat / 2
      if (s.wordEnd && !isEnd && rnd() < 0.25) beats *= 1.5
      if (isEnd) beats = beat * 2
      out.push({ note: toMidi(deg), dur: { seconds: beats * secPerBeat } })
    }
    start = i + 1
    phraseNo++
  }
  return out
}
