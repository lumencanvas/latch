/**
 * The magnitude response of a Web Audio BiquadFilterNode, computed from the spec's own formulas
 * (Audio EQ Cookbook as the Web Audio spec adapts it), so a node can draw its filter's curve
 * without an audio context. Note the spec's quirk: for lowpass and highpass, Q is in dB.
 */
export type BiquadType = 'lowpass' | 'highpass' | 'bandpass' | 'notch'

/** |H(f)| in dB at each frequency in `freqs` (Hz), for a filter at `f0` Hz with `Q`. */
export function biquadResponseDb(type: BiquadType, f0: number, Q: number, freqs: readonly number[], sampleRate = 48000): number[] {
  const nyquist = sampleRate / 2
  const w0 = (2 * Math.PI * Math.min(Math.max(f0, 1), nyquist - 1)) / sampleRate
  const cos = Math.cos(w0)
  const sin = Math.sin(w0)
  const resonant = type === 'lowpass' || type === 'highpass'
  const alpha = resonant ? sin / (2 * Math.pow(10, Q / 20)) : sin / (2 * Math.max(Q, 1e-4))
  let b0: number, b1: number, b2: number
  switch (type) {
    case 'lowpass': b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2; break
    case 'highpass': b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2; break
    case 'bandpass': b0 = alpha; b1 = 0; b2 = -alpha; break
    case 'notch': b0 = 1; b1 = -2 * cos; b2 = 1; break
  }
  const a0 = 1 + alpha
  const a1 = -2 * cos
  const a2 = 1 - alpha
  return freqs.map((f) => {
    const w = (2 * Math.PI * f) / sampleRate
    // H(e^{jw}) = (b0 + b1 e^{-jw} + b2 e^{-2jw}) / (a0 + a1 e^{-jw} + a2 e^{-2jw})
    const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w)
    const nr = b0 + b1 * c1 + b2 * c2
    const ni = -(b1 * s1 + b2 * s2)
    const dr = a0 + a1 * c1 + a2 * c2
    const di = -(a1 * s1 + a2 * s2)
    const mag = Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di))
    return 20 * Math.log10(Math.max(mag, 1e-6))
  })
}

/** `n` frequencies spaced evenly on a log scale from `lo` to `hi` Hz. */
export function logFrequencies(n: number, lo = 20, hi = 20000): number[] {
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push(lo * Math.pow(hi / lo, i / (n - 1)))
  return out
}
