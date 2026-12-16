//! A shadow's blur: a Gaussian on the shape's coverage (the HTML standard's drawing model, step
//! "blur B").

use latch_value::math::exp;

/// The Gaussian's standard deviation for a `shadowBlur`: half of it, as the standard says.
pub fn sigma(shadow_blur: f64) -> f64 {
    shadow_blur / 2.0
}

/// How far a blur of `sigma` reaches, in whole pixels (three standard deviations: past it the
/// weights are below 1/255 of the peak).
pub fn reach(sigma: f64) -> usize {
    (3.0 * sigma).ceil() as usize
}

/// Blurs `a` (`w` × `h` coverage, rows first) in place, rows then columns, everything outside
/// counting as 0.
pub fn gaussian(a: &mut [f32], w: usize, h: usize, sigma: f64) {
    let r = reach(sigma);
    if r == 0 || w == 0 || h == 0 {
        return;
    }
    let raw: Vec<f64> = (0..=2 * r)
        .map(|i| {
            let d = i as f64 - r as f64;
            exp(-(d * d) / (2.0 * sigma * sigma))
        })
        .collect();
    let total: f64 = raw.iter().sum();
    let k: Vec<f32> = raw.iter().map(|x| (x / total) as f32).collect();
    let mut line = Vec::new();
    // One pass along `n` items `stride` apart, starting at `at`.
    let mut pass = |a: &mut [f32], at: usize, n: usize, stride: usize| {
        line.clear();
        line.extend((0..n).map(|i| a[at + i * stride]));
        for i in 0..n {
            let lo = i.saturating_sub(r);
            let hi = (i + r).min(n - 1);
            let mut s = 0.0;
            for j in lo..=hi {
                s += line[j] * k[j + r - i];
            }
            a[at + i * stride] = s;
        }
    };
    for y in 0..h {
        pass(a, y * w, w, 1);
    }
    for x in 0..w {
        pass(a, x, h, w);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_blur_keeps_the_total_and_spreads_it() {
        let (w, h) = (31, 31);
        let mut a = vec![0f32; w * h];
        a[15 * w + 15] = 1.0;
        gaussian(&mut a, w, h, 2.0);
        let total: f32 = a.iter().sum();
        assert!((total - 1.0).abs() < 1e-4, "{total}");
        assert!(a[15 * w + 15] < 0.05 && a[15 * w + 16] > 0.0 && a[15 * w + 16] < a[15 * w + 15]);
    }
}
