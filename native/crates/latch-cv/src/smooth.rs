//! imgproc/src/smooth.dispatch.cpp and smooth.simd.hpp: `GaussianBlur` on 8-bit images, the
//! bit-exact fixed-point path (`GaussianBlurFixedPoint`). Its kernel is computed in softfloat
//! (`getGaussianKernelBitExact`): IEEE arithmetic, which `f64` is, except `exp`, which is
//! OpenCV's own (core/src/softfloat.cpp `f64_exp`), ported below. The filter is integer
//! throughout (u8 × u16 weights summed, then u16 × u16 into u32, rounded once), so OpenCV's
//! kernel-size specialisations all give what one separable sum gives.

use crate::Mat;
use crate::border::{Border, interpolate};

const EXPTAB_SCALE: i32 = 6;
const EXPTAB_MASK: i32 = (1 << EXPTAB_SCALE) - 1;
const EXPPOLY_32F_A0: f64 = f64::from_bits(0x3f83ce0f3e46f431);
const EXP_TAB: [u64; 64] = [
    0x3ff0000000000000,
    0x3ff02c9a3e778061,
    0x3ff059b0d3158574,
    0x3ff0874518759bc8,
    0x3ff0b5586cf9890f,
    0x3ff0e3ec32d3d1a2,
    0x3ff11301d0125b51,
    0x3ff1429aaea92de0,
    0x3ff172b83c7d517b,
    0x3ff1a35beb6fcb75,
    0x3ff1d4873168b9aa,
    0x3ff2063b88628cd6,
    0x3ff2387a6e756238,
    0x3ff26b4565e27cdd,
    0x3ff29e9df51fdee1,
    0x3ff2d285a6e4030b,
    0x3ff306fe0a31b715,
    0x3ff33c08b26416ff,
    0x3ff371a7373aa9cb,
    0x3ff3a7db34e59ff7,
    0x3ff3dea64c123422,
    0x3ff4160a21f72e2a,
    0x3ff44e086061892d,
    0x3ff486a2b5c13cd0,
    0x3ff4bfdad5362a27,
    0x3ff4f9b2769d2ca7,
    0x3ff5342b569d4f82,
    0x3ff56f4736b527da,
    0x3ff5ab07dd485429,
    0x3ff5e76f15ad2148,
    0x3ff6247eb03a5585,
    0x3ff6623882552225,
    0x3ff6a09e667f3bcd,
    0x3ff6dfb23c651a2f,
    0x3ff71f75e8ec5f74,
    0x3ff75feb564267c9,
    0x3ff7a11473eb0187,
    0x3ff7e2f336cf4e62,
    0x3ff82589994cce13,
    0x3ff868d99b4492ed,
    0x3ff8ace5422aa0db,
    0x3ff8f1ae99157736,
    0x3ff93737b0cdc5e5,
    0x3ff97d829fde4e50,
    0x3ff9c49182a3f090,
    0x3ffa0c667b5de565,
    0x3ffa5503b23e255d,
    0x3ffa9e6b5579fdbf,
    0x3ffae89f995ad3ad,
    0x3ffb33a2b84f15fb,
    0x3ffb7f76f2fb5e47,
    0x3ffbcc1e904bc1d2,
    0x3ffc199bdd85529c,
    0x3ffc67f12e57d14b,
    0x3ffcb720dcef9069,
    0x3ffd072d4a07897c,
    0x3ffd5818dcfba487,
    0x3ffda9e603db3285,
    0x3ffdfc97337b9b5f,
    0x3ffe502ee78b3ff6,
    0x3ffea4afa2a490da,
    0x3ffefa1bee615a27,
    0x3fff50765b6e4540,
    0x3fffa7c1819e90d8,
];

/// softfloat's `exp(softdouble)` (`f64_exp`).
pub fn soft_exp(x: f64) -> f64 {
    if x.is_nan() {
        return f64::NAN;
    }
    if x.is_infinite() {
        return if x > 0.0 { x } else { 0.0 };
    }
    let a5 = 1.0 / EXPPOLY_32F_A0;
    let a4 = f64::from_bits(0x3fe62e42fefa39f1) / EXPPOLY_32F_A0;
    let a3 = f64::from_bits(0x3fcebfbdff82a45a) / EXPPOLY_32F_A0;
    let a2 = f64::from_bits(0x3fac6b08d81fec75) / EXPPOLY_32F_A0;
    let a1 = f64::from_bits(0x3f83b2a72b4f3cd3) / EXPPOLY_32F_A0;
    let a0 = f64::from_bits(0x3f55e7aa1566c2a4) / EXPPOLY_32F_A0;
    let prescale = f64::from_bits(0x3ff71547652b82fe) * (1 << EXPTAB_SCALE) as f64;
    let postscale = 1.0 / (1 << EXPTAB_SCALE) as f64;
    let max_val = (3000 * (1 << EXPTAB_SCALE)) as f64;
    let exp_bits = ((x.to_bits() >> 52) & 0x7ff) as i32;
    let mut x0 =
        if exp_bits > 1023 + 10 { if x.is_sign_negative() { -max_val } else { max_val } } else { x * prescale };
    let val0 = x0.round_ties_even() as i32;
    let t = ((val0 >> EXPTAB_SCALE) + 1023).clamp(0, 2047);
    let buf = f64::from_bits((t as u64) << 52);
    x0 = (x0 - x0.round_ties_even()) * postscale;
    buf * EXPPOLY_32F_A0
        * f64::from_bits(EXP_TAB[(val0 & EXPTAB_MASK) as usize])
        * (((((a0 * x0 + a1) * x0 + a2) * x0 + a3) * x0 + a4) * x0 + a5)
}

/// `getGaussianKernelBitExact(result, n, sigma)`.
pub fn kernel_bit_exact(n: usize, sigma: f64) -> Vec<f64> {
    if sigma <= 0.0 {
        let fixed: Option<&[f64]> = match n {
            1 => Some(&[1.0]),
            3 => Some(&[0.25, 0.5, 0.25]),
            5 => Some(&[0.0625, 0.25, 0.375, 0.25, 0.0625]),
            7 => Some(&[0.03125, 0.109375, 0.21875, 0.28125, 0.21875, 0.109375, 0.03125]),
            9 => Some(&[
                4.0 / 256.0,
                13.0 / 256.0,
                30.0 / 256.0,
                51.0 / 256.0,
                60.0 / 256.0,
                51.0 / 256.0,
                30.0 / 256.0,
                13.0 / 256.0,
                4.0 / 256.0,
            ]),
            _ => None,
        };
        if let Some(k) = fixed {
            return k.to_vec();
        }
    }
    let sd_0_15 = f64::from_bits(0x3fc3333333333333);
    let sd_0_35 = f64::from_bits(0x3fd6666666666666);
    let sd_minus_0_125 = f64::from_bits(0xbfc0000000000000);
    let sigma_x = if sigma > 0.0 { sigma } else { (n as f64).mul_add(sd_0_15, sd_0_35) };
    let scale2x = sd_minus_0_125 / (sigma_x * sigma_x);
    let n2 = (n - 1) / 2;
    let mut values = vec![0.0; n2 + 1];
    let mut sum = 0.0;
    let mut x = 1 - n as i64;
    for v in values.iter_mut().take(n2) {
        let t = soft_exp((x * x) as f64 * scale2x);
        *v = t;
        sum += t;
        x += 2;
    }
    sum *= 2.0;
    sum += 1.0;
    if n & 1 == 0 {
        sum += 1.0;
    }
    let mul1 = 1.0 / sum;
    let mut result = vec![0.0; n];
    for i in 0..n2 {
        let t = values[i] * mul1;
        result[i] = t;
        result[n - 1 - i] = t;
    }
    result[n2] = mul1;
    if n & 1 == 0 {
        result[n2 + 1] = result[n2];
    }
    result
}

/// `getGaussianKernelFixedPoint_ED(result, kernel, 8)`: the kernel in 8 fraction bits, each
/// weight's rounding error carried into the next, the centre what the sum leaves.
pub fn kernel_fixed_point(kernel: &[f64]) -> Vec<u16> {
    let n = kernel.len();
    assert!(n & 1 == 1);
    let mult: i64 = 1 << 8;
    let mut result = vec![0i64; n];
    let n2 = n / 2;
    let mut err = 0.0f64;
    let mut sum = 0i64;
    for i in 0..n2 {
        let adj = kernel[i] * mult as f64 + err;
        let v0 = adj.round_ties_even() as i64;
        err = adj - v0 as f64;
        result[i] = v0;
        result[n - 1 - i] = v0;
        sum += v0;
    }
    sum *= 2;
    result[n2] = mult - sum;
    result.into_iter().map(|v| v as u16).collect()
}

/// `GaussianBlur(src, dst, Size(k, k), 0, 0, border)` on an 8-bit image of any channel count.
pub fn gaussian_blur(src: &Mat, ksize: usize, border: Border) -> Mat {
    let (w, h, cn) = (src.width, src.height, src.cn);
    // A one-row (or one-column) image is filtered along the other only.
    let kw = if w == 1 { 1 } else { ksize };
    let kh = if h == 1 { 1 } else { ksize };
    if kw == 1 && kh == 1 {
        return src.clone();
    }
    let kx = kernel_fixed_point(&kernel_bit_exact(kw, 0.0));
    let ky = if kh == kw { kx.clone() } else { kernel_fixed_point(&kernel_bit_exact(kh, 0.0)) };
    let (ax, ay) = ((kw / 2) as isize, (kh / 2) as isize);
    // Rows first: each a sum of u8 × weight in 8 fraction bits.
    let mut rows = vec![0u32; w * h * cn];
    for y in 0..h {
        let row = src.row(y);
        for x in 0..w {
            for c in 0..cn {
                let mut s: u32 = 0;
                for (k, &m) in kx.iter().enumerate() {
                    let sx = interpolate(x as isize + k as isize - ax, w, border).expect("not a constant border");
                    s += m as u32 * row[sx * cn + c] as u32;
                }
                rows[(y * w + x) * cn + c] = s.min(u16::MAX as u32);
            }
        }
    }
    // Then columns: u16 × u16 into 16 fraction bits, rounded to u8.
    let mut out = Mat::new(w, h, cn);
    for y in 0..h {
        for x in 0..w {
            for c in 0..cn {
                let mut s: u64 = 0;
                for (k, &m) in ky.iter().enumerate() {
                    let sy = interpolate(y as isize + k as isize - ay, h, border).expect("not a constant border");
                    s += m as u64 * rows[(sy * w + x) * cn + c] as u64;
                }
                let s = s.min(u32::MAX as u64);
                out.data[(y * w + x) * cn + c] = ((s + (1 << 15)) >> 16).min(255) as u8;
            }
        }
    }
    out
}

/// `GaussianBlur(src, dst, (k, k), 0, 0, border)` on a one-channel float image, as opencv.js
/// (no SIMD) runs it: `sepFilter2D` with the kernel as floats (`(float)` of the bit-exact one),
/// each row through `SymmRowSmallFilter` (a kernel up to 5) or `RowFilter`, then each column through
/// `SymmColumnSmallFilter` (3) or `SymmColumnFilter`, every sum in float32 in their order.
pub fn gaussian_blur_f32(src: &[f32], w: usize, h: usize, ksize: usize, border: Border) -> Vec<f32> {
    gaussian_blur_f32_sigma(src, w, h, ksize, 0.0, border)
}

/// [`gaussian_blur_f32`] with a sigma (`GaussianBlur(src, dst, (k, k), sigma, sigma, border)`).
pub fn gaussian_blur_f32_sigma(src: &[f32], w: usize, h: usize, ksize: usize, sigma: f64, border: Border) -> Vec<f32> {
    let kw = if w == 1 { 1 } else { ksize };
    let kh = if h == 1 { 1 } else { ksize };
    if kw == 1 && kh == 1 {
        return src.to_vec();
    }
    let sigma = sigma.max(0.0);
    let kernel = |n: usize| kernel_bit_exact(n, sigma).iter().map(|&v| v as f32).collect::<Vec<f32>>();
    let kx = kernel(kw);
    let ky = if kh == kw { kx.clone() } else { kernel(kh) };
    let at = |p: isize, len: usize| interpolate(p, len, border).expect("not a constant border");
    // Rows.
    let mut rows = vec![0f32; w * h];
    let (r2, ky2) = ((kw / 2) as isize, kh / 2);
    for y in 0..h {
        let row = &src[y * w..(y + 1) * w];
        let s = |dx: isize, x: usize| row[at(x as isize + dx, w)];
        for x in 0..w {
            rows[y * w + x] = if kw <= 5 {
                // `S[0]*k0 + (S[-1] + S[1])*k1 + (S[-2] + S[2])*k2`, centred.
                let c = &kx[kw / 2..];
                let mut v = s(0, x) * c[0];
                for (k, &f) in c.iter().enumerate().skip(1) {
                    v += (s(-(k as isize), x) + s(k as isize, x)) * f;
                }
                v
            } else {
                // `kx[0]*S[0]`, then `+= kx[k]*S[k]`, left to right.
                let mut v = kx[0] * s(-r2, x);
                for (k, &f) in kx.iter().enumerate().skip(1) {
                    v += f * s(k as isize - r2, x);
                }
                v
            };
        }
    }
    // Columns, `delta` 0.
    let c = &ky[ky2..];
    let mut out = vec![0f32; w * h];
    for y in 0..h {
        let r = |dy: isize, x: usize| rows[at(y as isize + dy, h) * w + x];
        for x in 0..w {
            out[y * w + x] = if kh == 3 {
                (r(-1, x) + r(1, x)) * c[1] + r(0, x) * c[0] + 0.0
            } else {
                let mut v = c[0] * r(0, x) + 0.0;
                for (k, &f) in c.iter().enumerate().skip(1) {
                    v += f * (r(k as isize, x) + r(-(k as isize), x));
                }
                v
            };
        }
    }
    out
}

/// `medianBlur(src, dst, k)` on an 8-bit image: each channel's median over the `k`×`k` window,
/// the edges replicated. OpenCV's three methods (the sorting network for 3 and 5, the `Om` and
/// `O1` histograms above) all give this exact median.
pub fn median_blur(src: &Mat, k: usize) -> Mat {
    if k <= 1 {
        return src.clone();
    }
    let (w, h, cn) = (src.width, src.height, src.cn);
    let r = (k / 2) as isize;
    let mut out = Mat::new(w, h, cn);
    let mut hist = [0u32; 256];
    let half = (k * k / 2) as u32;
    for y in 0..h {
        for x in 0..w {
            for c in 0..cn {
                hist.fill(0);
                for dy in -r..=r {
                    let sy = (y as isize + dy).clamp(0, h as isize - 1) as usize;
                    for dx in -r..=r {
                        let sx = (x as isize + dx).clamp(0, w as isize - 1) as usize;
                        hist[src.at(sx, sy, c) as usize] += 1;
                    }
                }
                let mut seen = 0;
                let mut v = 0;
                while seen + hist[v] <= half {
                    seen += hist[v];
                    v += 1;
                }
                out.data[(y * w + x) * cn + c] = v as u8;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_kernels_are_the_tables_and_sum_to_one() {
        assert_eq!(kernel_fixed_point(&kernel_bit_exact(5, 0.0)), [16, 64, 96, 64, 16]);
        for n in [11, 15, 31, 51] {
            let k = kernel_fixed_point(&kernel_bit_exact(n, 0.0));
            assert_eq!(k.iter().map(|&v| v as u32).sum::<u32>(), 256, "{n}");
        }
    }

    #[test]
    fn soft_exp_is_close_to_exp() {
        // e^x by its series, far enough for these.
        let series = |x: f64| (0..60).rev().fold(1.0, |acc, k| 1.0 + acc * x / (k + 1) as f64);
        for x in [-10.0, -1.0, -0.3, 0.0, 0.5, 2.0] {
            let want: f64 = if x < 0.0 { 1.0 / series(-x) } else { series(x) };
            assert!((soft_exp(x) - want).abs() < 1e-12 * want.max(1.0), "{x}");
        }
    }
}
