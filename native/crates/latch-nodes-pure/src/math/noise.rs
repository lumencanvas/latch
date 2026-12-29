//! `noise`: packages/engine-ts/src/nodes/math/noise.ts (registry/math/noise/node.ts)

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, to_int32, to_number};

/// Ken Perlin's reference permutation.
const P: [u8; 256] = [
    151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37, 240,
    21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177, 33, 88,
    237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83,
    111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216,
    80, 73, 209, 76, 132, 187, 208, 89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186,
    3, 64, 52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206, 59, 227, 47, 16, 58, 17,
    182, 189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9, 129,
    22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246, 97, 228, 251, 34, 242, 193, 238,
    210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157, 184,
    84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141, 128, 195,
    78, 66, 215, 61, 156, 180,
];

/// `PERM[i]`: the permutation doubled to avoid index wrap-around.
fn perm(i: usize) -> usize {
    usize::from(P[i & 255])
}

const GRAD3: [[f64; 3]; 12] = [
    [1.0, 1.0, 0.0],
    [-1.0, 1.0, 0.0],
    [1.0, -1.0, 0.0],
    [-1.0, -1.0, 0.0],
    [1.0, 0.0, 1.0],
    [-1.0, 0.0, 1.0],
    [1.0, 0.0, -1.0],
    [-1.0, 0.0, -1.0],
    [0.0, 1.0, 1.0],
    [0.0, -1.0, 1.0],
    [0.0, 1.0, -1.0],
    [0.0, -1.0, -1.0],
];

fn dot3(g: &[f64; 3], x: f64, y: f64, z: f64) -> f64 {
    g[0] * x + g[1] * y + g[2] * z
}

/// 3D simplex noise, output approximately in [-1, 1] (Gustavson's reference).
fn simplex3(xin: f64, yin: f64, zin: f64) -> f64 {
    const F3: f64 = 1.0 / 3.0;
    const G3: f64 = 1.0 / 6.0;
    let s = (xin + yin + zin) * F3;
    let i = (xin + s).floor();
    let j = (yin + s).floor();
    let k = (zin + s).floor();
    let t = (i + j + k) * G3;
    let x0 = xin - (i - t);
    let y0 = yin - (j - t);
    let z0 = zin - (k - t);
    // The comparisons as written, so NaN takes the same branches.
    #[allow(clippy::collapsible_else_if)]
    let (i1, j1, k1, i2, j2, k2) = if x0 >= y0 {
        if y0 >= z0 {
            (1, 0, 0, 1, 1, 0)
        } else if x0 >= z0 {
            (1, 0, 0, 1, 0, 1)
        } else {
            (0, 0, 1, 1, 0, 1)
        }
    } else {
        if y0 < z0 {
            (0, 0, 1, 0, 1, 1)
        } else if x0 < z0 {
            (0, 1, 0, 0, 1, 1)
        } else {
            (0, 1, 0, 1, 1, 0)
        }
    };
    let f = |n: i32| f64::from(n);
    let (x1, y1, z1) = (x0 - f(i1) + G3, y0 - f(j1) + G3, z0 - f(k1) + G3);
    let (x2, y2, z2) = (x0 - f(i2) + 2.0 * G3, y0 - f(j2) + 2.0 * G3, z0 - f(k2) + 2.0 * G3);
    let (x3, y3, z3) = (x0 - 1.0 + 3.0 * G3, y0 - 1.0 + 3.0 * G3, z0 - 1.0 + 3.0 * G3);
    let ii = (to_int32(i) & 255) as usize;
    let jj = (to_int32(j) & 255) as usize;
    let kk = (to_int32(k) & 255) as usize;
    let u = |n: i32| n as usize;
    let gi0 = perm(ii + perm(jj + perm(kk))) % 12;
    let gi1 = perm(ii + u(i1) + perm(jj + u(j1) + perm(kk + u(k1)))) % 12;
    let gi2 = perm(ii + u(i2) + perm(jj + u(j2) + perm(kk + u(k2)))) % 12;
    let gi3 = perm(ii + 1 + perm(jj + 1 + perm(kk + 1))) % 12;
    let corner = |x: f64, y: f64, z: f64, g: usize| {
        let mut t = 0.6 - x * x - y * y - z * z;
        if t > 0.0 {
            t *= t;
            t * t * dot3(&GRAD3[g], x, y, z)
        } else {
            0.0
        }
    };
    let n0 = corner(x0, y0, z0, gi0);
    let n1 = corner(x1, y1, z1, gi1);
    let n2 = corner(x2, y2, z2, gi2);
    let n3 = corner(x3, y3, z3, gi3);
    32.0 * (n0 + n1 + n2 + n3)
}

/// Fractal Brownian motion: `octaves` of simplex at halving amplitude, doubling frequency.
pub fn fbm_noise(x: f64, y: f64, z: f64, octaves: f64) -> f64 {
    let oct = js_max(1.0, js_min(8.0, octaves.floor()));
    let (mut amp, mut freq, mut sum, mut norm) = (1.0, 1.0, 0.0, 0.0);
    let mut o = 0.0;
    while o < oct {
        sum += amp * simplex3(x * freq, y * freq, z * freq);
        norm += amp;
        amp *= 0.5;
        freq *= 2.0;
        o += 1.0;
    }
    if norm > 0.0 { sum / norm } else { 0.0 }
}

#[derive(Default)]
pub struct Noise;

impl Node for Noise {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // Raw values (`as number`), so `*` coerces them as JavaScript does.
        let raw = |v: &Value, d: f64| if v.is_nullish() { d } else { to_number(v) };
        let x = raw(ctx.input("x"), 0.0);
        let y = raw(ctx.input("y"), 0.0);
        let z = raw(ctx.input("z"), 0.0);
        let frequency = raw(ctx.control("frequency"), 1.0);
        let octaves = raw(ctx.control("octaves"), 1.0);
        let seed = raw(ctx.control("seed"), 0.0);
        // Offset by the seed: a different seed samples a decorrelated region of the same field.
        let off = seed * 137.13;
        let value = fbm_noise(x * frequency + off, y * frequency + off, z * frequency + off, octaves);
        let clamped = js_max(-1.0, js_min(1.0, value));
        Ok(outputs([("value", Value::Num(clamped)), ("normalized", Value::Num(clamped * 0.5 + 0.5))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Noise>("noise")];
