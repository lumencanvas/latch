//! video/src/optflowgf.cpp `calcOpticalFlowFarneback` (pyramid scale 0.5, three iterations,
//! polynomial `n` 5 and sigma 1.2, the box-filtered update), and the float `resize` it builds its
//! pyramid with (imgproc/src/resize.cpp, INTER_LINEAR), as opencv.js runs them without SIMD.

use crate::border::Border;
use crate::smooth::gaussian_blur_f32_sigma;

/// `clip(x, a, b)` of resize.cpp.
fn clip(x: isize, a: isize, b: isize) -> usize {
    (if x >= a { if x < b { x } else { b - 1 } } else { a }) as usize
}

/// `resize(src, dst, (dw, dh), 0, 0, INTER_LINEAR)` on `cn` float channels.
pub fn resize_f32(src: &[f32], sw: usize, sh: usize, cn: usize, dw: usize, dh: usize) -> Vec<f32> {
    if (sw, sh) == (dw, dh) {
        return src.to_vec();
    }
    let inv_x = dw as f64 / sw as f64;
    let inv_y = dh as f64 / sh as f64;
    let (scale_x, scale_y) = (1.0 / inv_x, 1.0 / inv_y);
    let (ix, iy) = (scale_x.round_ties_even(), scale_y.round_ties_even());
    let area_fast = (scale_x - ix).abs() < f64::EPSILON && (scale_y - iy).abs() < f64::EPSILON;
    if area_fast && ix == 2.0 && iy == 2.0 {
        // `resizeAreaFast_<float, float>`: each 2 × 2 block's sum, ((a + b) + c) + d, × 0.25.
        let step = sw * cn;
        let mut out = vec![0f32; dw * dh * cn];
        for dy in 0..dh {
            let row = dy * 2 * step;
            for dx in 0..dw * cn {
                let sx = (dx / cn) * 2 * cn + dx % cn;
                let s = |o: usize| src[row + sx + o];
                let sum = 0.0 + (s(0) + s(cn) + s(step) + s(step + cn));
                out[dy * dw * cn + dx] = sum * 0.25;
            }
        }
        return out;
    }
    // The generic bilinear: offsets and weights per column and row, clamped at the edges.
    let mut xofs = vec![0usize; dw];
    let mut alpha = vec![[0f32; 2]; dw];
    let mut xmax = dw;
    for (dx, (ofs, a)) in xofs.iter_mut().zip(alpha.iter_mut()).enumerate() {
        let mut fx = ((dx as f64 + 0.5) * scale_x - 0.5) as f32;
        let mut sx = fx.floor() as isize;
        fx -= sx as f32;
        if sx < 0 {
            fx = 0.0;
            sx = 0;
        }
        if sx + 1 >= sw as isize {
            xmax = xmax.min(dx);
            if sx >= sw as isize - 1 {
                fx = 0.0;
                sx = sw as isize - 1;
            }
        }
        *ofs = sx as usize;
        *a = [1.0 - fx, fx];
    }
    let hresize = |row: &[f32]| -> Vec<f32> {
        let mut d = vec![0f32; dw * cn];
        for dx in 0..dw {
            for c in 0..cn {
                let sx = xofs[dx] * cn + c;
                d[dx * cn + c] =
                    if dx < xmax { row[sx] * alpha[dx][0] + row[sx + cn] * alpha[dx][1] } else { row[sx] * 1.0 };
            }
        }
        d
    };
    let mut out = vec![0f32; dw * dh * cn];
    for dy in 0..dh {
        let mut fy = ((dy as f64 + 0.5) * scale_y - 0.5) as f32;
        let sy = fy.floor() as isize;
        fy -= sy as f32;
        let (b0, b1) = (1.0 - fy, fy);
        let r0 = clip(sy, 0, sh as isize);
        let r1 = clip(sy + 1, 0, sh as isize);
        let s0 = hresize(&src[r0 * sw * cn..(r0 + 1) * sw * cn]);
        let s1 = hresize(&src[r1 * sw * cn..(r1 + 1) * sw * cn]);
        for x in 0..dw * cn {
            out[dy * dw * cn + x] = s0[x] * b0 + s1[x] * b1;
        }
    }
    out
}

/// `CholImpl(A, m, b = I, n = m)` then the inverse it leaves in `b` (`invert(…, DECOMP_CHOLESKY)`).
/// Indexed as OpenCV writes it, so the order of each sum stays visibly the same.
#[allow(clippy::needless_range_loop)]
fn cholesky_inverse(a: &mut [[f64; 6]; 6]) -> Option<[[f64; 6]; 6]> {
    let m = 6;
    let mut b = [[0f64; 6]; 6];
    for (i, r) in b.iter_mut().enumerate() {
        r[i] = 1.0;
    }
    for i in 0..m {
        for j in 0..i {
            let mut s = a[i][j];
            for k in 0..j {
                s -= a[i][k] * a[j][k];
            }
            a[i][j] = s * a[j][j];
        }
        let mut s = a[i][i];
        for k in 0..i {
            let t = a[i][k];
            s -= t * t;
        }
        if s < f64::EPSILON {
            return None;
        }
        a[i][i] = 1.0 / s.sqrt();
    }
    for i in 0..m {
        for j in 0..m {
            let mut s = b[i][j];
            for k in 0..i {
                s -= a[i][k] * b[k][j];
            }
            b[i][j] = s * a[i][i];
        }
    }
    for i in (0..m).rev() {
        for j in 0..m {
            let mut s = b[i][j];
            for k in (i + 1..m).rev() {
                s -= a[k][i] * b[k][j];
            }
            b[i][j] = s * a[i][i];
        }
    }
    Some(b)
}

/// `FarnebackPrepareGaussian(n, sigma, …)`: the weights and the inverse moments.
fn prepare_gaussian(n: usize, sigma: f64) -> (Vec<f32>, Vec<f32>, Vec<f32>, [f64; 4]) {
    let sigma = if sigma < f64::from(f32::EPSILON) { n as f64 * 0.3 } else { sigma };
    let ni = n as i64;
    let len = 2 * n + 1;
    let mut g = vec![0f32; len];
    let mut s = 0.0;
    for x in -ni..=ni {
        let v = libm::exp((-x * x) as f64 / (2.0 * sigma * sigma)) as f32;
        g[(x + ni) as usize] = v;
        s += f64::from(v);
    }
    let s = 1.0 / s;
    let mut xg = vec![0f32; len];
    let mut xxg = vec![0f32; len];
    for x in -ni..=ni {
        let i = (x + ni) as usize;
        g[i] = (f64::from(g[i]) * s) as f32;
        xg[i] = x as f32 * g[i];
        xxg[i] = (x * x) as f32 * g[i];
    }
    let mut gm = [[0f64; 6]; 6];
    for y in -ni..=ni {
        for x in -ni..=ni {
            let (gy, gx) = (g[(y + ni) as usize], g[(x + ni) as usize]);
            let (xf, yf) = (x as f32, y as f32);
            gm[0][0] += f64::from(gy * gx);
            gm[1][1] += f64::from(gy * gx * xf * xf);
            gm[3][3] += f64::from(gy * gx * xf * xf * xf * xf);
            gm[5][5] += f64::from(gy * gx * xf * xf * yf * yf);
        }
    }
    let g11 = gm[1][1];
    gm[2][2] = g11;
    gm[0][3] = g11;
    gm[0][4] = g11;
    gm[3][0] = g11;
    gm[4][0] = g11;
    gm[4][4] = gm[3][3];
    gm[3][4] = gm[5][5];
    gm[4][3] = gm[5][5];
    let inv = cholesky_inverse(&mut gm).unwrap_or([[0.0; 6]; 6]);
    (g, xg, xxg, [inv[1][1], inv[0][3], inv[3][3], inv[5][5]])
}

/// `FarnebackPolyExp(src, dst, n, sigma)`: five coefficients a pixel.
fn poly_exp(src: &[f32], width: usize, height: usize, n: usize, sigma: f64) -> Vec<f32> {
    let (g, xg, xxg, [ig11, ig03, ig33, ig55]) = prepare_gaussian(n, sigma);
    let c = n; // index of weight 0
    let mut dst = vec![0f32; width * height * 5];
    // `row`, `n` triples of margin each side.
    let pad = n * 3;
    let mut row = vec![0f32; (width + n * 2) * 3];
    for y in 0..height {
        let srow0 = &src[y * width..(y + 1) * width];
        let g0 = g[c];
        for x in 0..width {
            row[pad + x * 3] = srow0[x] * g0;
            row[pad + x * 3 + 1] = 0.0;
            row[pad + x * 3 + 2] = 0.0;
        }
        for k in 1..=n {
            let (g0, g1, g2) = (g[c + k], xg[c + k], xxg[c + k]);
            let r0 = y.saturating_sub(k);
            let r1 = (y + k).min(height - 1);
            let (s0, s1) = (&src[r0 * width..(r0 + 1) * width], &src[r1 * width..(r1 + 1) * width]);
            for x in 0..width {
                let p = s0[x] + s1[x];
                let i = pad + x * 3;
                let t0 = row[i] + g0 * p;
                let t1 = row[i + 1] + g1 * (s1[x] - s0[x]);
                let t2 = row[i + 2] + g2 * p;
                row[i] = t0;
                row[i + 1] = t1;
                row[i + 2] = t2;
            }
        }
        for x in 0..n * 3 {
            row[pad - 1 - x] = row[pad + 2 - x];
            row[pad + width * 3 + x] = row[pad + width * 3 + x - 3];
        }
        let r = |i: isize| row[(pad as isize + i) as usize];
        for x in 0..width {
            let xi = x as isize * 3;
            let g0 = g[c];
            let mut b1 = f64::from(r(xi) * g0);
            let mut b2 = 0.0;
            let mut b3 = f64::from(r(xi + 1) * g0);
            let mut b4 = 0.0;
            let mut b5 = f64::from(r(xi + 2) * g0);
            let mut b6 = 0.0;
            for k in 1..=n {
                let (p, m) = (xi + k as isize * 3, xi - k as isize * 3);
                let tg = f64::from(r(p) + r(m));
                let g0 = g[c + k];
                b1 += tg * f64::from(g0);
                b4 += tg * f64::from(xxg[c + k]);
                b2 += f64::from((r(p) - r(m)) * xg[c + k]);
                b3 += f64::from((r(p + 1) + r(m + 1)) * g0);
                b6 += f64::from((r(p + 1) - r(m + 1)) * xg[c + k]);
                b5 += f64::from((r(p + 2) + r(m + 2)) * g0);
            }
            let d = &mut dst[(y * width + x) * 5..(y * width + x) * 5 + 5];
            d[1] = (b2 * ig11) as f32;
            d[0] = (b3 * ig11) as f32;
            d[3] = (b1 * ig03 + b4 * ig33) as f32;
            d[2] = (b1 * ig03 + b5 * ig33) as f32;
            d[4] = (b6 * ig55) as f32;
        }
    }
    dst
}

/// `FarnebackUpdateMatrices(R0, R1, flow, M, y0, y1)`.
#[allow(clippy::too_many_arguments)]
fn update_matrices(
    r0: &[f32],
    r1: &[f32],
    flow: &[f32],
    m: &mut [f32],
    width: usize,
    height: usize,
    y0: usize,
    y1: usize,
) {
    const BORDER: usize = 5;
    const EDGE: [f32; BORDER] = [0.14, 0.14, 0.4472, 0.4472, 0.4472];
    for y in y0..y1 {
        for x in 0..width {
            let (dx, dy) = (flow[(y * width + x) * 2], flow[(y * width + x) * 2 + 1]);
            let mut fx = x as f32 + dx;
            let mut fy = y as f32 + dy;
            let x1 = fx.floor() as i64;
            let y1i = fy.floor() as i64;
            fx -= x1 as f32;
            fy -= y1i as f32;
            let q = &r0[(y * width + x) * 5..(y * width + x) * 5 + 5];
            let (mut r2, mut r3, r4, r5, r6);
            if (x1 as u64) < (width - 1) as u64 && (y1i as u64) < (height - 1) as u64 {
                let a00 = (1.0 - fx) * (1.0 - fy);
                let a01 = fx * (1.0 - fy);
                let a10 = (1.0 - fx) * fy;
                let a11 = fx * fy;
                let base = (y1i as usize * width + x1 as usize) * 5;
                let step = width * 5;
                let at = |o: usize| {
                    a00 * r1[base + o]
                        + a01 * r1[base + 5 + o]
                        + a10 * r1[base + step + o]
                        + a11 * r1[base + step + 5 + o]
                };
                r2 = at(0);
                r3 = at(1);
                r4 = (q[2] + at(2)) * 0.5;
                r5 = (q[3] + at(3)) * 0.5;
                r6 = (q[4] + at(4)) * 0.25;
            } else {
                r2 = 0.0;
                r3 = 0.0;
                r4 = q[2];
                r5 = q[3];
                r6 = q[4] * 0.5;
            }
            r2 = (q[0] - r2) * 0.5;
            r3 = (q[1] - r3) * 0.5;
            r2 += r4 * dy + r6 * dx;
            r3 += r6 * dy + r5 * dx;
            let (mut r4, mut r5, mut r6) = (r4, r5, r6);
            if (x as u64).wrapping_sub(BORDER as u64) >= (width as u64).wrapping_sub(BORDER as u64 * 2)
                || (y as u64).wrapping_sub(BORDER as u64) >= (height as u64).wrapping_sub(BORDER as u64 * 2)
            {
                let scale = (if x < BORDER { EDGE[x] } else { 1.0 })
                    * (if x + BORDER >= width { EDGE[width - x - 1] } else { 1.0 })
                    * (if y < BORDER { EDGE[y] } else { 1.0 })
                    * (if y + BORDER >= height { EDGE[height - y - 1] } else { 1.0 });
                r2 *= scale;
                r3 *= scale;
                r4 *= scale;
                r5 *= scale;
                r6 *= scale;
            }
            let o = &mut m[(y * width + x) * 5..(y * width + x) * 5 + 5];
            o[0] = r4 * r4 + r6 * r6;
            o[1] = (r4 + r5) * r6;
            o[2] = r5 * r5 + r6 * r6;
            o[3] = r4 * r2 + r6 * r3;
            o[4] = r6 * r2 + r5 * r3;
        }
    }
}

/// `FarnebackUpdateFlow_Blur(R0, R1, flow, M, block, update)`.
#[allow(clippy::too_many_arguments)]
fn update_flow_blur(
    r0: &[f32],
    r1: &[f32],
    flow: &mut [f32],
    m: &mut [f32],
    width: usize,
    height: usize,
    block: usize,
    update: bool,
) {
    let half = block / 2;
    let mut y0 = 0usize;
    let min_update_stripe = ((1usize << 10) / width).max(block);
    let scale = 1.0 / (block * block) as f64;
    // `vsum`, `half + 1` pixels (of 5) of margin each side.
    let pad = (half + 1) * 5;
    let mut vsum = vec![0f64; (width + half * 2 + 2) * 5];
    let w5 = width * 5;
    for x in 0..w5 {
        // `srow0[x]*(m+2)`: a float times an int, in float.
        vsum[pad + x] = f64::from(m[x] * (half + 2) as f32);
    }
    for y in 1..half {
        let r = y.min(height - 1) * w5;
        for x in 0..w5 {
            vsum[pad + x] += f64::from(m[r + x]);
        }
    }
    for y in 0..height {
        let s0 = (y as isize - half as isize - 1).max(0) as usize * w5;
        let s1 = (y + half).min(height - 1) * w5;
        for x in 0..w5 {
            vsum[pad + x] += f64::from(m[s1 + x] - m[s0 + x]);
        }
        for x in 0..(half + 1) * 5 {
            vsum[pad - 1 - x] = vsum[pad + 4 - x];
            vsum[pad + w5 + x] = vsum[pad + w5 + x - 5];
        }
        let v = |i: isize| vsum[(pad as isize + i) as usize];
        let k = (half + 2) as f64;
        let (mut g11, mut g12, mut g22, mut h1, mut h2) = (v(0) * k, v(1) * k, v(2) * k, v(3) * k, v(4) * k);
        for x in 1..half as isize {
            g11 += v(x * 5);
            g12 += v(x * 5 + 1);
            g22 += v(x * 5 + 2);
            h1 += v(x * 5 + 3);
            h2 += v(x * 5 + 4);
        }
        for x in 0..width as isize {
            let (a, b) = ((x + half as isize) * 5, (x - half as isize) * 5);
            g11 += v(a) - v(b - 5);
            g12 += v(a + 1) - v(b - 4);
            g22 += v(a + 2) - v(b - 3);
            h1 += v(a + 3) - v(b - 2);
            h2 += v(a + 4) - v(b - 1);
            let (g11_, g12_, g22_, h1_, h2_) = (g11 * scale, g12 * scale, g22 * scale, h1 * scale, h2 * scale);
            let idet = 1.0 / (g11_ * g22_ - g12_ * g12_ + 1e-3);
            let i = (y * width + x as usize) * 2;
            flow[i] = ((g11_ * h2_ - g12_ * h1_) * idet) as f32;
            flow[i + 1] = ((g22_ * h1_ - g12_ * h2_) * idet) as f32;
        }
        let y1 = if y == height - 1 { height as isize } else { y as isize - block as isize };
        if update && (y1 == height as isize || y1 >= (y0 + min_update_stripe) as isize) {
            update_matrices(r0, r1, flow, m, width, height, y0, y1 as usize);
            y0 = y1 as usize;
        }
    }
}

/// `calcOpticalFlowFarneback(prev, next, flow, 0.5, levels, winsize, 3, 5, 1.2, 0)`: the flow, two
/// floats a pixel.
pub fn farneback(prev: &[u8], next: &[u8], cols: usize, rows: usize, levels: i32, winsize: usize) -> Vec<f32> {
    const PYR: f64 = 0.5;
    const MIN_SIZE: f64 = 32.0;
    let mut k = 0;
    let mut scale = 1.0;
    while k < levels {
        scale *= PYR;
        if cols as f64 * scale < MIN_SIZE || rows as f64 * scale < MIN_SIZE {
            break;
        }
        k += 1;
    }
    let levels = k;
    let imgs: [Vec<f32>; 2] =
        [prev.iter().map(|&v| f32::from(v)).collect(), next.iter().map(|&v| f32::from(v)).collect()];
    let mut prev_flow: Option<(Vec<f32>, usize, usize)> = None;
    let mut out = Vec::new();
    for k in (0..=levels).rev() {
        let mut scale = 1.0;
        for _ in 0..k {
            scale *= PYR;
        }
        let sigma = (1.0 / scale - 1.0) * 0.5;
        let smooth = ((sigma * 5.0).round_ties_even() as i64 | 1).max(3) as usize;
        let width = (cols as f64 * scale).round_ties_even() as usize;
        let height = (rows as f64 * scale).round_ties_even() as usize;
        let mut flow = match &prev_flow {
            None => vec![0f32; width * height * 2],
            Some((f, pw, ph)) => {
                let mut f = resize_f32(f, *pw, *ph, 2, width, height);
                // `flow *= 1./pyrScale_`: `convertTo` with a float alpha.
                let a = (1.0 / PYR) as f32;
                for v in f.iter_mut() {
                    *v = *v * a + 0.0;
                }
                f
            }
        };
        let r: Vec<Vec<f32>> = imgs
            .iter()
            .map(|img| {
                let blurred = gaussian_blur_f32_sigma(img, cols, rows, smooth, sigma, Border::Reflect101);
                let i = resize_f32(&blurred, cols, rows, 1, width, height);
                poly_exp(&i, width, height, 5, 1.2)
            })
            .collect();
        let mut m = vec![0f32; width * height * 5];
        update_matrices(&r[0], &r[1], &flow, &mut m, width, height, 0, height);
        for i in 0..3 {
            update_flow_blur(&r[0], &r[1], &mut flow, &mut m, width, height, winsize, i < 2);
        }
        if k == 0 {
            out = flow;
        } else {
            prev_flow = Some((flow, width, height));
        }
    }
    out
}

/// The worker's picture of a flow: `cartToPolar` (the angle by `atan2f`, as an Emscripten build
/// takes it), hue the angle, value the magnitude scaled to its range (`normalize(…, NORM_MINMAX)`),
/// full saturation, `HSV2RGB` (hue range 180), opaque. And the mean magnitude (`mean(mag)`).
pub fn flow_picture(flow: &[f32], w: usize, h: usize) -> (Vec<u8>, f64) {
    let n = w * h;
    let mut mag = vec![0f32; n];
    let mut ang = vec![0f32; n];
    let deg = (std::f64::consts::PI / 180.0) as f32;
    for i in 0..n {
        let (x, y) = (flow[i * 2], flow[i * 2 + 1]);
        mag[i] = (x * x + y * y).sqrt();
        let mut a = (f64::from(libm::atan2f(y, x) * 180.0) / std::f64::consts::PI) as f32;
        if a < 0.0 {
            a += 360.0;
        }
        if a >= 360.0 {
            a -= 360.0;
        }
        ang[i] = a * deg;
    }
    // `sum_<float, double>`: four at a time in float, into the double.
    let mut s = 0f64;
    let mut i = 0;
    while i + 4 <= n {
        s += f64::from(mag[i] + mag[i + 1] + mag[i + 2] + mag[i + 3]);
        i += 4;
    }
    while i < n {
        s += f64::from(mag[i]);
        i += 1;
    }
    let motion = s * if n > 0 { 1.0 / n as f64 } else { 0.0 };
    // `normalize(mag, mag, 0, 255, NORM_MINMAX)` at float.
    let (smin, smax) = mag
        .iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), &v| (lo.min(f64::from(v)), hi.max(f64::from(v))));
    let mut scale = 255.0 * if smax - smin > f64::EPSILON { 1.0 / (smax - smin) } else { 0.0 };
    scale = f64::from(scale as f32);
    let shift = f64::from(0.0f32 - (smin * scale) as f32);
    let (a, b) = (scale as f32, shift as f32);
    for v in mag.iter_mut() {
        *v = *v * a + b;
    }
    let to_u8 = |v: f32| v.round_ties_even().clamp(0.0, 255.0) as u8;
    let ha = (180.0 / (2.0 * std::f64::consts::PI)) as f32;
    let hscale = 6.0f32 / 180.0;
    let mut out = vec![0u8; n * 4];
    for i in 0..n {
        let hv = to_u8(ang[i] * ha + 0.0);
        let vv = to_u8(mag[i]);
        // `HSV2RGB_b` → `HSV2RGB_native`, saturation 255.
        let h = f32::from(hv);
        let s = 255.0 * (1.0f32 / 255.0);
        let v = f32::from(vv) * (1.0f32 / 255.0);
        let (bb, gg, rr) = if s == 0.0 {
            (v, v, v)
        } else {
            const SECTOR: [[usize; 3]; 6] = [[1, 3, 0], [1, 0, 2], [3, 0, 1], [0, 2, 1], [0, 1, 3], [2, 1, 0]];
            let mut h = h * hscale;
            let mut sector = h.floor() as i32;
            h -= sector as f32;
            sector %= 6;
            sector += if sector < 0 { 6 } else { 0 };
            let tab = [v, v * (1.0 - s), v * (1.0 - s * h), v * (1.0 - s * (1.0 - h))];
            let sd = SECTOR[sector as usize];
            (tab[sd[0]], tab[sd[1]], tab[sd[2]])
        };
        let o = &mut out[i * 4..i * 4 + 4];
        o[0] = to_u8(rr * 255.0);
        o[1] = to_u8(gg * 255.0);
        o[2] = to_u8(bb * 255.0);
        o[3] = 255;
    }
    (out, motion)
}
