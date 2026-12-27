import { describe, it, expect, vi, beforeEach } from 'vitest'

type Osc = {
  options: { frequency: number; type: string; volume: number }
  frequency: { value: number }
  detune: { value: number }
  volume: { value: number }
  type: string
  started: boolean
  disposed: boolean
}
const h = vi.hoisted(() => ({ oscs: [] as Osc[] }))
vi.mock('tone', () => {
  class Node {
    disposed = false
    connect = vi.fn()
    disconnect = vi.fn()
    dispose() {
      this.disposed = true
    }
  }
  return {
    Oscillator: class extends Node {
      options: Osc['options']
      frequency: { value: number }
      detune = { value: 0 }
      volume: { value: number }
      type: string
      started = false
      constructor(o: Osc['options']) {
        super()
        this.options = o
        this.frequency = { value: o.frequency }
        this.volume = { value: o.volume }
        this.type = o.type
        h.oscs.push(this as unknown as Osc)
      }
      start() {
        this.started = true
        return this
      }
    },
  }
})

import spec from '@latch/engine-ts/nodes/audio/oscillator'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const play = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'osc', controls, inputs })

beforeEach(() => {
  resetNodeState()
  h.oscs = []
})

describe('oscillator (Oscillator)', () => {
  it('starts one oscillator with its settings, and keeps it', async () => {
    const out = await play({ frequency: 220, waveform: 'square', volume: -12 })
    await play({ frequency: 220, waveform: 'square', volume: -12 })
    expect(h.oscs).toHaveLength(1)
    const osc = h.oscs[0]
    expect(osc.options).toEqual({ frequency: 220, type: 'square', volume: -12 })
    expect(osc.started).toBe(true)
    expect(out.get('audio')).toBe(osc)
    expect(out.get('frequency')).toBe(220)
  })

  it('follows changes as it plays, a wired frequency and detune winning', async () => {
    await play({ frequency: 220 })
    const out = await play(
      { frequency: 220, detune: 5, waveform: 'sawtooth' },
      { frequency: 330, detune: -20 }
    )
    const osc = h.oscs[0]
    expect([osc.frequency.value, osc.detune.value, osc.type]).toEqual([330, -20, 'sawtooth'])
    expect(out.get('frequency')).toBe(330)
  })

  it('defaults to a 440 Hz sine at -6 dB', async () => {
    await play()
    expect(h.oscs[0].options).toEqual({ frequency: 440, type: 'sine', volume: -6 })
  })

  it('keeps the volume between -96 and +6 dB', async () => {
    await play({ volume: 40 })
    expect(h.oscs[0].volume.value).toBe(6)
    await play({ volume: -500 })
    expect(h.oscs[0].volume.value).toBe(-96)
  })

  it('on Stop frees the oscillator, and Play makes a new one', async () => {
    await play()
    resetNodeState()
    expect(h.oscs[0].disposed).toBe(true)
    await play()
    expect(h.oscs).toHaveLength(2)
  })
})
