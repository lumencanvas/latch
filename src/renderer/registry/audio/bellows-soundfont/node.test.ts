/** SoundFont's executor against a stand-in for its manager (which needs bellows and Web Audio). */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  cfg: [] as Array<Record<string, unknown>>,
  triggers: [] as Array<[number[], number]>,
  gates: [] as Array<[boolean, number[], number]>,
  routed: [] as boolean[],
  presets: new Map<string, Array<{ name: string; bank: number; program: number }>>(),
  loading: new Set<string>(),
  status: { presetName: '', error: null as string | null },
}))
vi.mock('@latch/engine-ts/nodes/audio/bellows-soundfont/soundfontManager', () => ({
  configureSoundfont: (_id: string, cfg: Record<string, unknown>) => h.cfg.push(cfg),
  sfTrigger: (_id: string, notes: number[], vel: number) => h.triggers.push([notes, vel]),
  sfGate: (_id: string, high: boolean, notes: number[], vel: number) =>
    h.gates.push([high, notes, vel]),
  sfRoute: (_id: string, wired: boolean) => {
    h.routed.push(wired)
    return { channel: true }
  },
  sfStatus: () => h.status,
  fontPresets: (source: string) => h.presets.get(source) ?? [],
  fontLoading: (source: string) => h.loading.has(source),
}))

import spec from '@latch/engine-ts/nodes/audio/bellows-soundfont'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks the manager, so its runs aren't the app's: the stories' are what the native replay
// checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const play = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'sf', controls, inputs })

beforeEach(() => {
  resetNodeState()
  Object.assign(h, {
    cfg: [],
    triggers: [],
    gates: [],
    routed: [],
    status: { presetName: '', error: null },
  })
  h.presets.clear()
  h.loading.clear()
})

describe('bellows-soundfont (SoundFont)', () => {
  it('plays a URL over the library file, with its settings kept in range', async () => {
    await play({
      font: 'asset_1',
      url: '  https://x.test/gm.sf2 ',
      preset: 3,
      gain: 5,
      pan: -4,
      attack: 20,
      release: -1,
    })
    expect(h.cfg[0]).toEqual({
      source: 'https://x.test/gm.sf2',
      preset: 3,
      gain: 2,
      pan: -1,
      send: 0,
      attack: 10,
      release: 0,
    })
    await play({ font: 'asset_1' })
    expect(h.cfg[1].source).toBe('asset_1')
  })

  it('plays a chord of valid notes, or the Note, once per trigger', async () => {
    await play({}, { notes: [60, 64, '67', 200, -1, 'x'], trigger: 1, velocity: 127 })
    await play({}, { notes: [60], trigger: 1 }) // held: no second hit
    expect(h.triggers).toEqual([[[60, 64, 67], 1]])
    await play({ note: 72.4 }, { trigger: 0 })
    await play({ note: 72.4 }, { trigger: 1, velocity: 0.5 })
    expect(h.triggers[1]).toEqual([[72], 0.5]) // a 0–1 velocity is taken as is
  })

  it('holds notes while the gate is high', async () => {
    await play({ note: 48 }, { gate: true, velocity: 64 })
    await play({ note: 48 }, { gate: false })
    expect(h.gates[0][0]).toBe(true)
    expect(h.gates[0][1]).toEqual([48])
    expect(h.gates[0][2]).toBeCloseTo(64 / 127)
    expect(h.gates[1][0]).toBe(false)
  })

  it('lists the font’s presets, and reports loading, the preset and errors', async () => {
    h.presets.set('gm.sf2', [
      { name: 'Piano', bank: 0, program: 0 },
      { name: 'Strings', bank: 0, program: 48 },
    ])
    h.status = { presetName: 'Strings', error: null }
    const out = await play({ url: 'gm.sf2' })
    expect(out.get('presets')).toEqual(['0: Piano (0:0)', '1: Strings (0:48)'])
    expect([
      out.get('presetCount'),
      out.get('presetName'),
      out.get('error'),
      out.get('loading'),
    ]).toEqual([2, 'Strings', '', false])
    h.loading.add('big.sf2')
    h.status = { presetName: '', error: 'not a SoundFont' }
    const next = await play({ url: 'big.sf2' })
    expect([next.get('loading'), next.get('error'), next.get('presetCount')]).toEqual([
      true,
      'not a SoundFont',
      0,
    ])
  })

  it('with nothing to play, asks the manager to let go', async () => {
    const out = await play({})
    expect(h.cfg[0].source).toBe('')
    expect(out.get('loading')).toBe(false)
  })
})
