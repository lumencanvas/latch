import type { Bellows, Instrument, FxInput } from 'bellowsjs'
import { defineLifecycle } from '@/engine/nodeState'
import {
  acquireBellows, currentBellows, isStaleKernelError, kernelGeneration, registerKernelClient,
  releaseDirectPorts, releaseKernelIfIdle, routeChannel, sharedDelayBus, sharedReverbBus, tuneDelayBus,
} from '@/registry/audio/bellows-instrument/bellowsManager'
import { paramDefault } from '@/registry/audio/bellows-instrument/engineParams'
import { playedByCore } from './playedByCore'
import { compose, KEYS, styleOf, type ComposeOptions, type Part, type Piece } from './composer'
import { audibleTracks, diatonicShift, euclidHat, euclidNotes, keepsNote, macrosFor, roleInfo, voicesFor, type Track } from './tracks'

/**
 * Plays a composed piece on the shared bellows kernel: each track plays its role's notes on its own
 * bellows instruments (a drum track is four), scheduled sample-accurately from bellows' clock,
 * arranged live by energy (parts enter as it rises), and reporting what just sounded so a flow
 * can draw to it.
 */

export interface WorkstationConfig extends ComposeOptions {
  seed: string
  playing: boolean
  /** -1 … 1 shifts every section's energy; 0 plays the form as written. */
  energy: number
  tracks: Track[]
  level: number
  reverb: number
}

export interface Hit { part: Part; midi: number; vel: number; t: number }

/** Where a performance is in its piece: the live one, or an offline render's own copy. */
interface Cursor { piece: Piece | null; bar: number; step: number; cycle: number }

/** One bellows instrument of a track, with what it was built as and the mix last given to it. */
interface Voice {
  inst: Instrument
  sound: string
  trim: number
  mix: string
  /** Its engine and the params it was built with, to put a macro back when it's reset. */
  engine: string
  base: Record<string, number>
  /** Macro params last set on it. */
  applied: Record<string, number>
}

interface Rec {
  gen: number
  b: Bellows | null
  booting: boolean
  error: string | null
  /** The voices wanted when last built (style + every track's sounds): a change rebuilds. */
  sounds: string
  /** By `${trackId}:${part}` ('any' for a track's one instrument). */
  voices: Map<string, Voice>
  unsub: (() => void) | null
  pieceKey: string
  piece: Piece | null
  cfg: WorkstationConfig | null
  cycle: number
  bar: number
  step: number
  /** Scheduled ahead by the clock; handed to the flow once their time comes. */
  pending: Hit[]
  wired: boolean
  /** Last bass and lead notes heard, held between notes. */
  lastBass: number
  lastLead: number
  /** Set while this node is exporting: bellows' render replays the clock into it, not the live song. */
  render: Cursor | null
  /** When each track last played (its latest few scheduled times), for its light. */
  trackHits: Map<string, number[]>
  /** Positions scheduled ahead, with when they sound: the outputs report the one heard. */
  positions: Array<{ bar: number; step: number; t: number }>
  /** The position heard last. */
  heard: { bar: number; step: number }
}

const recs = new Map<string, Rec>()
/** How many times New Seed was pressed per node (seed, seed+1, seed+2 …). */
const seedBumps = new Map<string, number>()

export function bumpSeed(nodeId: string): void {
  seedBumps.set(nodeId, (seedBumps.get(nodeId) ?? 0) + 1)
}
export function seedBumpOf(nodeId: string): number {
  return seedBumps.get(nodeId) ?? 0
}
/** The nodes whose band was made for an export alone (the core plays the live one). */
const exportBands = new Set<string>()
registerKernelClient('bellows-workstation', () => [...recs.values()].filter((r) => r.unsub).length + exportBands.size)

const newRec = (): Rec => ({
  gen: -1, b: null, booting: false, error: null, sounds: '', voices: new Map(), unsub: null, pieceKey: '', piece: null,
  cfg: null, cycle: 0, bar: 0, step: 0, pending: [], wired: false, lastBass: 0, lastLead: 0, render: null,
  trackHits: new Map(),
  positions: [],
  heard: { bar: 0, step: 0 },
})

function errText(e: unknown): string {
  return String((e as { message?: string })?.message ?? e)
}

function disposeInstruments(rec: Rec, releaseSeconds: number): void {
  for (const v of rec.voices.values()) { try { v.inst.dispose({ releaseSeconds }) } catch { /* ignore */ } }
  rec.voices.clear()
  rec.sounds = ''
}

/** The voices a config wants, by key, and a key for the whole set (a change means rebuild). */
function wantedVoices(cfg: Pick<WorkstationConfig, 'style' | 'tracks'>): { want: Map<string, string>; key: string } {
  const want = new Map<string, string>()
  for (const t of cfg.tracks) for (const [part, sound] of voicesFor(t, cfg.style ?? 'lofi')) want.set(`${t.id}:${part}`, sound)
  return { want, key: JSON.stringify([...want]) }
}

function stopClock(rec: Rec): void {
  rec.unsub?.()
  rec.unsub = null
  rec.pending = []
  if (![...recs.values()].some((r) => r.unsub)) { try { currentBellows()?.stop() } catch { /* ignore */ } }
}

/**
 * Make the voices the config wants: keep the ones already right, free the ones no track wants (or
 * that changed sound), build the new ones. So adding a track or changing one instrument doesn't
 * cut off the rest of the band.
 */
async function buildInstruments(rec: Rec, b: Bellows, cfg: Pick<WorkstationConfig, 'style' | 'tracks'>): Promise<void> {
  const mod = await import('bellowsjs')
  const { want, key } = wantedVoices(cfg)
  for (const [k, v] of [...rec.voices]) {
    if (want.get(k) === v.sound) continue
    try { v.inst.dispose({ releaseSeconds: 0.5 }) } catch { /* ignore */ }
    rec.voices.delete(k)
  }
  for (const [k, id] of want) {
    if (rec.voices.has(k)) continue
    try {
      let inst: Instrument
      let preset = null
      try { preset = mod.getPreset(id) } catch { preset = null }
      if (preset) {
        inst = b.voice(preset.engineId, { ...(preset.params ?? {}) })
        const fx = (preset.fx ?? []).map((f) => (f.params ? ([f.effectId, f.params] as [string, Record<string, number>]) : f.effectId)) as FxInput[]
        if (fx.length) inst.fx(...fx)
      } else {
        inst = b.voice(id)
      }
      rec.voices.set(k, { inst, sound: id, trim: preset?.gain ?? 0.8, mix: '', engine: preset?.engineId ?? id, base: { ...(preset?.params ?? {}) }, applied: {} })
    } catch (e) {
      console.warn(`[workstation] no voice for ${k} (${id}):`, e)
    }
  }
  rec.sounds = key
  applyMix(rec, cfg.tracks, cfg.style ?? 'lofi')
}

/** Each track's level, pan, sends and macros onto its voices, only where they changed. */
function applyMix(rec: Rec, tracks: readonly Track[], style: string): void {
  const verb = sharedReverbBus()
  const echo = sharedDelayBus()
  for (const t of tracks) {
    const macros = macrosFor(t, style)
    for (const [k, v] of rec.voices) {
      if (!k.startsWith(`${t.id}:`)) continue
      const mix = `${t.level}|${t.pan}|${t.reverb}|${t.delay}|${JSON.stringify(t.macros)}`
      if (v.mix === mix) continue
      v.mix = mix
      const part = k.slice(t.id.length + 1)
      try {
        v.inst.gain(v.trim * t.level)
        v.inst.pan?.(t.pan)
        if (verb) v.inst.send(verb, t.reverb)
        if (echo) v.inst.send(echo, t.delay)
        // Macros this voice takes (a kit's are per drum); a macro reset puts the built value back.
        const want: Record<string, number> = {}
        for (const m of macros) {
          if (m.target && m.target !== part) continue
          const value = t.macros[m.key]
          if (typeof value === 'number') want[m.param] = Math.min(m.max, Math.max(m.min, value))
        }
        for (const [param, value] of Object.entries(want)) if (v.applied[param] !== value) v.inst.param(param, value)
        for (const param of Object.keys(v.applied)) {
          if (param in want) continue
          const back = v.base[param] ?? paramDefault(v.engine, param)
          if (back !== undefined) v.inst.param(param, back)
        }
        v.applied = want
      } catch { /* a dead kernel; the next config rebuilds */ }
    }
  }
}

/** The tempo last given to the shared transport (one per kernel), so an export can put it back. */
let tempo: { gen: number; bpm: number; swing: number } | null = null

function setTempo(b: Bellows, bpm: number, swing: number): void {
  b.bpm(bpm)
  b.swing(swing, '8n')
  tuneDelayBus(bpm)
  tempo = { gen: kernelGeneration(), bpm, swing }
}

/** Seconds in one 16th at the piece's tempo. */
const sixteenth = (bpm: number) => 60 / bpm / 4

function tick(rec: Rec, t: number): void {
  // An offline render replays every clock callback: only the exporting node plays into it, from
  // its own cursor, so the live song's position and its pending hits are left alone.
  const rendering = !!rec.b?.rendering
  const cur: Cursor | null = rendering ? rec.render : rec
  const piece = cur?.piece
  const cfg = rec.cfg
  if (!cur || !piece || !cfg) return
  if (rendering && cur.bar >= piece.bars.length) return // one pass of the form, then the tail
  const bar = piece.bars[cur.bar]
  const s = cur.step
  const style = styleOf(piece.style)
  const energy = Math.max(0, Math.min(1.2, bar.energy + cfg.energy * 0.5))
  const len = sixteenth(piece.bpm)
  const tonicPc = KEYS.indexOf(piece.key)
  let track = ''
  const play = (inst: Instrument | undefined, midi: number, vel: number, steps: number) => {
    if (!inst) return false
    try { inst.note(midi, { at: t, dur: { seconds: steps * len * 0.95 }, vel }) } catch { /* a dead kernel; the next config rebuilds */ }
    if (!rendering) {
      const times = rec.trackHits.get(track) ?? []
      if (times[times.length - 1] !== t) times.push(t)
      if (times.length > 8) times.shift()
      rec.trackHits.set(track, times)
    }
    return true
  }
  const velOf = (v: number) => Math.min(1, v * (0.75 + energy * 0.3) * cfg.level)
  const heard = new Set<number>()
  for (const tr of audibleTracks(cfg.tracks)) {
    track = tr.id
    const info = roleInfo(tr.role)
    const shift = tr.role === 'drums' ? 0 : tr.octave * 12
    if (tr.hits > 0 && tr.role !== 'drums') {
      // Its own rhythm: what the role is playing, on the track's Euclidean pattern.
      if (energy < style.enter[info.enter]) continue
      euclidNotes(tr, bar, s).forEach((nt, n) => {
        if (!keepsNote(tr, piece.seed, cur.bar, s, n)) return
        const midi = (tr.role === 'harmony' ? diatonicShift(nt.midi, tonicPc, piece.scale, -2) : nt.midi) + shift
        const vel = velOf(nt.vel)
        if (play(rec.voices.get(`${tr.id}:any`)?.inst, midi, vel, nt.len) && !rendering && (tr.role === 'bass' || tr.role === 'lead')) {
          rec.pending.push({ part: tr.role, midi: nt.midi, vel, t })
        }
      })
      continue
    }
    if (tr.role === 'drums' && tr.hits > 0) {
      // The hats on the track's own pattern; kick, snare and clap keep the groove below.
      const hat = euclidHat(tr, s)
      if (hat && energy >= style.enter.hat && keepsNote(tr, piece.seed, cur.bar, s, 99)) {
        const vel = velOf(hat.vel)
        if (play(rec.voices.get(`${tr.id}:hat`)?.inst, hat.midi, vel, 1) && !rendering) rec.pending.push({ part: 'hat', midi: hat.midi, vel, t })
      }
    }
    if (tr.role === 'pad') {
      // A pad holds the bar's chord, whatever the style's chords do.
      if (s !== 0 || energy < style.enter.chords) continue
      bar.chord.midi.forEach((m, n) => {
        if (keepsNote(tr, piece.seed, cur.bar, s, n)) play(rec.voices.get(`${tr.id}:any`)?.inst, m + shift, velOf(0.5), 16)
      })
      continue
    }
    bar.events.forEach((e, n) => {
      if (e.step !== s || energy < style.enter[e.part]) return
      const harmony = tr.role === 'harmony' && e.part === 'lead'
      if (!harmony && !info.parts.includes(e.part)) return
      if (tr.role === 'drums' && tr.hits > 0 && e.part === 'hat') return // its own hats, above
      if (!keepsNote(tr, piece.seed, cur.bar, s, n)) return
      const midi = (harmony ? diatonicShift(e.midi, tonicPc, piece.scale, -2) : e.midi) + shift
      const voice = rec.voices.get(`${tr.id}:${tr.role === 'drums' ? e.part : 'any'}`)
      const vel = velOf(e.vel)
      if (play(voice?.inst, midi, vel, e.len) && !harmony && !rendering && !heard.has(n)) {
        heard.add(n)
        rec.pending.push({ part: e.part, midi: e.midi, vel, t })
      }
    })
  }
  if (rec.pending.length > 256) rec.pending.splice(0, rec.pending.length - 256)
  if (!rendering) {
    rec.positions.push({ bar: cur.bar, step: s, t })
    if (rec.positions.length > 64) rec.positions.splice(0, rec.positions.length - 64)
  }
  // Advance: 16 steps a bar, then the next bar of the form; a new cycle varies the details.
  if (++cur.step >= 16) {
    cur.step = 0
    if (++cur.bar >= piece.bars.length && !rendering) {
      cur.bar = 0
      cur.cycle++
      cur.piece = compose(cfg.seed, cfg, cur.cycle)
    }
  }
}

interface Exported { wav: Blob; seconds: number; song: string }

/** The longest export, seconds. */
export const MAX_EXPORT_SECONDS = 15 * 60
/** Seconds after the last bar so reverb and releases ring out. */
const EXPORT_TAIL = 3

/** Seconds one pass of `piece`'s form lasts. */
export function pieceSeconds(piece: Pick<Piece, 'bars' | 'bpm'>): number {
  return piece.bars.length * 16 * sixteenth(piece.bpm)
}

/**
 * Render one pass of the node's song, from the top, offline through a fresh bellows kernel
 * (bellows `render`: the same setup and clock, so it is what the live band plays), as a WAV.
 * Only bellows' own sound is in it: effects the Audio output feeds in LATCH are not.
 */
export async function exportWorkstation(nodeId: string, bitDepth: 16 | 24 = 24): Promise<Exported> {
  const live = recs.get(nodeId)
  const cfg = playedByCore.get(nodeId)
  if (live || !cfg) return exportBand(nodeId, live, bitDepth)
  if (exportBands.has(nodeId)) throw new Error('Already exporting')
  exportBands.add(nodeId)
  const rec: Rec = { ...newRec(), cfg }
  try {
    rec.b = await acquireBellows()
    rec.gen = kernelGeneration()
    await buildInstruments(rec, rec.b, cfg)
    return await exportBand(nodeId, rec, bitDepth)
  } finally {
    disposeInstruments(rec, 0)
    exportBands.delete(nodeId)
    releaseKernelIfIdle()
  }
}

async function exportBand(nodeId: string, rec: Rec | undefined, bitDepth: 16 | 24): Promise<Exported> {
  const b = rec?.b
  if (!rec || !b || !rec.cfg || !rec.voices.size) throw new Error('Press Play first: the band loads when it starts')
  if (rec.render) throw new Error('Already exporting')
  const cfg = rec.cfg
  const piece = compose(cfg.seed, cfg, 0)
  const seconds = Math.min(MAX_EXPORT_SECONDS, pieceSeconds(piece) + EXPORT_TAIL)
  rec.render = { piece, bar: 0, step: 0, cycle: 0 }
  const playing = !!rec.unsub
  const before = tempo?.gen === kernelGeneration() ? tempo : null
  let temp: (() => void) | null = null
  try {
    // The style or a track changed while stopped: its instruments load on the next Play, so now.
    if (rec.sounds !== wantedVoices(cfg).key) {
      await buildInstruments(rec, b, cfg)
      for (const v of rec.voices.values()) routeChannel(nodeId, v.inst, rec.wired)
    }
    if (!playing) {
      // A stopped band has no clock callback for the render to replay: add one that plays only
      // into renders (live, it does nothing), and give the transport this song's tempo.
      temp = b.clock.at('16n', (t) => { if (b.rendering) tick(rec, t) })
      setTempo(b, piece.bpm, piece.swing)
    }
    const out = await b.render({ seconds })
    return { wav: new Blob([out.wav(bitDepth)], { type: 'audio/wav' }), seconds, song: `${piece.key} ${piece.scale}, ${piece.bpm} BPM` }
  } finally {
    temp?.()
    // Put back the tempo another playing band set, if exporting this stopped one changed it.
    if (!playing && before && !b.disposed) setTempo(b, before.bpm, before.swing)
    rec.render = null
  }
}

function startClock(rec: Rec, b: Bellows): void {
  if (rec.unsub || !rec.piece) return
  setTempo(b, rec.piece.bpm, rec.piece.swing)
  rec.step = 0
  rec.positions = []
  rec.unsub = b.clock.at('16n', (t) => tick(rec, t))
  try { b.start() } catch { /* already running */ }
}

/** Push this frame's settings; boots the kernel and instruments on first play. */
export function configureWorkstation(nodeId: string, cfg: WorkstationConfig): void {
  let rec = recs.get(nodeId)
  if (!rec) { rec = newRec(); recs.set(nodeId, rec) }
  const gen = kernelGeneration()
  if (rec.gen !== gen) { rec.unsub = null; rec.voices.clear(); rec.sounds = ''; rec.b = null; rec.gen = gen }
  rec.cfg = cfg

  const pieceKey = JSON.stringify([cfg.seed, cfg.style, cfg.key, cfg.scale, cfg.bpm])
  if (pieceKey !== rec.pieceKey) {
    rec.pieceKey = pieceKey
    rec.cycle = 0
    rec.bar = 0
    rec.positions = []
    rec.heard = { bar: 0, step: 0 }
    rec.piece = compose(cfg.seed, cfg, 0)
    if (rec.b && rec.unsub) setTempo(rec.b, rec.piece.bpm, rec.piece.swing)
  }

  if (rec.voices.size) applyMix(rec, cfg.tracks, cfg.style ?? 'lofi')
  if (!cfg.playing) { if (rec.unsub) stopClock(rec); return }
  if (rec.b && rec.sounds === wantedVoices(cfg).key) { startClock(rec, rec.b); return }
  if (rec.booting) return
  rec.booting = true
  const r = rec
  acquireBellows()
    .then(async (b) => {
      if (recs.get(nodeId) !== r) return
      r.b = b
      r.gen = kernelGeneration()
      await buildInstruments(r, b, r.cfg ?? cfg)
      for (const v of r.voices.values()) routeChannel(nodeId, v.inst, r.wired)
      r.error = null
      if (r.cfg?.playing) startClock(r, b)
    })
    .catch((e) => { if (!isStaleKernelError(e)) r.error = errText(e) })
    .finally(() => { r.booting = false })
}

/** Route every part to the node's audio output when it is wired, else to the master. */
export function routeWorkstation(nodeId: string, wired: boolean) {
  const rec = recs.get(nodeId)
  if (!rec) return null
  rec.wired = wired
  let out = null
  for (const v of rec.voices.values()) out = routeChannel(nodeId, v.inst, wired) ?? out
  return out
}

/** Notes whose time has come (taken once), and where the piece is. */
export function readWorkstation(nodeId: string, now: number) {
  const rec = recs.get(nodeId)
  if (!rec?.piece) return null
  const due = rec.pending.filter((h) => h.t <= now)
  if (due.length) rec.pending = rec.pending.filter((h) => h.t > now)
  for (const h of due) {
    if (h.part === 'bass') rec.lastBass = h.midi
    if (h.part === 'lead') rec.lastLead = h.midi
  }
  // The clock runs ahead of the speakers: report the position being heard, not the one scheduled.
  let k = -1
  for (let i = 0; i < rec.positions.length && rec.positions[i].t <= now; i++) k = i
  if (k >= 0) {
    rec.heard = { bar: rec.positions[k].bar, step: rec.positions[k].step }
    rec.positions.splice(0, k + 1)
  }
  const bar = rec.piece.bars[rec.heard.bar] ?? rec.piece.bars[0]
  return { due, piece: rec.piece, bar, barIndex: rec.heard.bar, lastBass: rec.lastBass, lastLead: rec.lastLead, cycle: rec.cycle, playing: !!rec.unsub, error: rec.error, trackHits: rec.trackHits, step: rec.heard.step }
}

function retire(id: string, rec: Rec, releaseSeconds: number): void {
  stopClock(rec)
  disposeInstruments(rec, releaseSeconds)
  releaseDirectPorts(id)
}

function gcWorkstations(valid: Set<string>): void {
  let removed = false
  for (const [id, rec] of [...recs]) {
    if (valid.has(id)) continue
    retire(id, rec, 1)
    recs.delete(id)
    seedBumps.delete(id)
    removed = true
  }
  if (removed) releaseKernelIfIdle()
}

function disposeAllWorkstations(): void {
  for (const [id, rec] of recs) retire(id, rec, 0)
  recs.clear()
  seedBumps.clear()
}

defineLifecycle({ label: 'bellows-workstation', gc: gcWorkstations, disposeAll: disposeAllWorkstations })

export function __resetWorkstationsForTest(): void {
  recs.clear()
  seedBumps.clear()
}
