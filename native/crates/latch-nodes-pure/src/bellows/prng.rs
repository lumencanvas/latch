//! `core/prng.ts`: `rng(label)`, a stream seeded by hashing its label with xmur3 and drawn with
//! mulberry32, in JavaScript's 32-bit integer arithmetic (`Math.imul`, `|0`, `>>>`).

use latch_value::jsstr;
use latch_value::number::to_int32;

/// The first number `xmur3(label)` gives: the hash of the label's UTF-16 code units.
fn xmur3(label: &str) -> u32 {
    let units = jsstr::units(label);
    let mut h: i32 = 1_779_033_703 ^ units.len() as i32;
    for &c in &units {
        h = (h ^ i32::from(c)).wrapping_mul(3_432_918_353_u32 as i32);
        h = (h << 13) | ((h as u32) >> 19) as i32;
    }
    h = (h ^ ((h as u32) >> 16) as i32).wrapping_mul(2_246_822_507_u32 as i32);
    h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(3_266_489_909_u32 as i32);
    h ^= ((h as u32) >> 16) as i32;
    h as u32
}

/// `rng(label)`: what the nodes draw from it.
#[derive(Clone, Debug)]
pub struct Rng {
    /// mulberry32's state.
    a: i32,
}

impl Rng {
    pub fn new(label: &str) -> Rng {
        Rng { a: xmur3(label) as i32 }
    }

    /// `rng()`: in [0, 1).
    pub fn draw(&mut self) -> f64 {
        self.a = self.a.wrapping_add(0x6d2b_79f5);
        let a = self.a;
        let mut t = (a ^ ((a as u32) >> 15) as i32).wrapping_mul(1 | a);
        t = t.wrapping_add((t ^ ((t as u32) >> 7) as i32).wrapping_mul(61 | t)) ^ t;
        f64::from((t ^ ((t as u32) >> 14) as i32) as u32) / 4_294_967_296.0
    }

    /// `rng.int(n)`: `(rng() * n) | 0`.
    pub fn int(&mut self, n: f64) -> f64 {
        f64::from(to_int32(self.draw() * n))
    }

    /// `rng.weighted(weights)`: an index drawn in proportion to the weights. A `NaN` weight makes
    /// the total `NaN`, and then no running remainder is `<= 0`: the last index. The nodes never
    /// pass none (JavaScript would answer -1).
    pub fn weighted(&mut self, weights: &[f64]) -> usize {
        debug_assert!(!weights.is_empty());
        let total: f64 = weights.iter().fold(0.0, |t, w| t + w);
        let mut r = self.draw() * total;
        for (i, w) in weights.iter().enumerate() {
            r -= w;
            if r <= 0.0 {
                return i;
            }
        }
        weights.len().saturating_sub(1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_what_bellows_draws() {
        // `rng('a')`, `rng('grid-0:0')` and `rng('é🎵')` in Node with bellowsjs 0.5.2.
        let mut a = Rng::new("a");
        assert_eq!([a.draw(), a.draw()], [0.11000576918013394, 0.5356475834269077]);
        let mut g = Rng::new("grid-0:0");
        assert_eq!(g.int(10.0), 7.0);
        let mut u = Rng::new("é🎵");
        assert_eq!(u.weighted(&[1.0, 2.0, 3.0]), 1);
        assert_eq!(u.draw(), 0.7337386002764106);
        assert_eq!(u.weighted(&[f64::NAN, 1.0]), 1);
    }
}
