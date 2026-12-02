import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { biquadResponseDb, logFrequencies } from '@/utils/biquadResponse'
import FilterResponsePreview from '@/components/preview/FilterResponsePreview.vue'

// Checked against Chrome's own BiquadFilterNode.getFrequencyResponse (0.0001 dB, all four types).
describe('biquadResponseDb (the Web Audio biquad, by its formulas)', () => {
  it('lowpass: Q is in dB, so 0 dB at the cutoff with Q 0, and −3 dB with Q −3.01 (Butterworth)', () => {
    expect(biquadResponseDb('lowpass', 1000, 0, [1000])[0]).toBeCloseTo(0, 2)
    expect(biquadResponseDb('lowpass', 1000, -3.0103, [1000])[0]).toBeCloseTo(-3.01, 1)
    const [low, high] = biquadResponseDb('lowpass', 1000, 0, [20, 16000])
    expect(low).toBeCloseTo(0, 1)
    expect(high).toBeLessThan(-40)
  })

  it('highpass mirrors it; bandpass peaks at 0 dB; notch cuts deep at the centre', () => {
    const [hpLow, hpHigh] = biquadResponseDb('highpass', 1000, 0, [30, 15000])
    expect(hpLow).toBeLessThan(-40)
    expect(hpHigh).toBeCloseTo(0, 1)
    expect(biquadResponseDb('bandpass', 800, 4, [800])[0]).toBeCloseTo(0, 2)
    expect(biquadResponseDb('bandpass', 800, 4, [100])[0]).toBeLessThan(-20)
    expect(biquadResponseDb('notch', 1500, 2, [1500])[0]).toBeLessThan(-60)
  })

  it('a higher Q makes the lowpass peak at its cutoff', () => {
    expect(biquadResponseDb('lowpass', 500, 12, [500])[0]).toBeCloseTo(12, 1)
  })

  it('log frequencies run 20 Hz to 20 kHz', () => {
    const f = logFrequencies(4)
    expect(f[0]).toBeCloseTo(20)
    expect(f[3]).toBeCloseTo(20000)
    expect(f[1]).toBeCloseTo(200)
  })
})

describe('FilterResponsePreview', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('Filter draws its one curve; SVF Filter its four; a different Q draws differently', () => {
    const a = mount(FilterResponsePreview, { props: { data: { nodeType: 'filter', type: 'lowpass', frequency: 800, Q: 1 } } })
    expect(a.findAll('path.curve')).toHaveLength(1)
    const b = mount(FilterResponsePreview, { props: { data: { nodeType: 'filter', type: 'lowpass', frequency: 800, Q: 15 } } })
    expect(b.find('path.curve').attributes('d')).not.toBe(a.find('path.curve').attributes('d'))
    expect(mount(FilterResponsePreview, { props: { data: { nodeType: 'svf-filter', cutoff: 2000, resonance: 0.3 } } }).findAll('path.curve')).toHaveLength(4)
    // Q below the executor's floor draws what plays (Q 0.0001), not a −20 dB dip
    const d = (Q: number) => mount(FilterResponsePreview, { props: { data: { nodeType: 'filter', type: 'lowpass', frequency: 800, Q } } }).find('path.curve').attributes('d')
    expect(d(-20)).toBe(d(0.0001))
  })
})
