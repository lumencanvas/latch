/**
 * Workstation's executor against a stand-in manager: what it asks the band to play, and what it
 * reads back out. The composer and track list are real (tests/unit/services/audio/workstation-*).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WorkstationConfig } from '@/services/audio/workstation/workstationManager'

const h = vi.hoisted(() => ({
  cfgs: [] as WorkstationConfig[],
  bumps: new Map<string, number>(),
  read: null as Record<string, unknown> | null,
  now: 10,
}))
vi.mock('@/services/audio/workstation/workstationManager', () => ({
  configureWorkstation: (_id: string, cfg: WorkstationConfig) => h.cfgs.push(cfg),
  bumpSeed: (id: string) => h.bumps.set(id, (h.bumps.get(id) ?? 0) + 1),
  seedBumpOf: (id: string) => h.bumps.get(id) ?? 0,
  readWorkstation: () => h.read,
  routeWorkstation: () => 'band',
  exportWorkstation: async () => ({ wav: new Blob(), seconds: 0, song: '' }),
}))
vi.mock('@/services/audio/AudioManager', () => ({
  Tone: { getContext: () => ({ rawContext: { currentTime: h.now } }) },
}))
vi.mock('@/services/capture/recorder', () => ({ saveFile: () => {} }))

import spec, { nextSeed } from '@latch/engine-ts/nodes/audio/bellows-workstation'
import { defaultTracks, trackPorts } from '@/services/audio/workstation/tracks'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// Its runs are against a stand-in manager, not the band: the vector replay checks the real one
// through its net stories (node.vectors.ts), so these aren't recorded.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const panel = defaultTracks()
const frame = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, {
    nodeId: 'ws',
    controls: { tracks: panel, _dynamicInputs: trackPorts(panel), ...controls },
    inputs,
  })
const last = () => h.cfgs[h.cfgs.length - 1]
const readout = (over: Record<string, unknown> = {}) => ({
  due: [],
  piece: { key: 'D', scale: 'dorian', bpm: 84 },
  bar: { chord: { name: 'Dm7', midi: [62, 65, 69, 72] }, section: 'verse', energy: 0.6 },
  barIndex: 3,
  step: 5,
  lastBass: 38,
  lastLead: 74,
  trackHits: new Map<string, number[]>(),
  error: null,
  ...over,
})

beforeEach(() => {
  resetNodeState()
  h.cfgs.length = 0
  h.bumps.clear()
  h.read = null
  h.now = 10
})

describe('bellows-workstation (Workstation)', () => {
  it('plays the typed seed; a wired one wins, and an empty wired one leaves the typed', async () => {
    await frame({ seed: ' rain ' })
    await frame({ seed: 'rain' }, { seed: 'snow' })
    await frame({ seed: 'rain' }, { seed: '  ' })
    await frame({ seed: '' })
    expect(h.cfgs.map((c) => c.seed)).toEqual(['rain', 'snow', 'rain', 'latch'])
  })

  it('New Seed writes seed+1, seed+2 into Seed, once per press, so Stop and Play keep the song', async () => {
    // As the engine does: a _controlUpdates output is written into the node's controls.
    const controls: Record<string, unknown> = { seed: 'rain' }
    const step = async (next: number) => {
      const out = await frame(controls, { next })
      Object.assign(controls, (out.get('_controlUpdates') as Record<string, unknown> | undefined) ?? {})
      return out
    }
    await step(0)
    const pressed = await step(1)
    await step(1) // held: once per press
    await step(0)
    await step(1)
    expect(h.cfgs.map((c) => c.seed)).toEqual(['rain', 'rain+1', 'rain+1', 'rain+1', 'rain+2'])
    expect([pressed.get('seedOut'), pressed.get('_controlUpdates')]).toEqual(['rain+1', { seed: 'rain+1' }])
    resetNodeState() // Stop, Play
    await step(0)
    expect(last().seed).toBe('rain+2')
  })

  it('with a seed wired in, New Seed steps from it until Stop and leaves the field alone', async () => {
    const pressed = await frame({ seed: 'rain' }, { seed: 'snow', next: 1 })
    await frame({ seed: 'rain' }, { seed: 'snow', next: 0 })
    expect(h.cfgs.map((c) => c.seed)).toEqual(['snow+1', 'snow+1'])
    expect(pressed.has('_controlUpdates')).toBe(false)
    // Unwired, the typed seed plays as it is, not with the wired one's step.
    await frame({ seed: 'rain' })
    expect(last().seed).toBe('rain')
    // An empty wired seed is the typed one: New Seed writes the next into the field.
    const typed = await frame({ seed: 'rain' }, { seed: ' ', next: 1 })
    expect(typed.get('_controlUpdates')).toEqual({ seed: 'rain+1' })
  })

  it('nextSeed counts on from a stepped seed', () => {
    expect(['rain', 'rain+1', 'rain+9', 'a+b', 'snow +2'].map(nextSeed)).toEqual(['rain+1', 'rain+2', 'rain+10', 'a+b+1', 'snow +3'])
  })

  it('a wired style by id or name wins; an empty or unknown one leaves the chosen style', async () => {
    await frame({ style: 'techno' })
    await frame({ style: 'techno' }, { style: 'House' })
    await frame({ style: 'techno' }, { style: '' })
    await frame({ style: 'techno' }, { style: 'polka' })
    await frame({ style: 'polka' })
    expect(h.cfgs.map((c) => c.style)).toEqual(['techno', 'house', 'techno', 'techno', 'lofi'])
  })

  it('keeps tempo, energy and level in range and passes Play', async () => {
    await frame({ bpm: 500, energy: 3, level: 9, playing: false, key: 'E', scale: 'minor' })
    const c = last()
    expect([c.bpm, c.energy, c.level, c.playing, c.key, c.scale]).toEqual([
      220,
      1,
      1.5,
      false,
      'E',
      'minor',
    ])
    await frame({ bpm: -5, energy: -3, level: -1 })
    expect([last().bpm, last().energy, last().level, last().playing]).toEqual([0, -1, 0, true])
  })

  it('a track’s level inlet sets its level; a wired Tracks list replaces the panel', async () => {
    await frame({}, { level_t2: 0.25 })
    expect(last().tracks.find((t) => t.id === 't2')!.level).toBe(0.25)
    const out = await frame({}, { tracks: ['pad', 'lead'] })
    expect(last().tracks.map((t) => t.role)).toEqual(['pad', 'lead'])
    expect(out.get('_dynamicInputs')).toEqual(trackPorts(last().tracks)) // its inlets follow
    expect((await frame()).has('_dynamicInputs')).toBe(false) // unchanged: not sent again
  })

  it('pulses the drums and lead as they are heard, and follows the song', async () => {
    h.read = readout({
      due: [
        { part: 'kick', midi: 36, vel: 1, t: 9.9 },
        { part: 'clap', midi: 39, vel: 1, t: 9.9 },
        { part: 'lead', midi: 74, vel: 1, t: 9.95 },
      ],
    })
    const out = await frame()
    expect([out.get('kick'), out.get('snare'), out.get('hat'), out.get('leadHit')]).toEqual([
      1, 1, 0, 1,
    ])
    expect([
      out.get('bass'),
      out.get('lead'),
      out.get('chord'),
      out.get('section'),
      out.get('bar'),
      out.get('step'),
    ]).toEqual([38, 74, 'Dm7', 'verse', 3, 5])
    expect([
      out.get('chordNotes'),
      out.get('intensity'),
      out.get('song'),
      out.get('audio'),
    ]).toEqual([[62, 65, 69, 72], 0.6, 'D dorian, 84 BPM', 'band'])
    h.read = readout()
    const next = await frame()
    expect([next.get('kick'), next.get('snare'), next.get('leadHit')]).toEqual([0, 0, 0])
  })

  it('each track’s light is 1 as it plays and falls to 0 over 0.3 s; nothing scheduled ahead counts', async () => {
    h.read = readout({
      trackHits: new Map([
        ['t1', [9.85]],
        ['t2', [10.5]],
        ['t3', [9]],
      ]),
    })
    const out = await frame()
    const a = out.get('activity') as number[]
    expect(a[0]).toBeCloseTo(0.5, 6)
    expect(a.slice(1)).toEqual([0, 0, 0, 0])
    h.read = null
    expect((await frame()).get('activity')).toEqual([0, 0, 0, 0, 0])
  })

  it('says why it is silent when the sound engine would not start', async () => {
    h.read = readout({ error: 'AudioWorklet is not available' })
    expect((await frame()).get('_error')).toBe('AudioWorklet is not available')
    h.read = readout()
    expect((await frame()).get('_error')).toBe(null)
  })
})
