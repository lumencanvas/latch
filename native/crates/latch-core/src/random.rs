//! Where a node's `Math.random()` comes from.

/// Where an executor's `Math.random()` comes from: the engine's generator when running, a
/// vector's recorded draws when replaying.
pub trait RandomSource: Send {
    /// A number in [0, 1).
    fn next_f64(&mut self) -> f64;
}

/// The engine's generator: xoshiro256** seeded through SplitMix64, 53 bits per draw (V8's
/// `Math.random` takes its 53 bits the same way, from xorshift128+).
#[derive(Debug, Clone)]
pub struct Rng([u64; 4]);

impl Rng {
    pub fn new(seed: u64) -> Rng {
        let mut x = seed;
        let mut next = || {
            x = x.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let mut z = x;
            z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
            z ^ (z >> 31)
        };
        Rng([next(), next(), next(), next()])
    }
}

impl RandomSource for Rng {
    fn next_f64(&mut self) -> f64 {
        let s = &mut self.0;
        let out = s[1].wrapping_mul(5).rotate_left(7).wrapping_mul(9);
        let t = s[1] << 17;
        s[2] ^= s[0];
        s[3] ^= s[1];
        s[1] ^= s[2];
        s[0] ^= s[3];
        s[2] ^= t;
        s[3] = s[3].rotate_left(45);
        (out >> 11) as f64 * (1.0 / (1u64 << 53) as f64)
    }
}
