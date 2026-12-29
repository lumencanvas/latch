import { describe, it, expect, beforeEach, vi } from 'vitest'

const h = vi.hoisted(() => ({ panVols: [] as Array<{ volume: { value: number }; pan: { value: number }; disposed: boolean }>, outs: [] as Array<{ gain: { value: number }; disposed: boolean }> }))
vi.mock('tone', () => {
  class Node { disposed = false; connect = vi.fn(); disconnect = vi.fn(); dispose() { this.disposed = true } }
  return {
    PanVol: class extends Node { volume = { value: 0 }; pan = { value: 0 }; constructor() { super(); h.panVols.push(this) } },
    Meter: class extends Node { getValue() { return 0.5 } },
    Gain: class extends Node { gain: { value: number }; constructor(v: number) { super(); this.gain = { value: v }; h.outs.push(this) } },
  }
})

import spec from '@latch/engine-ts/nodes/audio/mixer'
import { audible, levelToDb } from '@latch/engine-ts/nodes/audio/mixer/logic'
import { runFrames, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const src = () => ({ connect: vi.fn(), disconnect: vi.fn() })

beforeEach(() => {
  resetNodeState()
  h.panVols = []
  h.outs = []
})

describe('mixer logic', () => {
  it('solo silences the others in this mixer; mute always wins', () => {
    const c = (o: object) => ({ level: 1, pan: 0, mute: false, solo: false, ...o })
    expect(audible([c({}), c({ solo: true }), c({ solo: true, mute: true }), c({})])).toEqual([false, true, false, false])
    expect(audible([c({}), c({ mute: true })])).toEqual([true, false])
    expect([levelToDb(1), levelToDb(0)]).toEqual([0, -Infinity])
  })
})

describe('mixer (Mixer)', () => {
  it('wires each input to its strip, applies level and pan, and reports levels', async () => {
    const a = src()
    const [out] = await runFrames(spec, [{ inputs: { a }, controls: { level_a: 0.5, pan_a: -1, master: 0.7 } }], 'm1')
    expect(a.connect).toHaveBeenCalledWith(h.panVols[0])
    expect(h.panVols[0].volume.value).toBeCloseTo(-6.02, 1)
    expect(h.panVols[0].pan.value).toBe(-1)
    expect(h.outs[0].gain.value).toBe(0.7)
    expect(out.get('levels')).toEqual([0.5, 0.5, 0.5, 0.5])
    expect(out.get('audio')).toBe(h.outs[0])
  })

  it('mutes the unsoloed channels, rewires a changed input, and cleans up on Stop', async () => {
    const a = src()
    const b = src()
    await runFrames(spec, [{ inputs: { a }, controls: { solo_b: true } }], 'm2')
    expect(h.panVols[0].volume.value).toBe(-Infinity)
    expect(h.panVols[1].volume.value).not.toBe(-Infinity)
    await runFrames(spec, [{ inputs: { a: b } }], 'm2')
    expect(a.disconnect).toHaveBeenCalledWith(h.panVols[0])
    expect(b.connect).toHaveBeenCalledWith(h.panVols[0])
    resetNodeState()
    expect(b.disconnect).toHaveBeenCalled()
    expect(h.panVols.every((p) => p.disposed) && h.outs[0].disposed).toBe(true)
  })
})
