//! bellowsjs 1.0.0's `src/dsp/fft.ts`: the radix-2 complex FFT, the real transform over a
//! half-size one, and the periodic Hann window, as the audio tap's analysers
//! ([`crate::audio::analysis`]) and the offline pitch shift ([`super::spectral`]) use them. The
//! buffers are `Float32Array`s, so whatever is stored in one is rounded to 32 bits; the arithmetic
//! between is in doubles, as JavaScript's is.

use latch_value::math::{cos, log2, sin};
use latch_value::number::js_round;

const PI: f64 = std::f64::consts::PI;

/// A `Float32Array` store.
fn f(x: f64) -> f32 {
    x as f32
}

/// A `Float32Array` read.
fn d(x: f32) -> f64 {
    f64::from(x)
}

/// `Fft`: iterative in-place radix-2 Cooley-Tukey.
pub(crate) struct Fft {
    size: usize,
    rev: Vec<usize>,
    cos: Vec<f64>,
    sin: Vec<f64>,
}

impl Fft {
    pub(crate) fn new(size: usize) -> Self {
        let bits = js_round(log2(size as f64)) as u32;
        let rev = (0..size)
            .map(|i| {
                let mut r = 0usize;
                for b in 0..bits {
                    r = (r << 1) | ((i >> b) & 1);
                }
                r
            })
            .collect();
        let half = size >> 1;
        let angle = |i: usize| (-2.0 * PI * i as f64) / size as f64;
        Fft {
            size,
            rev,
            cos: (0..half).map(|i| cos(angle(i))).collect(),
            sin: (0..half).map(|i| sin(angle(i))).collect(),
        }
    }

    /// `forward`: no scaling.
    pub(crate) fn forward(&self, re: &mut [f32], im: &mut [f32]) {
        self.transform(re, im, 1.0);
    }

    /// `inverse`: scaled by `1 / size`.
    pub(crate) fn inverse(&self, re: &mut [f32], im: &mut [f32]) {
        self.transform(re, im, -1.0);
        let inv = 1.0 / self.size as f64;
        for i in 0..self.size {
            re[i] = f(d(re[i]) * inv);
            im[i] = f(d(im[i]) * inv);
        }
    }

    fn transform(&self, re: &mut [f32], im: &mut [f32], sign: f64) {
        let n = self.size;
        for i in 0..n {
            let j = self.rev[i];
            if j > i {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let mut len = 2;
        while len <= n {
            let half = len >> 1;
            let step = n / len;
            let mut start = 0;
            while start < n {
                for k in 0..half {
                    let t = k * step;
                    let (wr, wi) = (self.cos[t], sign * self.sin[t]);
                    let (i0, i1) = (start + k, start + k + half);
                    let xr = d(re[i1]) * wr - d(im[i1]) * wi;
                    let xi = d(re[i1]) * wi + d(im[i1]) * wr;
                    re[i1] = f(d(re[i0]) - xr);
                    im[i1] = f(d(im[i0]) - xi);
                    re[i0] = f(d(re[i0]) + xr);
                    im[i0] = f(d(im[i0]) + xi);
                }
                start += len;
            }
            len <<= 1;
        }
    }
}

/// `RealFft`: a real transform through a half-size complex one.
pub(crate) struct RealFft {
    size: usize,
    half: Fft,
    zr: Vec<f32>,
    zi: Vec<f32>,
    tw_cos: Vec<f64>,
    tw_sin: Vec<f64>,
}

impl RealFft {
    pub(crate) fn new(size: usize) -> Self {
        let m = size >> 1;
        let angle = |k: usize| (-2.0 * PI * k as f64) / size as f64;
        RealFft {
            size,
            half: Fft::new(m),
            zr: vec![0.0; m],
            zi: vec![0.0; m],
            tw_cos: (0..=m).map(|k| cos(angle(k))).collect(),
            tw_sin: (0..=m).map(|k| sin(angle(k))).collect(),
        }
    }

    /// `forward(input, outRe, outIm)`: `size / 2 + 1` bins.
    pub(crate) fn forward(&mut self, input: &[f32], out_re: &mut [f32], out_im: &mut [f32]) {
        let m = self.size >> 1;
        for i in 0..m {
            self.zr[i] = input[2 * i];
            self.zi[i] = input[2 * i + 1];
        }
        self.half.forward(&mut self.zr, &mut self.zi);
        let (zr, zi) = (&self.zr, &self.zi);
        out_re[0] = f(d(zr[0]) + d(zi[0]));
        out_im[0] = 0.0;
        out_re[m] = f(d(zr[0]) - d(zi[0]));
        out_im[m] = 0.0;
        for k in 1..=(m >> 1) {
            let j = m - k;
            let er = 0.5 * (d(zr[k]) + d(zr[j]));
            let ei = 0.5 * (d(zi[k]) - d(zi[j]));
            let or = 0.5 * (d(zi[k]) + d(zi[j]));
            let oi = -0.5 * (d(zr[k]) - d(zr[j]));
            let (wr, wi) = (self.tw_cos[k], self.tw_sin[k]);
            let fr = or * wr - oi * wi;
            let fi = or * wi + oi * wr;
            out_re[k] = f(er + fr);
            out_im[k] = f(ei + fi);
            out_re[j] = f(er - fr);
            out_im[j] = f(-ei + fi);
        }
    }

    /// `inverse(re, im, out)`: `size / 2 + 1` bins back to `size` samples.
    pub(crate) fn inverse(&mut self, re: &[f32], im: &[f32], out: &mut [f32]) {
        let m = self.size >> 1;
        self.zr[0] = f(0.5 * (d(re[0]) + d(re[m])));
        self.zi[0] = f(0.5 * (d(re[0]) - d(re[m])));
        for k in 1..m {
            let j = m - k;
            let fer = 0.5 * (d(re[k]) + d(re[j]));
            let fei = 0.5 * (d(im[k]) - d(im[j]));
            let dr = 0.5 * (d(re[k]) - d(re[j]));
            let di = 0.5 * (d(im[k]) + d(im[j]));
            // Fo[k] = D * W^-k
            let (wr, wi) = (self.tw_cos[k], -self.tw_sin[k]);
            let fr = dr * wr - di * wi;
            let fi = dr * wi + di * wr;
            self.zr[k] = f(fer - fi);
            self.zi[k] = f(fei + fr);
        }
        self.half.inverse(&mut self.zr, &mut self.zi);
        for i in 0..m {
            out[2 * i] = self.zr[i];
            out[2 * i + 1] = self.zi[i];
        }
    }
}

/// `hann(n)`: periodic.
pub(crate) fn hann(n: usize) -> Vec<f32> {
    (0..n).map(|i| f(0.5 - 0.5 * cos((2.0 * PI * i as f64) / n as f64))).collect()
}
