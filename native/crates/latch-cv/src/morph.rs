//! imgproc/src/morph.dispatch.cpp: `erode`, `dilate` and `morphologyEx` with a rectangular kernel
//! (`getStructuringElement(MORPH_RECT, …)`), the anchor at its centre, `BORDER_CONSTANT` with
//! `morphologyDefaultBorderValue()`: outside the image never wins, so each pixel is the min (or
//! max) of its window clipped to the image. Iterations over a full kernel are one pass of a
//! larger kernel (`morphOp`).

use crate::Mat;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum MorphOp {
    Erode,
    Dilate,
    Open,
    Close,
    Gradient,
}

/// `erode` / `dilate` with a `k`×`k` rectangle, `iterations` times.
fn pass(src: &Mat, k: usize, iterations: usize, dilate: bool) -> Mat {
    if iterations == 0 || k == 1 {
        return src.clone();
    }
    let size = k + (iterations - 1) * (k - 1);
    let anchor = (k / 2) * iterations;
    let (w, h, cn) = (src.width, src.height, src.cn);
    let range = |p: usize, len: usize| {
        let lo = p.saturating_sub(anchor);
        let hi = (p + size - anchor).min(len);
        lo..hi
    };
    // Rows, then columns: a rectangle's min (max) is separable.
    let mut rows = Mat::new(w, h, cn);
    for y in 0..h {
        for x in 0..w {
            for c in 0..cn {
                let it = range(x, w).map(|sx| src.at(sx, y, c));
                rows.data[(y * w + x) * cn + c] = if dilate { it.max() } else { it.min() }.unwrap();
            }
        }
    }
    let mut out = Mat::new(w, h, cn);
    for y in 0..h {
        for x in 0..w {
            for c in 0..cn {
                let it = range(y, h).map(|sy| rows.at(x, sy, c));
                out.data[(y * w + x) * cn + c] = if dilate { it.max() } else { it.min() }.unwrap();
            }
        }
    }
    out
}

/// The worker's morphology: `erode`, `dilate`, or `morphologyEx` for the rest.
pub fn morphology(src: &Mat, op: MorphOp, k: usize, iterations: usize) -> Mat {
    match op {
        MorphOp::Erode => pass(src, k, iterations, false),
        MorphOp::Dilate => pass(src, k, iterations, true),
        MorphOp::Open => pass(&pass(src, k, iterations, false), k, iterations, true),
        MorphOp::Close => pass(&pass(src, k, iterations, true), k, iterations, false),
        MorphOp::Gradient => {
            let e = pass(src, k, iterations, false);
            let mut d = pass(src, k, iterations, true);
            for (a, b) in d.data.iter_mut().zip(&e.data) {
                *a = a.saturating_sub(*b);
            }
            d
        }
    }
}
