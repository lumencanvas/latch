import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { Tone } from '@/services/audio/AudioManager'
import { STYLES } from '@/services/audio/workstation/composer'
import { normalizeTracks, trackPorts, type Track } from '@/services/audio/workstation/tracks'
import {
  bumpSeed,
  configureWorkstation,
  readWorkstation,
  routeWorkstation,
  seedBumpOf,
} from '@/services/audio/workstation/workstationManager'
import declaration from '@/registry/audio/bellows-workstation/node'

/** A style from an id or a name, any case (a wired Style input); unknown gives Lo-fi. */
export function styleIdOf(raw: string, fallback = 'lofi'): string {
  const v = raw.trim().toLowerCase()
  return STYLES.find((s) => s.id === v || s.name.toLowerCase() === v)?.id ?? fallback
}

/** The tracks to play: wired, or the panel's; a wired level inlet sets that track's level. */
export function tracksOf(ctx: ExecutionContext): Track[] {
  return normalizeTracks(ctx.inputs.get('tracks') ?? ctx.controls.get('tracks')).map((t) => {
    const v = ctx.inputs.get(`level_${t.id}`)
    return typeof v === 'number' && Number.isFinite(v) ? { ...t, level: Math.min(1.5, Math.max(0, v)) } : t
  })
}

/** A light per track: 1 as it plays, back to 0 over 0.3 s. */
function activityOf(tracks: readonly Track[], hits: ReadonlyMap<string, number[]>, now: number): number[] {
  return tracks.map((t) => {
    let a = 0
    for (const h of hits.get(t.id) ?? []) if (h <= now) a = Math.max(a, 1 - (now - h) / 0.3)
    return a
  })
}

/** The song after `seed` (rain, rain+1, rain+2 …): the order New Seed has always stepped in. */
export function nextSeed(seed: string): string {
  const m = /^(.*)\+(\d+)$/.exec(seed)
  return m ? `${m[1]}+${Number(m[2]) + 1}` : `${seed}+1`
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  // An empty wired Seed (a cleared Textbox) played "latch", not the typed seed.
  let base = wiredOrTyped(ctx, 'seed', 'latch')
  const wired = ctx.inputs.get('seed')
  const seedIsWired = (typeof wired === 'string' || typeof wired === 'number') && String(wired).trim() !== ''
  const pressed = ctx.trig('next')
  let controlUpdates: Record<string, unknown> | null = null
  if (pressed && !seedIsWired) {
    // Into the Seed field, so the song is saved with the flow: a count kept at runtime went back
    // to the typed seed at Stop, losing the song it had found.
    base = nextSeed(base)
    controlUpdates = { seed: base }
  } else if (pressed) bumpSeed(ctx.nodeId)
  // A wired seed can't be written back, so New Seed steps from it until Stop.
  const bump = seedIsWired ? seedBumpOf(ctx.nodeId) : 0
  const seed = bump ? `${base}+${bump}` : base
  const tracks = tracksOf(ctx)
  configureWorkstation(ctx.nodeId, {
    seed,
    // A wired style that is empty or no style's name leaves the chosen one (it played lofi).
    style: styleIdOf(wiredOrTyped(ctx, 'style'), styleIdOf(String(ctx.controls.get('style') ?? ''))),
    key: ctx.str('key', 'auto'),
    scale: ctx.str('scale', 'auto'),
    bpm: Math.max(0, Math.min(220, ctx.num('bpm', 0))),
    playing: ctx.bool('playing', true),
    energy: Math.max(-1, Math.min(1, ctx.num('energy', 0))),
    tracks,
    level: Math.max(0, Math.min(1.5, ctx.num('level', 0.8))),
    reverb: 0.3,
  })

  const out = new Map<string, unknown>([['audio', routeWorkstation(ctx.nodeId, !!ctx.connectedOutputs?.has('audio'))], ['seedOut', seed]])
  if (controlUpdates) out.set('_controlUpdates', controlUpdates)
  // Each track's level inlet follows the track list (a wired Tracks list too).
  const ports = trackPorts(tracks)
  if (JSON.stringify(ports) !== JSON.stringify(ctx.controls.get('_dynamicInputs') ?? [])) out.set('_dynamicInputs', ports)
  const now = (Tone.getContext().rawContext as BaseAudioContext).currentTime
  const st = readWorkstation(ctx.nodeId, now)
  // Why it is silent: the sound engine failed to start (it used to say nothing).
  out.set('_error', st?.error ?? null)
  for (const id of ['kick', 'snare', 'hat', 'leadHit']) out.set(id, 0)
  if (st) {
    for (const h of st.due) {
      if (h.part === 'kick' || h.part === 'snare' || h.part === 'hat') out.set(h.part, 1)
      if (h.part === 'clap') out.set('snare', 1)
      if (h.part === 'lead') out.set('leadHit', 1)
    }
    out.set('bass', st.lastBass)
    out.set('lead', st.lastLead)
    out.set('chord', st.bar.chord.name)
    out.set('chordNotes', st.bar.chord.midi)
    out.set('section', st.bar.section)
    out.set('bar', st.barIndex)
    out.set('step', st.step)
    out.set('intensity', st.bar.energy)
    out.set('song', `${st.piece.key} ${st.piece.scale}, ${st.piece.bpm} BPM`)
    out.set('activity', activityOf(tracks, st.trackHits, now))
  } else {
    out.set('activity', tracks.map(() => 0))
  }
  return out
}

export default defineNode({ ...declaration, executor })
