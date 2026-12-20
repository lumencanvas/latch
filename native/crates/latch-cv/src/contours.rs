//! imgproc/src/contours.cpp (`cv::findContours` with `RETR_EXTERNAL`, `CHAIN_APPROX_SIMPLE`:
//! the Suzuki border follower of `cvFindNextContour` and `icvFetchContour`) and
//! shapedescr.cpp's `contourArea` and `boundingRect`.

use crate::Mat;

/// `icvCodeDeltas`: chain code to step.
const CODE_DELTAS: [(i64, i64); 8] = [(1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1), (0, 1), (1, 1)];

/// `icvFetchContour(ptr, step, pt, contour, CV_CHAIN_APPROX_SIMPLE)` on an outer border: marks
/// it in `img` and returns its corner points.
fn fetch(img: &mut [i8], step: isize, start: isize, mut pt: (i64, i64)) -> Vec<(i64, i64)> {
    const NBD: i8 = 2;
    let d: [isize; 8] = [1, -step + 1, -step, -step - 1, -1, step - 1, step, step + 1];
    let delta = |s: usize| d[s & 7];
    let mut out = Vec::new();
    let i0 = start;
    let s_end0 = 4usize;
    let mut s = s_end0;
    let mut i1;
    loop {
        s = (s + 7) & 7;
        i1 = i0 + delta(s);
        if img[i1 as usize] != 0 || s == s_end0 {
            break;
        }
    }
    if s == s_end0 {
        // A one-pixel domain.
        img[i0 as usize] = NBD | -128;
        out.push(pt);
        return out;
    }
    let mut i3 = i0;
    let mut prev_s = s ^ 4;
    loop {
        let s_end = s;
        let mut i4 = i3;
        // `while (s < MAX_SIZE - 1)`: the next nonzero neighbour counter-clockwise.
        while s < 15 {
            s += 1;
            i4 = i3 + delta(s);
            if img[i4 as usize] != 0 {
                break;
            }
        }
        s &= 7;
        if ((s as i64 - 1) as u64) < s_end as u64 {
            img[i3 as usize] = NBD | -128;
        } else if img[i3 as usize] == 1 {
            img[i3 as usize] = NBD;
        }
        if s != prev_s {
            out.push(pt);
            prev_s = s;
        }
        pt.0 += CODE_DELTAS[s].0;
        pt.1 += CODE_DELTAS[s].1;
        if i4 == i0 && i3 == i1 {
            break;
        }
        i3 = i4;
        s = (s + 4) & 7;
    }
    out
}

/// `findContours(binary, contours, hierarchy, RETR_EXTERNAL, CHAIN_APPROX_SIMPLE)`: each outer
/// contour's points, in the order OpenCV lists them (the last found first).
pub fn find_external(src: &Mat) -> Vec<Vec<(i64, i64)>> {
    assert_eq!(src.cn, 1);
    // `copyMakeBorder(…, 1, 1, 1, 1, BORDER_CONSTANT, 0)`, then 0 or 1.
    let (w, h) = (src.width + 2, src.height + 2);
    let step = w as isize;
    let mut img = vec![0i8; w * h];
    for y in 0..src.height {
        for x in 0..src.width {
            img[(y + 1) * w + x + 1] = (src.at(x, y, 0) != 0) as i8;
        }
    }
    let (width, height) = (w - 1, h - 1);
    let mut found = Vec::new();
    for y in 1..height {
        let mut prev: i8 = 0;
        // The last border met on this row (`lnbd`).
        let mut lnbd = (0usize, y);
        let mut x = 1;
        while x < width {
            let p = img[y * w + x];
            if p == prev {
                x += 1;
                continue;
            }
            // `if not external contour`: holes and the rest are skipped in this mode, but a
            // hole's start still moves `lnbd`.
            let external = prev == 0 && p == 1;
            if !external {
                if !(p != 0 || prev < 1) && (prev & -2) != 0 {
                    lnbd.0 = x - 1;
                }
            } else if img[lnbd.1 * w + lnbd.0] <= 0 {
                lnbd.0 = x;
                let pts = fetch(&mut img, step, (y * w + x) as isize, (x as i64 - 1, y as i64 - 1));
                found.push(pts);
                // The scan resumes after it, `prev` the pixel as marked.
                prev = img[y * w + x];
                if prev & -2 != 0 {
                    lnbd.0 = x;
                }
                x += 1;
                continue;
            }
            // `resume_scan`.
            prev = p;
            if prev & -2 != 0 {
                lnbd.0 = x;
            }
            x += 1;
        }
    }
    found.reverse();
    found
}

/// `contourArea(contour)`: the shoelace sum over the points as floats.
pub fn contour_area(pts: &[(i64, i64)]) -> f64 {
    if pts.is_empty() {
        return 0.0;
    }
    let f = |p: (i64, i64)| (p.0 as f32 as f64, p.1 as f32 as f64);
    let mut prev = f(pts[pts.len() - 1]);
    let mut a = 0.0;
    for &q in pts {
        let p = f(q);
        a += prev.0 * p.1 - prev.1 * p.0;
        prev = p;
    }
    (a * 0.5).abs()
}

/// `boundingRect(points)`: x, y, width, height.
pub fn bounding_rect(pts: &[(i64, i64)]) -> (i64, i64, i64, i64) {
    if pts.is_empty() {
        return (0, 0, 0, 0);
    }
    let (mut x0, mut y0, mut x1, mut y1) = (pts[0].0, pts[0].1, pts[0].0, pts[0].1);
    for &(x, y) in pts {
        x0 = x0.min(x);
        x1 = x1.max(x);
        y0 = y0.min(y);
        y1 = y1.max(y);
    }
    (x0, y0, x1 - x0 + 1, y1 - y0 + 1)
}
