import { describe, it, expect } from 'vitest'
import { formatSlider } from '@/utils/controlValue'

describe('formatSlider', () => {
  it('shows as many decimals as the step has', () => {
    expect(formatSlider(50, 1)).toBe('50')
    expect(formatSlider(0.5, 0.1)).toBe('0.5')
    expect(formatSlider(0.25, 0.25)).toBe('0.25')
    expect(formatSlider(0.5, 0.05)).toBe('0.50')
    expect(formatSlider(0.5)).toBe('0.50') // the default step, 0.01
    expect(formatSlider(0.0005, 0.0001)).toBe('0.0005')
  })
  it('copes with no value or a bad step', () => {
    expect(formatSlider(undefined, 1)).toBe('0')
    expect(formatSlider(NaN, 0.1)).toBe('0.0')
    expect(formatSlider(3, 0)).toBe('3.00')
  })
})
