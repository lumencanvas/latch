//! imgproc/src/canny.cpp: `Canny(src, dst, low, high)` with its defaults (aperture 3, L1
//! gradient), as one thread runs it (`parallelCanny` over every row, then `finalPass`): 3×3
//! Sobel with replicated edges, non-maximum suppression along the gradient's octant
//! (`TG22`), then hysteresis from each strong pixel through its 8 neighbours.

use crate::{Mat, cv_floor};

/// `Sobel(src, d, CV_16S, dx, dy, 3, 1, 0, BORDER_REPLICATE)` for (1, 0) and (0, 1).
fn sobel3(src: &Mat) -> (Vec<i32>, Vec<i32>) {
    let (w, h) = (src.width as isize, src.height as isize);
    let at = |x: isize, y: isize| src.at(x.clamp(0, w - 1) as usize, y.clamp(0, h - 1) as usize, 0) as i32;
    let mut dx = vec![0; (w * h) as usize];
    let mut dy = vec![0; (w * h) as usize];
    for y in 0..h {
        for x in 0..w {
            let i = (y * w + x) as usize;
            let hx = |yy| at(x + 1, yy) - at(x - 1, yy);
            dx[i] = hx(y - 1) + 2 * hx(y) + hx(y + 1);
            let vy = |xx| at(xx, y + 1) - at(xx, y - 1);
            dy[i] = vy(x - 1) + 2 * vy(x) + vy(x + 1);
        }
    }
    (dx, dy)
}

pub fn canny(src: &Mat, low: f64, high: f64) -> Mat {
    assert_eq!(src.cn, 1);
    let (low, high) = if low > high { (high, low) } else { (low, high) };
    let (low, high) = (cv_floor(low), cv_floor(high));
    let (w, h) = (src.width, src.height);
    let (dx, dy) = sobel3(src);
    let mag: Vec<i32> = dx.iter().zip(&dy).map(|(a, b)| a.abs() + b.abs()).collect();
    // Outside the image the magnitude is 0.
    let m = |x: isize, y: isize| {
        if x < 0 || y < 0 || x >= w as isize || y >= h as isize { 0 } else { mag[y as usize * w + x as usize] }
    };
    // The map, a pixel wider each side: 0 maybe an edge, 1 not, 2 an edge.
    let mw = w + 2;
    let mut map = vec![1u8; mw * (h + 2)];
    let mut stack = Vec::new();
    const TG22: i32 = 13573;
    for y in 0..h {
        for x in 0..w {
            let (xi, yi) = (x as isize, y as isize);
            let k = y * w + x;
            let mv = mag[k];
            let at = (y + 1) * mw + x + 1;
            if mv > low {
                let (xs, ys) = (dx[k], dy[k]);
                let ax = xs.abs();
                let ay = ys.abs() << 15;
                let tg22x = ax * TG22;
                let peak = if ay < tg22x {
                    mv > m(xi - 1, yi) && mv >= m(xi + 1, yi)
                } else if ay > tg22x + (ax << 16) {
                    mv > m(xi, yi - 1) && mv >= m(xi, yi + 1)
                } else {
                    let s = if (xs ^ ys) < 0 { -1 } else { 1 };
                    mv > m(xi - s, yi - 1) && mv > m(xi + s, yi + 1)
                };
                if peak {
                    if mv > high {
                        map[at] = 2;
                        stack.push(at);
                    } else {
                        map[at] = 0;
                    }
                    continue;
                }
            }
            map[at] = 1;
        }
    }
    while let Some(p) = stack.pop() {
        for q in [p - mw - 1, p - mw, p - mw + 1, p - 1, p + 1, p + mw - 1, p + mw, p + mw + 1] {
            if map[q] == 0 {
                map[q] = 2;
                stack.push(q);
            }
        }
    }
    let mut out = Mat::new(w, h, 1);
    for y in 0..h {
        for x in 0..w {
            out.data[y * w + x] = if map[(y + 1) * mw + x + 1] == 2 { 255 } else { 0 };
        }
    }
    out
}
