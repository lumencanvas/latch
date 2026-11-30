import type { Bellows, Instrument, FxInput } from 'bellowsjs'
import { defineLifecycle } from '@/engine/nodeState'
import {
  acquireBellows, currentBellows, isStaleKernelError, kernelGeneration, registerKernelClient,
  releaseDirectPorts, releaseKernelIfIdle, routeChannel, sharedReverbBus,
} from '@/registry/audio/bellows-instrument/bellowsManager'
import { compose, PARTS, styleOf, type ComposeOptions, type Part, type Piece } from './composer'

/**
 * Plays a composed piece on the shared bellows kernel: one bellows instrument per part, scheduled
 * sample-accurately from bellows' clock, arranged live by energy (parts enter as it rises), and
 * reporting what just sounded so a flow can draw to it.
 */

export interface WorkstationConfig extends ComposeOptions {
  seed: string
  playing: boolean
  /** -1 … 1 shifts every section's energy; 0 plays the form as written. */
  energy: number
  mutes: Partial<Record<Part, boolean>>
  level: number
  reverb: number
}

export interface Hit { part: Part; midi: number; vel: number; t: number }

/** Where a performance is in its piece: the live one, or an offline render's own copy. */
interface Cursor { piece: Piece | null; bar: number; step: number; cycle: number }

interface Rec {
  gen: number
  b: Bellows | null
  booting: boolean
  error: string | null
  sounds: string
  inst: Partial<Record<Part, Instrument>>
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
registerKernelClient('bellows-workstation', () => [...recs.values()].filter((r) => r.unsub).length)

const newRec = (): Rec => ({
  gen: -1, b: null, booting: false, error: null, sounds: '', inst: {}, unsub: null, pieceKey: '', piece: null,
  cfg: null, cycle: 0, bar: 0, step: 0, pending: [], wired: false, lastBass: 0, lastLead: 0, render: null,
})

function errText(e: unknown): string {
  return String((e as { message?: string })?.message ?? e)
}

function disposeInstruments(rec: Rec, releaseSeconds: number): void {
  for (const inst of Object.values(rec.inst)) { try { inst?.dispose({ releaseSeconds }) } catch { /* ignore */ } }
  rec.inst = {}
  rec.sounds = ''
}

function stopClock(rec: Rec): void {
  rec.unsub?.()
  rec.unsub = null
  rec.pending = []
  if (![...recs.values()].some((r) => r.unsub)) { try { currentBellows()?.stop() } catch { /* ignore */ } }
}

async function buildInstruments(rec: Rec, b: Bellows, styleId: string): Promise<void> {
  const mod = await import('bellowsjs')
  disposeInstruments(rec, 0.5)
  const style = styleOf(styleId)
  const bus = sharedReverbBus()
  for (const part of PARTS) {
    const id = style.sound[part]
    try {
      let inst: Instrument
      let preset = null
      try { preset = mod.getPreset(id) } catch { preset = null }
      if (preset) {
        inst = b.voice(preset.engineId, { ...(preset.params ?? {}) })
        const fx = (preset.fx ?? []).map((f) => (f.params ? ([f.effectId, f.params] as [string, Record<string, number>]) : f.effectId)) as FxInput[]
        if (fx.length) inst.fx(...fx)
        if (preset.gain !== undefined) inst.gain(preset.gain)
      } else {
        inst = b.voice(id)
      }
      if (bus && part !== 'kick' && part !== 'bass') inst.send(bus, part === 'chords' || part === 'lead' ? 0.35 : 0.2)
      rec.inst[part] = inst
    } catch (e) {
      console.warn(`[workstation] no ${part} voice (${id}):`, e)
    }
  }
  rec.sounds = styleId
}

/** The tempo last given to the shared transport (one per kernel), so an export can put it back. */
let tempo: { gen: number; bpm: number; swing: number } | null = null

function setTempo(b: Bellows, bpm: number, swing: number): void {
  b.bpm(bpm)
  b.swing(swing, '8n')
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
  for (const e of bar.events) {
    if (e.step !== s || cfg.mutes[e.part] || energy < style.enter[e.part]) continue
    const inst = rec.inst[e.part]
    if (!inst) continue
    const vel = Math.min(1, e.vel * (0.75 + energy * 0.3) * cfg.level)
    try { inst.note(e.midi, { at: t, dur: { seconds: e.len * len * 0.95 }, vel }) } catch { /* a dead kernel; the next config rebuilds */ }
    if (!rendering) rec.pending.push({ part: e.part, midi: e.midi, vel, t })
  }
  if (rec.pending.length > 256) rec.pending.splice(0, rec.pending.length - 256)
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
export async function exportWorkstation(nodeId: string, bitDepth: 16 | 24 = 24): Promise<{ wav: Blob; seconds: number; song: string }> {
  const rec = recs.get(nodeId)
  const b = rec?.b
  if (!rec || !b || !rec.cfg || !Object.keys(rec.inst).length) throw new Error('Press Play first: the band loads when it starts')
  if (rec.render) throw new Error('Already exporting')
  const cfg = rec.cfg
  const piece = compose(cfg.seed, cfg, 0)
  const seconds = Math.min(MAX_EXPORT_SECONDS, pieceSeconds(piece) + EXPORT_TAIL)
  rec.render = { piece, bar: 0, step: 0, cycle: 0 }
  const playing = !!rec.unsub
  const before = tempo?.gen === kernelGeneration() ? tempo : null
  let temp: (() => void) | null = null
  try {
    // The style changed while stopped: its instruments load on the next Play, so load them now.
    const style = cfg.style ?? 'lofi'
    if (rec.sounds !== style) {
      await buildInstruments(rec, b, style)
      for (const inst of Object.values(rec.inst)) routeChannel(nodeId, inst ?? null, rec.wired)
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
  rec.unsub = b.clock.at('16n', (t) => tick(rec, t))
  try { b.start() } catch { /* already running */ }
}

/** Push this frame's settings; boots the kernel and instruments on first play. */
export function configureWorkstation(nodeId: string, cfg: WorkstationConfig): void {
  let rec = recs.get(nodeId)
  if (!rec) { rec = newRec(); recs.set(nodeId, rec) }
  const gen = kernelGeneration()
  if (rec.gen !== gen) { rec.unsub = null; rec.inst = {}; rec.sounds = ''; rec.b = null; rec.gen = gen }
  rec.cfg = cfg

  const pieceKey = JSON.stringify([cfg.seed, cfg.style, cfg.key, cfg.scale, cfg.bpm])
  if (pieceKey !== rec.pieceKey) {
    rec.pieceKey = pieceKey
    rec.cycle = 0
    rec.bar = 0
    rec.piece = compose(cfg.seed, cfg, 0)
    if (rec.b && rec.unsub) setTempo(rec.b, rec.piece.bpm, rec.piece.swing)
  }

  if (!cfg.playing) { if (rec.unsub) stopClock(rec); return }
  if (rec.b && rec.sounds === (cfg.style ?? 'lofi')) { startClock(rec, rec.b); return }
  if (rec.booting) return
  rec.booting = true
  const r = rec
  acquireBellows()
    .then(async (b) => {
      if (recs.get(nodeId) !== r) return
      r.b = b
      r.gen = kernelGeneration()
      await buildInstruments(r, b, cfg.style ?? 'lofi')
      for (const inst of Object.values(r.inst)) routeChannel(nodeId, inst ?? null, r.wired)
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
  for (const inst of Object.values(rec.inst)) out = routeChannel(nodeId, inst ?? null, wired) ?? out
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
  // The clock runs ahead of the speakers, so report the bar that is audible, not scheduled.
  const bar = rec.piece.bars[rec.bar]
  return { due, piece: rec.piece, bar, barIndex: rec.bar, lastBass: rec.lastBass, lastLead: rec.lastLead, cycle: rec.cycle, playing: !!rec.unsub, error: rec.error }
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
