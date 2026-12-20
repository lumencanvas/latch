//! imgproc/src/drawing.cpp: the 8-connected drawing `drawContours` uses (`ThickLine`, `Line`,
//! `Line2`, `FillConvexPoly`, `Circle`), integer and fixed point (`XY_SHIFT` 16) as there.

use crate::{Mat, cv_round};

const XY_SHIFT: i64 = 16;
const XY_ONE: i64 = 1 << XY_SHIFT;

/// A canvas: the image and the colour's bytes (`scalarToRawData`).
pub struct Canvas<'a> {
    pub img: &'a mut Mat,
    pub color: [u8; 4],
}

impl Canvas<'_> {
    fn put(&mut self, x: i64, y: i64) {
        let (w, cn) = (self.img.width, self.img.cn);
        let i = (y as usize * w + x as usize) * cn;
        self.img.data[i..i + cn].copy_from_slice(&self.color[..cn]);
    }
    fn put_clipped(&mut self, x: i64, y: i64) {
        if x >= 0 && y >= 0 && (x as usize) < self.img.width && (y as usize) < self.img.height {
            self.put(x, y);
        }
    }
    /// `ICV_HLINE`: `xl..=xr` on row `y`.
    fn hline(&mut self, y: i64, xl: i64, xr: i64) {
        for x in xl..=xr {
            self.put(x, y);
        }
    }
    fn size(&self) -> (i64, i64) {
        (self.img.width as i64, self.img.height as i64)
    }
}

/// `clipLine(Size2l, pt1, pt2)`.
pub fn clip_line(w: i64, h: i64, p1: &mut (i64, i64), p2: &mut (i64, i64)) -> bool {
    let (right, bottom) = (w - 1, h - 1);
    if w <= 0 || h <= 0 {
        return false;
    }
    let code = |x: i64, y: i64| (x < 0) as i32 + (x > right) as i32 * 2 + (y < 0) as i32 * 4 + (y > bottom) as i32 * 8;
    let (x1, y1) = (&mut p1.0, &mut p1.1);
    let (x2, y2) = (&mut p2.0, &mut p2.1);
    let mut c1 = code(*x1, *y1);
    let mut c2 = code(*x2, *y2);
    if (c1 & c2) == 0 && (c1 | c2) != 0 {
        if c1 & 12 != 0 {
            let a = if c1 < 8 { 0 } else { bottom };
            *x1 += ((a - *y1) as f64 * (*x2 - *x1) as f64 / (*y2 - *y1) as f64) as i64;
            *y1 = a;
            c1 = (*x1 < 0) as i32 + (*x1 > right) as i32 * 2;
        }
        if c2 & 12 != 0 {
            let a = if c2 < 8 { 0 } else { bottom };
            *x2 += ((a - *y2) as f64 * (*x2 - *x1) as f64 / (*y2 - *y1) as f64) as i64;
            *y2 = a;
            c2 = (*x2 < 0) as i32 + (*x2 > right) as i32 * 2;
        }
        if (c1 & c2) == 0 && (c1 | c2) != 0 {
            if c1 != 0 {
                let a = if c1 == 1 { 0 } else { right };
                *y1 += ((a - *x1) as f64 * (*y2 - *y1) as f64 / (*x2 - *x1) as f64) as i64;
                *x1 = a;
                c1 = 0;
            }
            if c2 != 0 {
                let a = if c2 == 1 { 0 } else { right };
                *y2 += ((a - *x2) as f64 * (*y2 - *y1) as f64 / (*x2 - *x1) as f64) as i64;
                *x2 = a;
                c2 = 0;
            }
        }
    }
    (c1 | c2) == 0
}

/// `Line(img, pt1, pt2, color, 8)`: a `LineIterator`, 8-connected, left to right.
pub fn line(cv: &mut Canvas, p1: (i64, i64), p2: (i64, i64)) {
    let (w, h) = cv.size();
    let (mut p1, mut p2) = (p1, p2);
    let outside = |p: (i64, i64)| p.0 < 0 || p.1 < 0 || p.0 >= w || p.1 >= h;
    if (outside(p1) || outside(p2)) && !clip_line(w, h, &mut p1, &mut p2) {
        return;
    }
    // `LineIterator` works in int.
    let (p1, p2) = ((p1.0 as i32 as i64, p1.1 as i32 as i64), (p2.0 as i32 as i64, p2.1 as i32 as i64));
    let (mut dx, mut dy) = (p2.0 - p1.0, p2.1 - p1.1);
    let mut start = p1;
    let (mut delta_x, mut delta_y) = (1i64, 1i64);
    if dx < 0 {
        dx = -dx;
        dy = -dy;
        start = p2;
    }
    if dy < 0 {
        dy = -dy;
        delta_y = -1;
    }
    let vert = dy > dx;
    if vert {
        std::mem::swap(&mut dx, &mut dy);
        std::mem::swap(&mut delta_x, &mut delta_y);
    }
    let mut err = dx - (dy + dy);
    let plus_delta = dx + dx;
    let minus_delta = -(dy + dy);
    // (x, y) steps: minus always, plus when err < 0.
    // (After the swap above, a steep line's `delta_x` is its y step.)
    let (minus, plus) = if vert { ((0, delta_x), (delta_y, 0)) } else { ((delta_x, 0), (0, delta_y)) };
    let mut p = start;
    for _ in 0..dx + 1 {
        cv.put(p.0, p.1);
        let mask = if err < 0 { -1 } else { 0 };
        err += minus_delta + (plus_delta & mask);
        p.0 += minus.0 + (plus.0 & mask);
        p.1 += minus.1 + (plus.1 & mask);
    }
}

/// `Line2(img, pt1, pt2, color)`: a line between fixed-point ends.
pub fn line2(cv: &mut Canvas, mut pt1: (i64, i64), mut pt2: (i64, i64)) {
    let (w, h) = cv.size();
    if !clip_line(w << XY_SHIFT, h << XY_SHIFT, &mut pt1, &mut pt2) {
        return;
    }
    let mut dx = pt2.0 - pt1.0;
    let mut dy = pt2.1 - pt1.1;
    let j = if dx < 0 { -1 } else { 0 };
    let ax = (dx ^ j) - j;
    let i = if dy < 0 { -1 } else { 0 };
    let ay = (dy ^ i) - i;
    let (x_step, y_step, mut ecount);
    let swap = |a: &mut (i64, i64), b: &mut (i64, i64), m: i64| {
        a.0 ^= b.0 & m;
        b.0 ^= a.0 & m;
        a.0 ^= b.0 & m;
        a.1 ^= b.1 & m;
        b.1 ^= a.1 & m;
        a.1 ^= b.1 & m;
    };
    if ax > ay {
        dy = (dy ^ j) - j;
        swap(&mut pt1, &mut pt2, j);
        x_step = XY_ONE;
        y_step = dy * (1 << XY_SHIFT) / (ax | 1);
        ecount = (pt2.0 - pt1.0) >> XY_SHIFT;
    } else {
        dx = (dx ^ i) - i;
        swap(&mut pt1, &mut pt2, i);
        x_step = dx * (1 << XY_SHIFT) / (ay | 1);
        y_step = XY_ONE;
        ecount = (pt2.1 - pt1.1) >> XY_SHIFT;
    }
    pt1.0 += XY_ONE >> 1;
    pt1.1 += XY_ONE >> 1;
    let to_int = |v: i64| v as i32 as i64;
    cv.put_clipped(to_int((pt2.0 + (XY_ONE >> 1)) >> XY_SHIFT), to_int((pt2.1 + (XY_ONE >> 1)) >> XY_SHIFT));
    if ax > ay {
        pt1.0 >>= XY_SHIFT;
        while ecount >= 0 {
            cv.put_clipped(to_int(pt1.0), to_int(pt1.1 >> XY_SHIFT));
            pt1.0 += 1;
            pt1.1 += y_step;
            ecount -= 1;
        }
    } else {
        pt1.1 >>= XY_SHIFT;
        while ecount >= 0 {
            cv.put_clipped(to_int(pt1.0 >> XY_SHIFT), to_int(pt1.1));
            pt1.0 += x_step;
            pt1.1 += 1;
            ecount -= 1;
        }
    }
    let _ = x_step;
}

/// `FillConvexPoly(img, v, npts, color, 8, shift)`.
pub fn fill_convex_poly(cv: &mut Canvas, v: &[(i64, i64)], shift: i64) {
    let npts = v.len();
    let delta = (1i64 << shift) >> 1;
    let (delta1, delta2) = (XY_ONE >> 1, XY_ONE >> 1);
    let (w, h) = cv.size();
    let mut p0 = v[npts - 1];
    p0.0 <<= XY_SHIFT - shift;
    p0.1 <<= XY_SHIFT - shift;
    let (mut xmin, mut xmax, mut ymin, mut ymax) = (v[0].0, v[0].0, v[0].1, v[0].1);
    let mut imin = 0;
    for (i, &q) in v.iter().enumerate() {
        if q.1 < ymin {
            ymin = q.1;
            imin = i;
        }
        ymax = ymax.max(q.1);
        xmax = xmax.max(q.0);
        xmin = xmin.min(q.0);
        let p = (q.0 << (XY_SHIFT - shift), q.1 << (XY_SHIFT - shift));
        if shift == 0 {
            line(cv, (p0.0 >> XY_SHIFT, p0.1 >> XY_SHIFT), (p.0 >> XY_SHIFT, p.1 >> XY_SHIFT));
        } else {
            line2(cv, p0, p);
        }
        p0 = p;
    }
    let xmin = (xmin + delta) >> shift;
    let xmax = (xmax + delta) >> shift;
    let ymin = (ymin + delta) >> shift;
    let mut ymax = (ymax + delta) >> shift;
    if npts < 3 || (xmax as i32) < 0 || (ymax as i32) < 0 || xmin as i32 as i64 >= w || ymin as i32 as i64 >= h {
        return;
    }
    ymax = ymax.min(h - 1);
    #[derive(Clone, Copy)]
    struct Edge {
        idx: usize,
        di: usize,
        x: i64,
        dx: i64,
        ye: i64,
    }
    let mut y = ymin as i32 as i64;
    let mut edge = [
        Edge { idx: imin, di: 1, x: -XY_ONE, dx: 0, ye: y },
        Edge { idx: imin, di: npts - 1, x: -XY_ONE, dx: 0, ye: y },
    ];
    let mut edges = npts as i64;
    loop {
        for e in edge.iter_mut() {
            if y >= e.ye {
                let mut idx0 = e.idx;
                let di = e.di;
                let mut idx = idx0 + di;
                if idx >= npts {
                    idx -= npts;
                }
                loop {
                    let go = edges > 0;
                    edges -= 1;
                    if !go {
                        break;
                    }
                    let ty = (v[idx].1 + delta) >> shift;
                    if ty > y {
                        let mut xs = v[idx0].0;
                        let mut xe = v[idx].0;
                        if shift != XY_SHIFT {
                            xs <<= XY_SHIFT - shift;
                            xe <<= XY_SHIFT - shift;
                        }
                        e.ye = ty as i32 as i64;
                        e.dx = ((xe - xs) * 2 + (ty - y)) / (2 * (ty - y));
                        e.x = xs;
                        e.idx = idx;
                        break;
                    }
                    idx0 = idx;
                    idx += di;
                    if idx >= npts {
                        idx -= npts;
                    }
                }
            }
        }
        if edges < 0 {
            break;
        }
        if y >= 0 {
            let (left, right) = if edge[0].x > edge[1].x { (1, 0) } else { (0, 1) };
            let mut xx1 = ((edge[left].x + delta1) >> XY_SHIFT) as i32 as i64;
            let mut xx2 = ((edge[right].x + delta2) >> XY_SHIFT) as i32 as i64;
            if xx2 >= 0 && xx1 < w {
                xx1 = xx1.max(0);
                xx2 = xx2.min(w - 1);
                cv.hline(y, xx1, xx2);
            }
        }
        edge[0].x += edge[0].dx;
        edge[1].x += edge[1].dx;
        y += 1;
        if y > ymax {
            break;
        }
    }
}

/// `Circle(img, center, radius, color, fill)`.
pub fn circle(cv: &mut Canvas, center: (i64, i64), radius: i64, fill: bool) {
    let (w, h) = cv.size();
    let (mut err, mut dx, mut dy, mut plus, mut minus) = (0i64, radius, 0i64, 1i64, (radius << 1) - 1);
    let inside = center.0 >= radius && center.0 < w - radius && center.1 >= radius && center.1 < h - radius;
    while dx >= dy {
        let (y11, y12, y21, y22) = (center.1 - dy, center.1 + dy, center.1 - dx, center.1 + dx);
        let (mut x11, mut x12, mut x21, mut x22) = (center.0 - dx, center.0 + dx, center.0 - dy, center.0 + dy);
        if inside {
            for (y, xa, xb) in [(y11, x11, x12), (y12, x11, x12), (y21, x21, x22), (y22, x21, x22)] {
                if fill {
                    cv.hline(y, xa, xb);
                } else {
                    cv.put(xa, y);
                    cv.put(xb, y);
                }
            }
        } else if x11 < w && x12 >= 0 && y21 < h && y22 >= 0 {
            if fill {
                x11 = x11.max(0);
                x12 = x12.min(w - 1);
            }
            for y in [y11, y12] {
                if y >= 0 && y < h {
                    if fill {
                        cv.hline(y, x11, x12);
                    } else {
                        if x11 >= 0 {
                            cv.put(x11, y);
                        }
                        if x12 < w {
                            cv.put(x12, y);
                        }
                    }
                }
            }
            if x21 < w && x22 >= 0 {
                if fill {
                    x21 = x21.max(0);
                    x22 = x22.min(w - 1);
                }
                for y in [y21, y22] {
                    if y >= 0 && y < h {
                        if fill {
                            cv.hline(y, x21, x22);
                        } else {
                            if x21 >= 0 {
                                cv.put(x21, y);
                            }
                            if x22 < w {
                                cv.put(x22, y);
                            }
                        }
                    }
                }
            }
        }
        dy += 1;
        err += plus;
        plus += 2;
        let mask = (err <= 0) as i64 - 1;
        err -= minus & mask;
        dx += mask;
        minus -= mask & 2;
    }
}

/// `ThickLine(img, p0, p1, color, thickness, 8, flags, shift)`.
pub fn thick_line(cv: &mut Canvas, p0: (i64, i64), p1: (i64, i64), thickness: i64, flags: i32, shift: i64) {
    let mut p0 = (p0.0 << (XY_SHIFT - shift), p0.1 << (XY_SHIFT - shift));
    let p1 = (p1.0 << (XY_SHIFT - shift), p1.1 << (XY_SHIFT - shift));
    if thickness <= 1 {
        if shift == 0 {
            let r = |v: i64| (v + (XY_ONE >> 1)) >> XY_SHIFT;
            line(cv, (r(p0.0), r(p0.1)), (r(p1.0), r(p1.1)));
        } else {
            line2(cv, p0, p1);
        }
        return;
    }
    let inv = 1.0 / XY_ONE as f64;
    let dx = (p0.0 - p1.0) as f64 * inv;
    let dy = (p1.1 - p0.1) as f64 * inv;
    let mut r = dx * dx + dy * dy;
    let odd = thickness & 1;
    let thickness = thickness << (XY_SHIFT - 1);
    if r.abs() > f64::EPSILON {
        r = (thickness as f64 + odd as f64 * XY_ONE as f64 * 0.5) / r.sqrt();
        let dp = (cv_round(dy * r) as i64, cv_round(dx * r) as i64);
        let pt = [
            (p0.0 + dp.0, p0.1 + dp.1),
            (p0.0 - dp.0, p0.1 - dp.1),
            (p1.0 - dp.0, p1.1 - dp.1),
            (p1.0 + dp.0, p1.1 + dp.1),
        ];
        fill_convex_poly(cv, &pt, XY_SHIFT);
    }
    for i in 0..2 {
        if flags & (i + 1) != 0 {
            let center = (
                ((p0.0 + (XY_ONE >> 1)) >> XY_SHIFT) as i32 as i64,
                ((p0.1 + (XY_ONE >> 1)) >> XY_SHIFT) as i32 as i64,
            );
            circle(cv, center, (thickness + (XY_ONE >> 1)) >> XY_SHIFT, true);
        }
        p0 = p1;
    }
}
