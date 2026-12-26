//! bellowsjs 1.0.0's offline phase vocoder (`src/fx/spectral.ts`: `timeStretch`,
//! `pitchShiftOffline`), which Audio Player's Pitch works out a clip's copy with
//! (registry/audio/audio-player/node.ts `pitched`): a time stretch with identity phase locking
//! (Laroche-Dolson), then a Catmull-Rom resample back to the clip's length. Its buffers are
//! `Float32Array`s and its accumulators `Float64Array`s, the arithmetic between in doubles.

use super::fft::{RealFft, hann};
use latch_value::math::{atan2, cos, sin};
use latch_value::number::{js_max, js_pow, js_round};

const TWO_PI: f64 = 2.0 * std::f64::consts::PI;

fn f(x: f64) -> f32 {
    x as f32
}

fn d(x: f32) -> f64 {
    f64::from(x)
}

/// bellows' `clamp` (types.ts): `v >= lo ? (v <= hi ? v : hi) : lo`, NaN to `lo`.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v >= lo { if v <= hi { v } else { hi } } else { lo }
}

/// `princarg`: wrapped to (−π, π].
fn princarg(x: f64) -> f64 {
    x - TWO_PI * js_round(x / TWO_PI)
}

/// `findPeaks`: local maxima over two bins either side (never the first or last two).
fn find_peaks(mag: &[f32], nb: usize, out: &mut [usize]) -> usize {
    let mut np = 0;
    for k in 2..nb.saturating_sub(2) {
        let m = d(mag[k]);
        if m > 1e-9 && m > d(mag[k - 1]) && m > d(mag[k - 2]) && m >= d(mag[k + 1]) && m >= d(mag[k + 2]) {
            out[np] = k;
            np += 1;
        }
    }
    np
}

/// `timeStretch(input, sampleRate, ratio)` at its defaults (a 2048-point window, a hop of 512):
/// `ratio` is the output's length over the input's, clamped to [0.25, 4]. Its overlap-add check
/// (`colaNorm`) passes for that window and hop, so it is left out.
pub fn time_stretch(input: &[f32], ratio: f64) -> Vec<f32> {
    let r = clamp(ratio, 0.25, 4.0);
    let n = 2048usize;
    let hs = n >> 2;
    let out_len = js_round(input.len() as f64 * r);
    if input.is_empty() || out_len == 0.0 {
        return Vec::new();
    }
    let out_len = out_len as usize;
    let win = hann(n);
    let mut fft = RealFft::new(n);
    let nb = (n >> 1) + 1;
    let ha = hs as f64 / r;
    let mut acc = vec![0.0f64; out_len + n + hs];
    let mut norm = vec![0.0f64; acc.len()];
    let mut seg = vec![0.0f32; n];
    let mut re = vec![0.0f32; nb];
    let mut im = vec![0.0f32; nb];
    let mut out_re = vec![0.0f32; nb];
    let mut out_im = vec![0.0f32; nb];
    let mut mag = vec![0.0f32; nb];
    let mut pha = vec![0.0f32; nb];
    let mut prev_pha = vec![0.0f32; nb];
    let mut syn_pha = vec![0.0f32; nb];
    let mut new_syn_pha = vec![0.0f32; nb];
    let mut peaks = vec![0usize; nb];

    let mut prev_ana_pos = 0.0f64;
    let mut i = 0usize;
    loop {
        let ana_pos = js_round(i as f64 * ha);
        let syn_pos = i * hs;
        if i > 0 && (ana_pos >= input.len() as f64 || syn_pos >= out_len) {
            break;
        }
        for (j, s) in seg.iter_mut().enumerate() {
            let at = ana_pos + j as f64;
            let x = if at < input.len() as f64 { d(input[at as usize]) } else { 0.0 };
            *s = f(x * d(win[j]));
        }
        fft.forward(&seg, &mut re, &mut im);
        for k in 0..nb {
            mag[k] = f((d(re[k]) * d(re[k]) + d(im[k]) * d(im[k])).sqrt());
            pha[k] = f(atan2(d(im[k]), d(re[k])));
        }

        if i == 0 {
            out_re.copy_from_slice(&re);
            out_im.copy_from_slice(&im);
            syn_pha.copy_from_slice(&pha);
        } else {
            let dt = js_max(1.0, ana_pos - prev_ana_pos);
            let np = find_peaks(&mag, nb, &mut peaks);
            if np == 0 {
                out_re.copy_from_slice(&re);
                out_im.copy_from_slice(&im);
                new_syn_pha.copy_from_slice(&pha);
            } else {
                for pi in 0..np {
                    let p = peaks[pi];
                    let lo = if pi == 0 { 0 } else { (peaks[pi - 1] + p + 1) >> 1 };
                    let hi = if pi == np - 1 { nb - 1 } else { (p + peaks[pi + 1]) >> 1 };
                    let omega = (TWO_PI * p as f64) / n as f64;
                    let delta = princarg(d(pha[p]) - d(prev_pha[p]) - omega * dt);
                    let true_omega = omega + delta / dt;
                    // Propagate the peak's synthesis phase by its instantaneous frequency over
                    // the synthesis hop, rotate the region with it.
                    let rot = princarg(d(syn_pha[p]) + true_omega * hs as f64 - d(pha[p]));
                    let (cr, ci) = (cos(rot), sin(rot));
                    for k in lo..=hi {
                        out_re[k] = f(d(re[k]) * cr - d(im[k]) * ci);
                        out_im[k] = f(d(re[k]) * ci + d(im[k]) * cr);
                        new_syn_pha[k] = f(d(pha[k]) + rot);
                    }
                }
            }
            syn_pha.copy_from_slice(&new_syn_pha);
        }
        prev_pha.copy_from_slice(&pha);
        prev_ana_pos = ana_pos;

        out_im[0] = 0.0;
        out_im[nb - 1] = 0.0;
        fft.inverse(&out_re, &out_im, &mut seg);
        for j in 0..n {
            let p = syn_pos + j;
            acc[p] += d(seg[j]) * d(win[j]);
            norm[p] += d(win[j]) * d(win[j]);
        }
        i += 1;
    }

    (0..out_len).map(|p| if norm[p] > 1e-3 { f(acc[p] / norm[p]) } else { 0.0 }).collect()
}

/// `cubicAt`: a Catmull-Rom read, clamped at the edges.
fn cubic_at(buf: &[f32], pos: f64) -> f64 {
    let last = buf.len() as f64 - 1.0;
    let i = pos.floor();
    let t = pos - i;
    let at = |k: f64| {
        d(buf[(if k < 0.0 {
            0.0
        } else if k > last {
            last
        } else {
            k
        }) as usize])
    };
    let (xm1, x0, x1, x2) = (at(i - 1.0), at(i), at(i + 1.0), at(i + 2.0));
    0.5 * (2.0 * x0
        + (x1 - xm1) * t
        + (2.0 * xm1 - 5.0 * x0 + 4.0 * x1 - x2) * t * t
        + (3.0 * x0 - xm1 - 3.0 * x1 + x2) * t * t * t)
}

/// `pitchShiftOffline(input, sampleRate, semitones)`: stretched by 2^(semitones / 12) (clamped
/// to ±24), then resampled back to within a sample of the input's length.
pub fn pitch_shift_offline(input: &[f32], semitones: f64) -> Vec<f32> {
    let ratio = js_pow(2.0, clamp(semitones, -24.0, 24.0) / 12.0);
    if input.is_empty() {
        return Vec::new();
    }
    let stretched = time_stretch(input, ratio);
    let out_len = js_round(stretched.len() as f64 / ratio) as usize;
    (0..out_len).map(|i| f(cubic_at(&stretched, i as f64 * ratio))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// V8's `Math.pow(2, k / 12)` for every whole semitone the node passes (Node 22's bits, on a
    /// Mac). V8 takes `pow` from the platform: at -6, -3, 9, 10 and 11 these (and libm's) aren't
    /// the correctly rounded ratio, which glibc gives, so a Linux recording of those steps
    /// differs; Audio Player's stories keep to steps where every platform agrees.
    #[test]
    fn semitone_ratios_are_v8s() {
        let v8 = include_str!("spectral_pow_v8.txt");
        for line in v8.lines() {
            let (k, hex) = line.split_once(' ').unwrap();
            let k: f64 = k.parse().unwrap();
            let bytes: Vec<u8> = (0..8).map(|i| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap()).collect();
            let want = f64::from_le_bytes(bytes.try_into().unwrap());
            assert_eq!(js_pow(2.0, k / 12.0).to_bits(), want.to_bits(), "2^({k}/12)");
        }
    }

    #[test]
    fn keeps_the_length_and_leaves_silence_silent() {
        let out = pitch_shift_offline(&[0.0; 5000], 3.0);
        assert!((out.len() as i64 - 5000).abs() <= 1);
        assert!(out.iter().all(|&x| x == 0.0));
        assert!(pitch_shift_offline(&[], 3.0).is_empty());
    }
}
