import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => {
  const cbs = new Set<(t: number) => void>()
  const notes: Array<{ midi: number; at: number; rendering: boolean }> = []
  const voices: string[] = []
  const b = {
    rendering: false,
    clock: { at: (_: string, cb: (t: number) => void) => { cbs.add(cb); return () => cbs.delete(cb) } },
    bpm: vi.fn(), swing: vi.fn(), start: vi.fn(), stop: vi.fn(),
    voice: (id: string) => (voices.push(id), { note: (midi: number, o: { at: number }) => notes.push({ midi, at: o.at, rendering: b.rendering }), dispose: vi.fn(), send: vi.fn(), fx: vi.fn(), gain: vi.fn(), route: vi.fn() }),
    renderSeconds: 0,
    async render({ seconds }: { seconds: number }) {
      b.renderSeconds = seconds
      b.rendering = true
      for (let i = 0; i < 64; i++) for (const cb of [...cbs]) cb(i * 0.1)
      b.rendering = false
      return { left: new Float32Array(4), right: new Float32Array(4), sampleRate: 48000, wav: () => new ArrayBuffer(44) }
    },
  }
  return { cbs, notes, voices, b }
})
vi.mock('bellowsjs', () => ({ getPreset: () => { throw new Error('no preset') } }))
vi.mock('@/registry/audio/bellows-instrument/bellowsManager', () => ({
  acquireBellows: async () => h.b, currentBellows: () => h.b, isStaleKernelError: () => false, kernelGeneration: () => 1,
  registerKernelClient: vi.fn(), releaseDirectPorts: vi.fn(), releaseKernelIfIdle: vi.fn(), routeChannel: () => null, sharedDelayBus: () => ({ bus: 2 }), tuneDelayBus: vi.fn(), sharedReverbBus: () => null,
}))

import { configureWorkstation, exportWorkstation, readWorkstation, pieceSeconds, __resetWorkstationsForTest, type WorkstationConfig } from '@/services/audio/workstation/workstationManager'
import { playedByCore } from '@/services/audio/workstation/playedByCore'
import { compose } from '@/services/audio/workstation/composer'
import { defaultTracks } from '@/services/audio/workstation/tracks'

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) }
const cfg = (playing: boolean, extra: Partial<WorkstationConfig> = {}): WorkstationConfig => ({ seed: 'export', style: 'lofi', key: 'auto', scale: 'auto', bpm: 0, playing, energy: 1, tracks: defaultTracks(), level: 0.8, reverb: 0.3, ...extra })
const liveTicks = (n: number) => { for (let i = 0; i < n; i++) for (const cb of [...h.cbs]) cb(100 + i) }

beforeEach(() => {
  __resetWorkstationsForTest()
  h.cbs.clear()
  h.notes.length = 0
  h.voices.length = 0
  h.b.rendering = false
  h.b.bpm.mockClear()
})

describe('workstation export', () => {
  it('renders the song from the top without moving the live performance', async () => {
    configureWorkstation('w', cfg(true))
    await flush()
    expect(h.cbs.size).toBe(1)
    liveTicks(20) // into bar 1
    const before = readWorkstation('w', 0)!
    const pendingBefore = readWorkstation('w', 0) && h.notes.filter((n) => !n.rendering).length
    const { wav, seconds } = await exportWorkstation('w')
    expect(wav.type).toBe('audio/wav')
    const piece = compose('export', cfg(true), 0)
    expect(seconds).toBeCloseTo(pieceSeconds(piece) + 3, 5)
    expect(h.b.renderSeconds).toBe(seconds)
    // The render played from bar 0: its notes start at the render's first tick.
    const rendered = h.notes.filter((n) => n.rendering)
    expect(rendered.length).toBeGreaterThan(0)
    expect(Math.min(...rendered.map((n) => n.at))).toBe(0)
    // Live position and live note count are untouched by the render.
    const after = readWorkstation('w', 0)!
    expect(after.barIndex).toBe(before.barIndex)
    expect(h.notes.filter((n) => !n.rendering).length).toBe(pendingBefore)
    expect(after.due.every((d) => d.t >= 100)).toBe(true) // no render-time hits leaked into the flow's outputs
  })

  it('exports a stopped band through a clock callback it removes afterwards', async () => {
    configureWorkstation('s', cfg(true))
    await flush()
    configureWorkstation('s', cfg(false))
    expect(h.cbs.size).toBe(0)
    await exportWorkstation('s')
    expect(h.notes.some((n) => n.rendering)).toBe(true)
    expect(h.cbs.size).toBe(0)
    liveTicks(4)
    expect(h.notes.some((n) => !n.rendering)).toBe(false)
  })

  it('puts back the tempo of a band that is playing after exporting a stopped one', async () => {
    configureWorkstation('stopped', cfg(true, { seed: 'b', bpm: 140 }))
    await flush()
    configureWorkstation('stopped', cfg(false, { seed: 'b', bpm: 140 }))
    configureWorkstation('playing', cfg(true, { seed: 'a', bpm: 100 })) // the live tempo is now 100
    await flush()
    await exportWorkstation('stopped')
    expect(h.b.bpm.mock.calls.map((c) => c[0]).slice(-2)).toEqual([140, 100])
  })

  it('loads the new style\'s instruments when the style changed while stopped', async () => {
    configureWorkstation('w', cfg(true))
    await flush()
    configureWorkstation('w', cfg(false, { style: 'techno' }))
    const before = h.voices.length
    await exportWorkstation('w')
    expect(h.voices.length).toBeGreaterThan(before)
  })

  it('renders the band the Rust core plays, on voices made for the export and freed after it', async () => {
    playedByCore.set('core', cfg(true))
    const { seconds } = await exportWorkstation('core')
    expect(seconds).toBeCloseTo(pieceSeconds(compose('export', cfg(true), 0)) + 3, 5)
    expect(h.notes.length).toBeGreaterThan(0)
    expect(h.notes.every((n) => n.rendering)).toBe(true)
    expect(h.cbs.size).toBe(0)
    expect(readWorkstation('core', 0)).toBeNull()
    playedByCore.delete('core')
  })

  it('asks for Play before the band has loaded', async () => {
    await expect(exportWorkstation('none')).rejects.toThrow(/Press Play first/)
  })
})
