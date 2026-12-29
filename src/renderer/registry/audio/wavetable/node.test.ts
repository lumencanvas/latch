/** Wavetable against a stand-in Tone.Oscillator; a drawn wave goes to the running oscillator. */
import { describe, it, expect, vi, beforeEach } from 'vitest'

type Wave = { real: Float32Array; imag: Float32Array }
type Osc = {
  options: { frequency: number; type: string; volume: number }
  frequency: { value: number }
  volume: { value: number }
  type: string
  started: boolean
  disposed: boolean
  _oscillator: { setPeriodicWave: ReturnType<typeof vi.fn> }
}
const h = vi.hoisted(() => ({ oscs: [] as Osc[], waves: [] as Wave[] }))
vi.mock('tone', () => ({
  gainToDb: (g: number) => 20 * Math.log10(g),
  getContext: () => ({
    rawContext: {
      createPeriodicWave: (real: Float32Array, imag: Float32Array) => {
        const w = { real, imag }
        h.waves.push(w)
        return w
      },
    },
  }),
  Oscillator: class {
    options: Osc['options']
    frequency: { value: number }
    volume: { value: number }
    type: string
    started = false
    disposed = false
    _oscillator = { setPeriodicWave: vi.fn() }
    constructor(o: Osc['options']) {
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
    dispose() {
      this.disposed = true
    }
  },
}))

import spec from '@latch/engine-ts/nodes/audio/wavetable'
import { runNode, resetNodeState } from '../../../../../tests/helpers/testNode'

// It mocks Tone, so its runs aren't the app's: the vector stories' (on tests/helpers/fakeAudio.ts)
// are what the native replay checks.
;(globalThis as { __latchVectors?: { skipFile(): void } }).__latchVectors?.skipFile()

const play = (controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}) =>
  runNode(spec, { nodeId: 'wt', controls, inputs })
const osc = () => h.oscs.at(-1)!
const cycle = (n: number, f: (phase: number) => number) =>
  Array.from({ length: n }, (_, t) => f((2 * Math.PI * t) / n))
/** The wave a PeriodicWave describes, at `phase` (Web Audio: Σ real·cos + imag·sin; DC ignored). */
const synth = (w: Wave, phase: number) => {
  let v = 0
  for (let k = 1; k < w.real.length; k++)
    v += w.real[k] * Math.cos(k * phase) + w.imag[k] * Math.sin(k * phase)
  return v
}

beforeEach(() => {
  resetNodeState()
  h.oscs.length = 0
  h.waves.length = 0
})

describe('wavetable (Wavetable)', () => {
  it('starts an oscillator at the frequency, preset and volume', async () => {
    const out = await play({ frequency: 220, preset: 'square', volume: 0.1 })
    expect(osc().options).toEqual({ frequency: 220, type: 'square', volume: -20 })
    expect(osc().started).toBe(true)
    expect(out.get('audio')).toBe(osc())
  })

  it('follows a wired frequency, the volume and a new preset', async () => {
    await play({ frequency: 220, preset: 'sine' })
    await play({ frequency: 220, preset: 'sawtooth', volume: 1 }, { frequency: 330 })
    expect([osc().frequency.value, osc().volume.value, osc().type]).toEqual([330, 0, 'sawtooth'])
    expect(h.oscs).toHaveLength(1)
  })

  it('plays a drawn wave the way it was drawn, not upside down', async () => {
    const ramp = cycle(64, (p) => p / Math.PI - 1) // rising from -1 to 1 over the cycle
    await play({ preset: 'custom', waveform: ramp })
    const [w] = h.waves
    expect(osc()._oscillator.setPeriodicWave).toHaveBeenCalledWith(w)
    // The wave rises through the middle of the cycle, as the drawing does.
    expect(synth(w, Math.PI + 0.3)).toBeGreaterThan(synth(w, Math.PI - 0.3))
    expect(w.imag[1]).toBeLessThan(0) // a rising ramp is −sin + …
    const sine = cycle(16, Math.sin)
    await play({ preset: 'custom', waveform: sine })
    expect(h.waves[1].imag[1]).toBeCloseTo(0.5) // positive on the sine term, as Tone writes it (Web Audio normalises the scale)
    expect(h.waves[1].real[1]).toBeCloseTo(0)
  })

  it('takes a wave of any length', async () => {
    await play({ preset: 'custom', waveform: cycle(7, Math.sin) })
    expect(h.waves).toHaveLength(1)
    expect(h.waves[0].imag[1]).toBeGreaterThan(0)
    await play({ preset: 'custom', waveform: [0.5] }) // one sample has no shape: ignored
    expect(h.waves).toHaveLength(1)
  })

  it('works the wave out again only when the drawing changes, and a preset replaces it', async () => {
    const sine = cycle(16, Math.sin)
    await play({ preset: 'custom', waveform: sine })
    await play({ preset: 'custom', waveform: [...sine] })
    expect(h.waves).toHaveLength(1)
    const half = sine.map((v) => v / 2)
    await play({ preset: 'custom', waveform: half })
    expect(h.waves).toHaveLength(2)
    await play({ preset: 'triangle', waveform: half })
    expect(osc().type).toBe('triangle')
    await play({ preset: 'custom', waveform: half }) // back to the same drawing: applied again
    expect(h.waves).toHaveLength(3)
  })

  it('on Stop frees the oscillator', async () => {
    await play()
    resetNodeState()
    expect(osc().disposed).toBe(true)
  })
})
