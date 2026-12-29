//! A shadow's blur: a Gaussian on the shape's coverage (the HTML standard's drawing model, step
//! "blur B").

/// Chrome's largest standard deviation (measured: a `shadowBlur` of 1e20 draws as 128 does).
const MAX_SIGMA: f64 = 128.0;

/// The Gaussian's standard deviation for a `shadowBlur`: half of it, as the standard says, up to
/// Chrome's largest.
pub fn sigma(shadow_blur: f64) -> f64 {
    (shadow_blur / 2.0).min(MAX_SIGMA)
}

/// How far a blur of `sigma` reaches, in whole pixels (three standard deviations: past it the
/// weights are below 1/255 of the peak).
pub fn reach(sigma: f64) -> i32 {
    (3.0 * sigma).ceil() as i32
}

/// Pixels `x..x + w` across and `y..y + h` down.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Area {
    pub fn intersect(self, o: Area) -> Option<Area> {
        let (x, y) = (self.x.max(o.x), self.y.max(o.y));
        let (r, b) = ((self.x + self.w).min(o.x + o.w), (self.y + self.h).min(o.y + o.h));
        (r > x && b > y).then_some(Area { x, y, w: r - x, h: b - y })
    }

    pub fn grow(self, by: i32) -> Area {
        Area { x: self.x - by, y: self.y - by, w: self.w + 2 * by, h: self.h + 2 * by }
    }

    pub fn len(self) -> usize {
        (self.w * self.h) as usize
    }
}

/// The blur over `to` of coverage `a` (over `from`, rows first; 0 everywhere else), rows then
/// columns. Only what `from` holds is summed, so a blur that reaches far costs what the shape
/// covers, not what it reaches.
pub fn gaussian(a: &[f32], from: Area, to: Area, sigma: f64) -> Vec<f32> {
    let r = reach(sigma);
    // Each weight is the Gaussian's share of a pixel's width, not its value at the pixel's centre:
    // Chrome's, measured (a blur of 1 puts 40 next to an edge, where sampled weights put 27).
    let cdf = |x: f64| 0.5 * (1.0 + libm::erf(x / (sigma * std::f64::consts::SQRT_2)));
    let raw: Vec<f64> = (-r..=r).map(|d| cdf(f64::from(d) + 0.5) - cdf(f64::from(d) - 0.5)).collect();
    let total: f64 = raw.iter().sum();
    let k: Vec<f32> = raw.iter().map(|x| (x / total) as f32).collect();
    // The sum, at `at`, of `line` (which starts at `start`) weighted by the kernel.
    let tap = |line: &dyn Fn(i32) -> f32, start: i32, len: i32, at: i32| -> f32 {
        let (lo, hi) = ((at - r).max(start), (at + r).min(start + len - 1));
        (lo..=hi).map(|i| line(i) * k[(i - at + r) as usize]).sum()
    };
    // Rows: each of `from`'s rows, across `to`'s columns.
    let mut rows = vec![0f32; (from.h * to.w) as usize];
    for y in 0..from.h {
        let src = &a[(y * from.w) as usize..((y + 1) * from.w) as usize];
        let line = |i: i32| src[(i - from.x) as usize];
        for x in 0..to.w {
            rows[(y * to.w + x) as usize] = tap(&line, from.x, from.w, to.x + x);
        }
    }
    // Columns: down `to`'s rows.
    let mut out = vec![0f32; to.len()];
    for x in 0..to.w {
        let line = |i: i32| rows[((i - from.y) * to.w + x) as usize];
        for y in 0..to.h {
            out[(y * to.w + x) as usize] = tap(&line, from.y, from.h, to.y + y);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_blur_keeps_the_total_and_spreads_it() {
        let dot = Area { x: 15, y: 15, w: 1, h: 1 };
        let to = Area { x: 0, y: 0, w: 31, h: 31 };
        let a = gaussian(&[1.0], dot, to, 2.0);
        let total: f32 = a.iter().sum();
        assert!((total - 1.0).abs() < 1e-4, "{total}");
        let at = |x: i32, y: i32| a[(y * 31 + x) as usize];
        assert!(at(15, 15) < 0.05 && at(16, 15) > 0.0 && at(16, 15) < at(15, 15));
        assert_eq!(at(16, 15), at(15, 16), "the same both ways");
    }

    #[test]
    fn a_blur_is_capped_as_chrome_caps_it() {
        assert_eq!((sigma(14.0), sigma(300.0), sigma(1e20)), (7.0, 128.0, 128.0));
    }
}
