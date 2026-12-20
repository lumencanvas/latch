//! imgproc/src/featureselect.cpp `goodFeaturesToTrack` with the minimum-eigenvalue score
//! (corner.cpp `cornerMinEigenVal`, block 3, Sobel aperture 3), as opencv.js (no SIMD) runs it:
//! the Sobel derivatives in float32 through `sepFilter2D`'s row and column filters, the
//! covariances summed in double by `boxFilter` (unnormalized), each step in OpenCV's order.

use crate::Mat;
use crate::border::{Border, interpolate};

/// `cornerMinEigenVal(src, dst, 3, 3, BORDER_REFLECT_101)` on an 8-bit image.
pub fn corner_min_eigen_val(src: &Mat) -> Vec<f32> {
    assert_eq!(src.cn, 1);
    let (w, h) = (src.width, src.height);
    let at = |p: isize, len: usize| interpolate(p, len, Border::Reflect101).expect("not a constant border");
    // `scale = 1/((1 << (3 - 1)) * 3 * 255)`, folded into the smoothing kernel as a float
    // (`ky *= scale` for x, `kx *= scale` for y: `convertTo` with a float alpha).
    let a = (1.0 / (4.0 * 3.0 * 255.0)) as f32;
    let (k1, k2) = (1.0 * a + 0.0, 2.0 * a + 0.0);
    let px = |x: isize, y: usize| f32::from(src.data[y * w + at(x, w)]);
    // Rows, `RowFilter<uchar, float>`: `kx[0]*S[0]`, then `+= kx[k]*S[k]`.
    let mut row_dx = vec![0f32; w * h];
    let mut row_dy = vec![0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let xi = x as isize;
            let mut d = -1.0 * px(xi - 1, y);
            d += 0.0 * px(xi, y);
            d += 1.0 * px(xi + 1, y);
            row_dx[y * w + x] = d;
            let mut s = k1 * px(xi - 1, y);
            s += k2 * px(xi, y);
            s += k1 * px(xi + 1, y);
            row_dy[y * w + x] = s;
        }
    }
    // Columns, `SymmColumnSmallFilter`: smoothing `(S0 + S2)*f1 + S1*f0 + delta`, the derivative
    // (`0, 1`) `S2 - S0 + delta`, delta 0.
    let mut cov = vec![0f32; w * h * 3];
    for y in 0..h {
        let (up, down) = (at(y as isize - 1, h), at(y as isize + 1, h));
        for x in 0..w {
            let dx = (row_dx[up * w + x] + row_dx[down * w + x]) * k1 + row_dx[y * w + x] * k2 + 0.0;
            let dy = row_dy[down * w + x] - row_dy[up * w + x] + 0.0;
            let c = &mut cov[(y * w + x) * 3..(y * w + x) * 3 + 3];
            c[0] = dx * dx;
            c[1] = dx * dy;
            c[2] = dy * dy;
        }
    }
    let cov = box3_f32(&cov, w, h, 3);
    // `calcMinEigenVal`.
    cov.chunks(3)
        .map(|c| {
            let (a, b, c) = (c[0] * 0.5, c[1], c[2] * 0.5);
            (a + c) - ((a - c) * (a - c) + b * b).sqrt()
        })
        .collect()
}

/// `boxFilter(src, dst, CV_32F, (3, 3), (-1, -1), false, BORDER_REFLECT_101)` on `cn` float
/// channels: `RowSum<float, double>` (three in a row added in double), then
/// `ColumnSum<double, float>`, a running sum down each column (the row coming in added, the
/// output taken, the row leaving subtracted).
fn box3_f32(src: &[f32], w: usize, h: usize, cn: usize) -> Vec<f32> {
    let at = |p: isize, len: usize| interpolate(p, len, Border::Reflect101).expect("not a constant border");
    let row_sum = |y: usize| -> Vec<f64> {
        let mut out = vec![0f64; w * cn];
        for x in 0..w {
            for c in 0..cn {
                let s = |dx: isize| f64::from(src[(y * w + at(x as isize + dx, w)) * cn + c]);
                out[x * cn + c] = s(-1) + s(0) + s(1);
            }
        }
        out
    };
    let rows: Vec<Vec<f64>> = (-1..=h as isize).map(|y| row_sum(at(y, h))).collect();
    // `rows[k]` is image row `k - 1` (the border rows at either end).
    let mut sum = vec![0f64; w * cn];
    for r in &rows[0..2] {
        for (s, v) in sum.iter_mut().zip(r) {
            *s += v;
        }
    }
    let mut out = vec![0f32; w * h * cn];
    for y in 0..h {
        let (sp, sm) = (&rows[y + 2], &rows[y]);
        for i in 0..w * cn {
            let s0 = sum[i] + sp[i];
            out[y * w * cn + i] = s0 as f32;
            sum[i] = s0 - sm[i];
        }
    }
    out
}

/// `goodFeaturesToTrack(gray, corners, maxCorners, quality, minDistance, noArray(), 3, false)`:
/// the corners, strongest first, as whole pixels.
pub fn good_features_to_track(src: &Mat, max_corners: i32, quality: f64, min_distance: f64) -> Vec<(i64, i64)> {
    let (w, h) = (src.width, src.height);
    if w == 0 || h == 0 {
        return Vec::new();
    }
    let mut eig = corner_min_eigen_val(src);
    // `minMaxLoc`, then `threshold(eig, eig, maxVal*quality, 0, THRESH_TOZERO)` at a float.
    let max_val = eig.iter().fold(f64::NEG_INFINITY, |m, &v| m.max(f64::from(v)));
    let thresh = (max_val * quality) as f32;
    for v in eig.iter_mut() {
        if !(*v > thresh) {
            *v = 0.0;
        }
    }
    // `dilate(eig, tmp, Mat())`: the 3 × 3 maximum, the window clipped to the image.
    let mut tmp = vec![0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut m = f32::MIN;
            for yy in y.saturating_sub(1)..(y + 2).min(h) {
                for xx in x.saturating_sub(1)..(x + 2).min(w) {
                    m = m.max(eig[yy * w + xx]);
                }
            }
            tmp[y * w + x] = m;
        }
    }
    let mut found: Vec<usize> = Vec::new();
    for y in 1..h.saturating_sub(1) {
        for x in 1..w - 1 {
            let i = y * w + x;
            if eig[i] != 0.0 && eig[i] == tmp[i] {
                found.push(i);
            }
        }
    }
    // `greaterThanPtr`: the value, then the later pixel, first.
    found.sort_by(|&a, &b| eig[b].partial_cmp(&eig[a]).expect("no NaN").then(b.cmp(&a)));
    let mut corners = Vec::new();
    let full = |n: usize| max_corners > 0 && n == max_corners as usize;
    if min_distance >= 1.0 {
        let cell = min_distance.round_ties_even() as usize;
        let (gw, gh) = (w.div_ceil(cell), h.div_ceil(cell));
        let mut grid: Vec<Vec<(f32, f32)>> = vec![Vec::new(); gw * gh];
        let min2 = min_distance * min_distance;
        for &i in &found {
            let (x, y) = (i % w, i / w);
            let (xc, yc) = (x / cell, y / cell);
            let (x1, y1) = (xc.saturating_sub(1), yc.saturating_sub(1));
            let (x2, y2) = ((xc + 1).min(gw - 1), (yc + 1).min(gh - 1));
            let good = (y1..=y2).all(|yy| {
                (x1..=x2).all(|xx| {
                    grid[yy * gw + xx].iter().all(|&(mx, my)| {
                        let (dx, dy) = (x as f32 - mx, y as f32 - my);
                        !(f64::from(dx * dx + dy * dy) < min2)
                    })
                })
            });
            if good {
                grid[yc * gw + xc].push((x as f32, y as f32));
                corners.push((x as i64, y as i64));
                if full(corners.len()) {
                    break;
                }
            }
        }
    } else {
        for &i in &found {
            corners.push(((i % w) as i64, (i / w) as i64));
            if full(corners.len()) {
                break;
            }
        }
    }
    corners
}
