//! src/renderer/utils/fft.ts and utils/biquad.ts: the FFT, Hann window, Welch PSD and band power,
//! and the RBJ biquads the Muse's detectors use.
//!
//! The TypeScript keeps its buffers in `Float32Array`s, so every store rounds to a float and
//! every read widens back; the arithmetic between is double. These do the same, in the same
//! order, so the bits match.

use latch_value::math::{cos, sin};
use std::f64::consts::PI;

/// `fft(re, im)`: in place, radix-2, `n` a power of two.
pub fn fft(re: &mut [f32], im: &mut [f32]) {
    let n = re.len();
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= n {
        let ang = (-2.0 * PI) / len as f64;
        let (wr, wi) = (cos(ang), sin(ang));
        let half = len >> 1;
        for i in (0..n).step_by(len) {
            let (mut cr, mut ci) = (1.0f64, 0.0f64);
            for k in 0..half {
                let (a, b) = (i + k, i + k + half);
                let pr = f64::from(re[a]);
                let pi = f64::from(im[a]);
                let qr = f64::from(re[b]) * cr - f64::from(im[b]) * ci;
                let qi = f64::from(re[b]) * ci + f64::from(im[b]) * cr;
                re[a] = (pr + qr) as f32;
                im[a] = (pi + qi) as f32;
                re[b] = (pr - qr) as f32;
                im[b] = (pi - qi) as f32;
                let ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = ncr;
            }
        }
        len <<= 1;
    }
}

/// `hannWindow(n)`.
pub fn hann_window(n: usize) -> Vec<f32> {
    (0..n).map(|i| (0.5 - 0.5 * cos((2.0 * PI * i as f64) / (n - 1) as f64)) as f32).collect()
}

/// `welchPsd(signal, { sampleRate })` with its defaults: 256-sample segments, hop 128, the last
/// four. `None` where the TypeScript throws (too short).
pub fn welch_psd(signal: &[f64], sample_rate: f64) -> Option<Vec<f32>> {
    let (segment, hop, segments) = (256usize, 128usize, 4usize);
    let need = segment + (segments - 1) * hop;
    if signal.len() < need {
        return None;
    }
    let base = signal.len() - need;
    let hann = hann_window(segment);
    let winpow: f64 = hann.iter().fold(0.0, |s, h| s + f64::from(*h) * f64::from(*h));
    let half = segment >> 1;
    let mut out = vec![0f32; half + 1];
    let (mut re, mut im) = (vec![0f32; segment], vec![0f32; segment]);
    for s in 0..segments {
        let off = base + s * hop;
        let mut mean = 0.0;
        for x in &signal[off..off + segment] {
            mean += x;
        }
        mean /= segment as f64;
        for i in 0..segment {
            re[i] = ((signal[off + i] - mean) * f64::from(hann[i])) as f32;
            im[i] = 0.0;
        }
        fft(&mut re, &mut im);
        for k in 0..=half {
            let (r, m) = (f64::from(re[k]), f64::from(im[k]));
            let p = (r * r + m * m) / (sample_rate * winpow);
            let p = if k == 0 || k == half { p } else { 2.0 * p };
            out[k] = (f64::from(out[k]) + p / segments as f64) as f32;
        }
    }
    Some(out)
}

/// `bandPower(psd, sampleRate, lo, hi)`.
pub fn band_power(psd: &[f32], sample_rate: f64, lo: f64, hi: f64) -> f64 {
    let segment = (psd.len() - 1) * 2;
    let df = sample_rate / segment as f64;
    let k1 = ((hi / df).ceil() as usize).min(psd.len());
    let mut sum = 0.0;
    for p in psd.iter().take(k1).skip((lo / df).ceil() as usize) {
        sum += f64::from(*p) * df;
    }
    sum
}

/// `Biquad`: transposed direct form II.
#[derive(Clone)]
pub struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl Biquad {
    fn new(b0: f64, b1: f64, b2: f64, a1: f64, a2: f64) -> Self {
        Biquad { b0, b1, b2, a1, a2, z1: 0.0, z2: 0.0 }
    }

    /// Two in a row: `b.step(a.step(x))`.
    pub fn chain(stages: &mut [Biquad; 2], x: f64) -> f64 {
        let y = stages[0].step(x);
        stages[1].step(y)
    }

    pub fn step(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

/// The TypeScript's `q = 0.7071`, not 1/√2: the bits differ.
#[allow(clippy::approx_constant)]
const Q: f64 = 0.7071;

/// `bqLowpass(f0, fs)`.
pub fn lowpass(f0: f64, fs: f64) -> Biquad {
    let w = (2.0 * PI * f0) / fs;
    let (c, s) = (cos(w), sin(w));
    let al = s / (2.0 * Q);
    let a0 = 1.0 + al;
    Biquad::new((1.0 - c) / 2.0 / a0, (1.0 - c) / a0, (1.0 - c) / 2.0 / a0, (-2.0 * c) / a0, (1.0 - al) / a0)
}

/// `bqHighpass(f0, fs)`.
pub fn highpass(f0: f64, fs: f64) -> Biquad {
    let w = (2.0 * PI * f0) / fs;
    let (c, s) = (cos(w), sin(w));
    let al = s / (2.0 * Q);
    let a0 = 1.0 + al;
    Biquad::new((1.0 + c) / 2.0 / a0, (-(1.0 + c)) / a0, (1.0 + c) / 2.0 / a0, (-2.0 * c) / a0, (1.0 - al) / a0)
}

/// `bqBandpass(lo, hi, fs)`: a high-pass then a low-pass.
pub fn bandpass(lo: f64, hi: f64, fs: f64) -> [Biquad; 2] {
    [highpass(lo, fs), lowpass(hi, fs)]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tone_lands_in_its_band() {
        let signal: Vec<f64> = (0..768).map(|n| 10.0 * sin(2.0 * PI * 10.0 * n as f64 / 256.0)).collect();
        let psd = welch_psd(&signal, 256.0).unwrap();
        let alpha = band_power(&psd, 256.0, 8.0, 13.0);
        let beta = band_power(&psd, 256.0, 13.0, 30.0);
        assert!(alpha > 40.0 && beta < alpha / 100.0, "{alpha} {beta}");
        assert!(welch_psd(&signal[..639], 256.0).is_none());
        let mut bp = bandpass(1.0, 10.0, 256.0);
        let dc = (0..2000).fold(0.0, |_, _| Biquad::chain(&mut bp, 5.0));
        assert!(dc.abs() < 1e-6);
    }
}
