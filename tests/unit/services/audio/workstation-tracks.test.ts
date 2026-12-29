/** Bellows Workstation tracks: the model, the band playing them, and the node's migration and inlets. */
import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => {
  const cbs = new Set<(t: number) => void>()
  const notes: Array<{ sound: string; midi: number; at: number; dur: number }> = []
  const voices: Array<{ sound: string; gain: ReturnType<typeof vi.fn>; pan: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn>; param: ReturnType<typeof vi.fn> }> = []
  const b = {
    rendering: false,
    clock: { at: (_: string, cb: (t: number) => void) => { cbs.add(cb); return () => cbs.delete(cb) } },
    bpm: vi.fn(), swing: vi.fn(), start: vi.fn(), stop: vi.fn(),
    voice: (sound: string) => {
      const v = { sound, gain: vi.fn(), pan: vi.fn(), send: vi.fn(), dispose: vi.fn(), param: vi.fn() }
      voices.push(v)
      return { ...v, note: (midi: number, o: { at: number; dur: { seconds: number } }) => notes.push({ sound, midi, at: o.at, dur: o.dur.seconds }), fx: vi.fn() }
    },
  }
  return { cbs, notes, voices, b }
})
vi.mock('bellowsjs', () => ({ getPreset: () => { throw new Error('no preset') } }))
vi.mock('@/registry/audio/bellows-instrument/bellowsManager', () => ({
  acquireBellows: async () => h.b, currentBellows: () => h.b, isStaleKernelError: () => false, kernelGeneration: () => 1,
  registerKernelClient: vi.fn(), releaseDirectPorts: vi.fn(), releaseKernelIfIdle: vi.fn(), routeChannel: () => null, sharedDelayBus: () => ({ bus: 2 }), tuneDelayBus: vi.fn(), sharedReverbBus: () => ({ bus: 1 }),
}))

import { configureWorkstation, readWorkstation, __resetWorkstationsForTest, type WorkstationConfig } from '@/services/audio/workstation/workstationManager'
import { compose, styleOf } from '@/services/audio/workstation/composer'
import {
  audibleTracks, defaultTracks, diatonicShift, euclidNotes, keepsNote, macrosFor, newTrack, normalizeTracks, soundFor, trackPorts, voicesFor, type Track,
} from '@/services/audio/workstation/tracks'
import { euclid, type Bar } from '@/services/audio/workstation/composer'
import workstation, { styleIdOf, tracksOf } from '@latch/engine-ts/nodes/audio/bellows-workstation'
import { migrate } from '@/registry/audio/bellows-workstation/node'
import { makeContext } from '../../_helpers/executionContext'

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) }
const cfg = (tracks: Track[], extra: Partial<WorkstationConfig> = {}): WorkstationConfig =>
  ({ seed: 'tracks', style: 'lofi', key: 'C', scale: 'major', bpm: 100, playing: true, energy: 1, tracks, level: 0.8, reverb: 0.3, ...extra })
const ticks = (n: number) => { for (let i = 0; i < n; i++) for (const cb of [...h.cbs]) cb(i) }
const t = (role: Track['role'], id: string, more: Partial<Track> = {}): Track => ({ ...newTrack(role, id), ...more })

beforeEach(() => {
  __resetWorkstationsForTest()
  h.cbs.clear()
  h.notes.length = 0
  h.voices.length = 0
})

describe('the track model', () => {
  it('takes a list of roles or objects, clamps it, and falls back to the default band', () => {
    expect(normalizeTracks('nope').map((x) => x.role)).toEqual(['drums', 'bass', 'chords', 'lead', 'arp'])
    const list = normalizeTracks(['lead', { role: 'bass', level: 9, octave: -7, sound: 'trumpet', pan: 'x' }, { role: 'kazoo' }, { role: 'lead', id: 't1' }])
    expect(list.map((x) => [x.role, x.id])).toEqual([['lead', 't1'], ['bass', 't2'], ['lead', 't3']])
    expect([list[1].level, list[1].octave, list[1].sound, list[1].pan]).toEqual([1.5, -2, 'trumpet', 0])
    expect(normalizeTracks([{ role: 'lead', sound: '../../evil' }])[0].sound).toBe('')
    expect(normalizeTracks(Array(12).fill('arp'))).toHaveLength(8)
  })

  it('solo plays only the soloed tracks; mute always wins', () => {
    const a = t('bass', 'a'), b = t('lead', 'b', { solo: true }), c = t('arp', 'c', { solo: true, mute: true })
    expect(audibleTracks([a, b, c]).map((x) => x.id)).toEqual(['b'])
    expect(audibleTracks([a, { ...b, solo: false }, c]).map((x) => x.id)).toEqual(['a', 'b'])
  })

  it("plays the style's choice unless a sound is picked; a drum kit is four voices", () => {
    const lofi = styleOf('lofi')
    expect(soundFor(t('lead', 'a'), lofi)).toBe(lofi.sound.lead)
    expect(soundFor(t('harmony', 'a'), lofi)).toBe(lofi.sound.lead)
    expect(soundFor(t('pad', 'a'), styleOf('house'))).toBe('motion-pad') // house chords are stabs
    expect(soundFor(t('lead', 'a', { sound: 'trumpet' }), lofi)).toBe('trumpet')
    expect(voicesFor(t('drums', 'd'), lofi)).toEqual([['kick', 'kick'], ['snare', 'snare'], ['hat', 'hat'], ['clap', 'clap']])
    expect(voicesFor(t('drums', 'd', { sound: 'tom' }), lofi).map(([, s]) => s)).toEqual(['tom', 'tom', 'tom', 'tom'])
  })

  it('names a level inlet per track, numbering a role used twice', () => {
    expect(trackPorts([t('lead', 'a'), t('bass', 'b'), t('lead', 'c')]).map((p) => [p.id, p.label]))
      .toEqual([['level_a', 'Lead 1 Level'], ['level_b', 'Bass Level'], ['level_c', 'Lead 2 Level']])
  })

  it('moves a note by scale degrees in the key (a third below for Harmony)', () => {
    expect(diatonicShift(64, 0, 'major', -2)).toBe(60) // E4 → C4
    expect(diatonicShift(60, 0, 'major', -2)).toBe(57) // C4 → A3
    expect(diatonicShift(72, 9, 'minor', -2)).toBe(69) // in A minor, C5 → A4
    expect(diatonicShift(61, 0, 'major', -2)).toBe(57) // C#4 moves from C4
    expect(diatonicShift(71, 0, 'major', 1)).toBe(72) // B4 up one → C5
  })

  it('Density keeps a stable share of the notes', () => {
    const half = t('arp', 'a', { density: 0.5 })
    const kept = Array.from({ length: 2000 }, (_, i) => keepsNote(half, 's', i >> 4, i & 15, 0)).filter(Boolean).length
    expect(kept).toBeGreaterThan(900)
    expect(kept).toBeLessThan(1100)
    expect(keepsNote(half, 's', 3, 5, 0)).toBe(keepsNote(half, 's', 3, 5, 0))
    expect(keepsNote(t('arp', 'a', { density: 0 }), 's', 0, 0, 0)).toBe(false)
  })
})

describe('the band plays its tracks', () => {
  const start = async (tracks: Track[], extra: Partial<WorkstationConfig> = {}) => {
    configureWorkstation('w', cfg(tracks, extra))
    await flush()
  }

  it('two tracks on one role both play it, each at its own octave', async () => {
    await start([t('lead', 'a', { sound: 'va' }), t('lead', 'b', { sound: 'fm', octave: 1 })])
    ticks(400)
    const a = h.notes.filter((n) => n.sound === 'va')
    const b = h.notes.filter((n) => n.sound === 'fm')
    expect(a.length).toBeGreaterThan(10)
    expect(b.map((n) => [n.at, n.midi])).toEqual(a.map((n) => [n.at, n.midi + 12]))
  })

  it('Harmony follows the lead a third below in the key', async () => {
    await start([t('lead', 'a', { sound: 'va' }), t('harmony', 'b', { sound: 'fm' })])
    ticks(400)
    const lead = h.notes.filter((n) => n.sound === 'va')
    const harm = h.notes.filter((n) => n.sound === 'fm')
    expect(harm.length).toBe(lead.length)
    harm.forEach((n, i) => expect(n.midi).toBe(diatonicShift(lead[i].midi, 0, 'major', -2)))
  })

  it('a pad holds each bar\'s chord; muted and unsoloed tracks are silent', async () => {
    await start([t('pad', 'p', { sound: 'additive' }), t('bass', 'b', { sound: 'va', mute: true }), t('arp', 'r', { sound: 'fm' })])
    ticks(64)
    const piece = compose('tracks', cfg([]), 0)
    const pad = h.notes.filter((n) => n.sound === 'additive')
    expect(pad.filter((n) => n.at === 0).map((n) => n.midi)).toEqual(piece.bars[0].chord.midi)
    expect(pad.every((n) => n.at % 16 === 0)).toBe(true)
    expect(h.notes.some((n) => n.sound === 'va')).toBe(false)
    h.notes.length = 0
    configureWorkstation('w', cfg([t('pad', 'p', { sound: 'additive' }), t('bass', 'b', { sound: 'va' }), t('arp', 'r', { sound: 'fm', solo: true })]))
    ticks(64)
    expect(new Set(h.notes.map((n) => n.sound))).toEqual(new Set(['fm']))
  })

  it('adding a track builds only its voice; level, pan and reverb reach the voices', async () => {
    const band = [t('bass', 'b', { sound: 'va' })]
    await start(band)
    expect(h.voices.map((v) => v.sound)).toEqual(['va'])
    configureWorkstation('w', cfg([...band, t('lead', 'l', { sound: 'fm', level: 0.5, pan: -0.4, reverb: 0.7 })]))
    await flush()
    expect(h.voices.map((v) => v.sound)).toEqual(['va', 'fm'])
    expect(h.voices[0].dispose).not.toHaveBeenCalled()
    expect(h.voices[1].gain).toHaveBeenLastCalledWith(0.8 * 0.5)
    expect(h.voices[1].pan).toHaveBeenLastCalledWith(-0.4)
    expect(h.voices[1].send).toHaveBeenCalledWith({ bus: 1 }, 0.7)
    configureWorkstation('w', cfg([t('bass', 'b', { sound: 'va' })]))
    await flush()
    expect(h.voices[1].dispose).toHaveBeenCalled() // the removed track's voice goes
  })

  it('reports when each track played, for its light', async () => {
    await start([t('drums', 'd'), t('lead', 'l', { sound: 'va', mute: true })])
    ticks(16)
    const st = readWorkstation('w', 99)!
    expect(st.trackHits.get('d')?.length).toBeGreaterThan(0)
    expect(st.trackHits.get('l')).toBeUndefined()
  })
})

describe('the node', () => {
  it('turns a 1.0 node\'s part switches into tracks, muting the parts that were off', () => {
    const out = migrate({ seed: 'x', drums: false, bassOn: true, leadOn: false }, 1)
    expect((out.tracks as Track[]).map((x) => [x.role, x.mute])).toEqual([['drums', true], ['bass', false], ['chords', false], ['lead', true], ['arp', false]])
    expect((out.tracks as Track[]).map((x) => [x.delay, x.reverb])).toEqual([[0, 0.2], [0, 0], [0, 0.35], [0, 0.35], [0, 0.2]]) // the 1.0 mix
    expect(out).not.toHaveProperty('drums')
    expect(out).not.toHaveProperty('leadOn')
    expect(out._dynamicInputs).toEqual(trackPorts(out.tracks as Track[]))
    const v2 = { tracks: [] }
    expect(migrate(v2, 2)).toBe(v2)
  })

  it('a wired level inlet sets its track; a wired Tracks list replaces the panel\'s', () => {
    const panel = defaultTracks()
    expect(tracksOf(makeContext({ level_t2: 0.25 }, { tracks: panel })).find((x) => x.id === 't2')!.level).toBe(0.25)
    expect(tracksOf(makeContext({ tracks: ['pad', 'lead'] }, { tracks: panel })).map((x) => x.role)).toEqual(['pad', 'lead'])
    expect([styleIdOf('House'), styleIdOf('techno'), styleIdOf('polka')]).toEqual(['house', 'techno', 'lofi'])
  })

  it('a new node starts with the default band and its level inlets', () => {
    const data = workstation.initialData!()
    expect((data.tracks as Track[]).length).toBe(5)
    expect(data._dynamicInputs).toEqual(trackPorts(data.tracks as Track[]))
  })
})

describe('workbench strip controls: rhythm, delay, macros', () => {
  it('keeps hits, rotation, delay and macros in range', () => {
    const [tr] = normalizeTracks([{ role: 'bass', hits: 40, rot: -3, delay: 2, macros: { cutoff: 900, 'hat.decay': 0.1, 'bad key': 1, resonance: 'x' } }])
    expect([tr.hits, tr.rot, tr.delay]).toEqual([16, 0, 1])
    expect(tr.macros).toEqual({ cutoff: 900, 'hat.decay': 0.1 })
    expect(newTrack('arp', 'a').delay).toBeGreaterThan(newTrack('bass', 'b').delay)
  })

  it("offers the instrument's engine macros, or the kit's", () => {
    expect(macrosFor(t('lead', 'a', { sound: 'trumpet' }), 'lofi').map((m) => m.param)).toEqual(['brightness', 'evenOdd', 'noiseMix']) // harmonic
    expect(macrosFor(t('lead', 'a'), 'lofi').map((m) => m.param)).toContain('strikeHardness') // lo-fi lead: vibraphone, modal
    expect(macrosFor(t('drums', 'd'), 'lofi').map((m) => m.key)).toEqual(['kick.drive', 'snare.tone', 'hat.decay'])
    expect(macrosFor(t('drums', 'd', { sound: 'tom' }), 'lofi')).toEqual([])
  })

  it('a track with its own rhythm plays what its role is playing, on its pattern', () => {
    const bar: Bar = {
      section: 'A', index: 0, energy: 1,
      chord: { degree: 0, name: 'C', midi: [60, 64, 67] },
      events: [{ part: 'bass', step: 0, midi: 36, vel: 1, len: 4 }, { part: 'bass', step: 6, midi: 43, vel: 1, len: 2 }, { part: 'lead', step: 2, midi: 76, vel: 1, len: 2 }],
    }
    const bass = t('bass', 'b', { hits: 4 })
    expect([0, 1, 4, 8].map((s) => euclidNotes(bass, bar, s).map((n) => n.midi))).toEqual([[36], [], [36], [43]])
    expect(euclidNotes(t('chords', 'c', { hits: 2 }), bar, 0)).toEqual([60, 64, 67].map((m) => ({ midi: m, vel: 0.58, len: 8 })))
    const arp = t('arp', 'r', { hits: 16 })
    expect([0, 1, 2, 3].map((s) => euclidNotes(arp, bar, s)[0].midi)).toEqual([60, 64, 67, 72])
    // No lead yet: chord tones up an octave, one per hit; then the lead's own note (not 79, the next tone).
    expect([0, 1, 5].map((s) => euclidNotes(t('lead', 'l', { hits: 16 }), bar, s)[0].midi)).toEqual([72, 76, 76])
    expect(euclidNotes(t('bass', 'b', { hits: 4, rot: 1 }), bar, 0)).toEqual([]) // rotated off step 0
  })

  it('the band plays a rhythm track on its pattern, and drum hits replace the hats', async () => {
    configureWorkstation('w', cfg([t('bass', 'b', { sound: 'va', hits: 3, rot: 2 }), t('drums', 'd', { hits: 8 })]))
    await flush()
    ticks(64)
    const pat = euclid(3, 16, 2)
    const bass = h.notes.filter((n) => n.sound === 'va')
    expect(bass.length).toBe(12)
    expect(bass.every((n) => pat[n.at % 16])).toBe(true)
    const hats = h.notes.filter((n) => n.sound === 'hat')
    expect(hats.length).toBe(32) // 8 a bar, the composer's own hats gone
    expect(hats.every((n) => euclid(8, 16, 0)[n.at % 16])).toBe(true)
  })

  it('sends to the delay and sets macros; a reset macro goes back to the built value', async () => {
    const lead = t('lead', 'l', { sound: 'va', delay: 0.4, macros: { cutoff: 900 } })
    configureWorkstation('w', cfg([lead]))
    await flush()
    const v = h.voices[0]
    expect(v.send).toHaveBeenCalledWith({ bus: 2 }, 0.4)
    expect(v.param).toHaveBeenLastCalledWith('cutoff', 900)
    configureWorkstation('w', cfg([{ ...lead, macros: { cutoff: 99999 } }]))
    expect(v.param).toHaveBeenLastCalledWith('cutoff', 12000) // clamped to the macro's range
    configureWorkstation('w', cfg([{ ...lead, macros: {} }]))
    expect(v.param).toHaveBeenLastCalledWith('cutoff', 9000) // the va engine's own default
  })
})

describe('what the outputs report', () => {
  it('Step and Bar follow what is heard, not the scheduler running ahead', async () => {
    configureWorkstation('w', cfg([t('bass', 'b', { sound: 'va' })]))
    await flush()
    ticks(20) // scheduled ahead: bar 1, step 3 (ticks at t = 0 … 19)
    expect(readWorkstation('w', 5.5)).toMatchObject({ step: 5, barIndex: 0 })
    expect(readWorkstation('w', 17)).toMatchObject({ step: 1, barIndex: 1 })
  })
})

