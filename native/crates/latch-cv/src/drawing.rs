//! imgproc/src/drawing.cpp: the 8-connected drawing `drawContours` uses (`ThickLine`, `Line`,
//! `Line2`, `FillConvexPoly`, `Circle`), and the anti-aliased drawing of `circle(…, LINE_AA)`
//! (`EllipseEx`, `ellipse2Poly`, `LineAA`), integer and fixed point (`XY_SHIFT` 16) as there.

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
    fill_convex_poly_as(cv, v, shift, false);
}

/// `FillConvexPoly(img, v, npts, color, line_type, shift)`, anti-aliased (`LINE_AA`) or 8-connected.
pub fn fill_convex_poly_as(cv: &mut Canvas, v: &[(i64, i64)], shift: i64, aa: bool) {
    let npts = v.len();
    let delta = (1i64 << shift) >> 1;
    let (delta1, delta2) = if aa { (XY_ONE - 1, 0) } else { (XY_ONE >> 1, XY_ONE >> 1) };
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
        if aa {
            line_aa(cv, p0, p);
        } else if shift == 0 {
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
        // An anti-aliased fill takes no new edge on its last row (but its first).
        let update = !aa || y < ymax as i32 as i64 || y == ymin as i32 as i64;
        for e in edge.iter_mut() {
            if update && y >= e.ye {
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
    thick_line_as(cv, p0, p1, thickness, flags, shift, false);
}

/// `ThickLine(img, p0, p1, color, thickness, line_type, flags, shift)`, `LINE_AA` or `LINE_8`.
pub fn thick_line_as(
    cv: &mut Canvas,
    p0: (i64, i64),
    p1: (i64, i64),
    thickness: i64,
    flags: i32,
    shift: i64,
    aa: bool,
) {
    let mut p0 = (p0.0 << (XY_SHIFT - shift), p0.1 << (XY_SHIFT - shift));
    let p1 = (p1.0 << (XY_SHIFT - shift), p1.1 << (XY_SHIFT - shift));
    if thickness <= 1 {
        if aa {
            line_aa(cv, p0, p1);
        } else if shift == 0 {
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
        fill_convex_poly_as(cv, &pt, XY_SHIFT, aa);
    }
    for i in 0..2 {
        if flags & (i + 1) != 0 && aa {
            ellipse_ex(cv, p0, (thickness, thickness), -1, true);
        } else if flags & (i + 1) != 0 {
            let center = (
                ((p0.0 + (XY_ONE >> 1)) >> XY_SHIFT) as i32 as i64,
                ((p0.1 + (XY_ONE >> 1)) >> XY_SHIFT) as i32 as i64,
            );
            circle(cv, center, (thickness + (XY_ONE >> 1)) >> XY_SHIFT, true);
        }
        p0 = p1;
    }
}

/// `SinTable`: the sine of each whole degree 0..=450, as floats, in OpenCV's digits (each parses
/// to the float its `f` literal is).
#[rustfmt::skip]
#[allow(clippy::excessive_precision, clippy::approx_constant)]
static SIN_TABLE: [f32; 451] = [
    0.0000000, 0.0174524, 0.0348995, 0.0523360, 0.0697565, 0.0871557, 0.1045285, 0.1218693,
    0.1391731, 0.1564345, 0.1736482, 0.1908090, 0.2079117, 0.2249511, 0.2419219, 0.2588190,
    0.2756374, 0.2923717, 0.3090170, 0.3255682, 0.3420201, 0.3583679, 0.3746066, 0.3907311,
    0.4067366, 0.4226183, 0.4383711, 0.4539905, 0.4694716, 0.4848096, 0.5000000, 0.5150381,
    0.5299193, 0.5446390, 0.5591929, 0.5735764, 0.5877853, 0.6018150, 0.6156615, 0.6293204,
    0.6427876, 0.6560590, 0.6691306, 0.6819984, 0.6946584, 0.7071068, 0.7193398, 0.7313537,
    0.7431448, 0.7547096, 0.7660444, 0.7771460, 0.7880108, 0.7986355, 0.8090170, 0.8191520,
    0.8290376, 0.8386706, 0.8480481, 0.8571673, 0.8660254, 0.8746197, 0.8829476, 0.8910065,
    0.8987940, 0.9063078, 0.9135455, 0.9205049, 0.9271839, 0.9335804, 0.9396926, 0.9455186,
    0.9510565, 0.9563048, 0.9612617, 0.9659258, 0.9702957, 0.9743701, 0.9781476, 0.9816272,
    0.9848078, 0.9876883, 0.9902681, 0.9925462, 0.9945219, 0.9961947, 0.9975641, 0.9986295,
    0.9993908, 0.9998477, 1.0000000, 0.9998477, 0.9993908, 0.9986295, 0.9975641, 0.9961947,
    0.9945219, 0.9925462, 0.9902681, 0.9876883, 0.9848078, 0.9816272, 0.9781476, 0.9743701,
    0.9702957, 0.9659258, 0.9612617, 0.9563048, 0.9510565, 0.9455186, 0.9396926, 0.9335804,
    0.9271839, 0.9205049, 0.9135455, 0.9063078, 0.8987940, 0.8910065, 0.8829476, 0.8746197,
    0.8660254, 0.8571673, 0.8480481, 0.8386706, 0.8290376, 0.8191520, 0.8090170, 0.7986355,
    0.7880108, 0.7771460, 0.7660444, 0.7547096, 0.7431448, 0.7313537, 0.7193398, 0.7071068,
    0.6946584, 0.6819984, 0.6691306, 0.6560590, 0.6427876, 0.6293204, 0.6156615, 0.6018150,
    0.5877853, 0.5735764, 0.5591929, 0.5446390, 0.5299193, 0.5150381, 0.5000000, 0.4848096,
    0.4694716, 0.4539905, 0.4383711, 0.4226183, 0.4067366, 0.3907311, 0.3746066, 0.3583679,
    0.3420201, 0.3255682, 0.3090170, 0.2923717, 0.2756374, 0.2588190, 0.2419219, 0.2249511,
    0.2079117, 0.1908090, 0.1736482, 0.1564345, 0.1391731, 0.1218693, 0.1045285, 0.0871557,
    0.0697565, 0.0523360, 0.0348995, 0.0174524, 0.0000000, -0.0174524, -0.0348995, -0.0523360,
    -0.0697565, -0.0871557, -0.1045285, -0.1218693, -0.1391731, -0.1564345, -0.1736482, -0.1908090,
    -0.2079117, -0.2249511, -0.2419219, -0.2588190, -0.2756374, -0.2923717, -0.3090170, -0.3255682,
    -0.3420201, -0.3583679, -0.3746066, -0.3907311, -0.4067366, -0.4226183, -0.4383711, -0.4539905,
    -0.4694716, -0.4848096, -0.5000000, -0.5150381, -0.5299193, -0.5446390, -0.5591929, -0.5735764,
    -0.5877853, -0.6018150, -0.6156615, -0.6293204, -0.6427876, -0.6560590, -0.6691306, -0.6819984,
    -0.6946584, -0.7071068, -0.7193398, -0.7313537, -0.7431448, -0.7547096, -0.7660444, -0.7771460,
    -0.7880108, -0.7986355, -0.8090170, -0.8191520, -0.8290376, -0.8386706, -0.8480481, -0.8571673,
    -0.8660254, -0.8746197, -0.8829476, -0.8910065, -0.8987940, -0.9063078, -0.9135455, -0.9205049,
    -0.9271839, -0.9335804, -0.9396926, -0.9455186, -0.9510565, -0.9563048, -0.9612617, -0.9659258,
    -0.9702957, -0.9743701, -0.9781476, -0.9816272, -0.9848078, -0.9876883, -0.9902681, -0.9925462,
    -0.9945219, -0.9961947, -0.9975641, -0.9986295, -0.9993908, -0.9998477, -1.0000000, -0.9998477,
    -0.9993908, -0.9986295, -0.9975641, -0.9961947, -0.9945219, -0.9925462, -0.9902681, -0.9876883,
    -0.9848078, -0.9816272, -0.9781476, -0.9743701, -0.9702957, -0.9659258, -0.9612617, -0.9563048,
    -0.9510565, -0.9455186, -0.9396926, -0.9335804, -0.9271839, -0.9205049, -0.9135455, -0.9063078,
    -0.8987940, -0.8910065, -0.8829476, -0.8746197, -0.8660254, -0.8571673, -0.8480481, -0.8386706,
    -0.8290376, -0.8191520, -0.8090170, -0.7986355, -0.7880108, -0.7771460, -0.7660444, -0.7547096,
    -0.7431448, -0.7313537, -0.7193398, -0.7071068, -0.6946584, -0.6819984, -0.6691306, -0.6560590,
    -0.6427876, -0.6293204, -0.6156615, -0.6018150, -0.5877853, -0.5735764, -0.5591929, -0.5446390,
    -0.5299193, -0.5150381, -0.5000000, -0.4848096, -0.4694716, -0.4539905, -0.4383711, -0.4226183,
    -0.4067366, -0.3907311, -0.3746066, -0.3583679, -0.3420201, -0.3255682, -0.3090170, -0.2923717,
    -0.2756374, -0.2588190, -0.2419219, -0.2249511, -0.2079117, -0.1908090, -0.1736482, -0.1564345,
    -0.1391731, -0.1218693, -0.1045285, -0.0871557, -0.0697565, -0.0523360, -0.0348995, -0.0174524,
    -0.0000000, 0.0174524, 0.0348995, 0.0523360, 0.0697565, 0.0871557, 0.1045285, 0.1218693,
    0.1391731, 0.1564345, 0.1736482, 0.1908090, 0.2079117, 0.2249511, 0.2419219, 0.2588190,
    0.2756374, 0.2923717, 0.3090170, 0.3255682, 0.3420201, 0.3583679, 0.3746066, 0.3907311,
    0.4067366, 0.4226183, 0.4383711, 0.4539905, 0.4694716, 0.4848096, 0.5000000, 0.5150381,
    0.5299193, 0.5446390, 0.5591929, 0.5735764, 0.5877853, 0.6018150, 0.6156615, 0.6293204,
    0.6427876, 0.6560590, 0.6691306, 0.6819984, 0.6946584, 0.7071068, 0.7193398, 0.7313537,
    0.7431448, 0.7547096, 0.7660444, 0.7771460, 0.7880108, 0.7986355, 0.8090170, 0.8191520,
    0.8290376, 0.8386706, 0.8480481, 0.8571673, 0.8660254, 0.8746197, 0.8829476, 0.8910065,
    0.8987940, 0.9063078, 0.9135455, 0.9205049, 0.9271839, 0.9335804, 0.9396926, 0.9455186,
    0.9510565, 0.9563048, 0.9612617, 0.9659258, 0.9702957, 0.9743701, 0.9781476, 0.9816272,
    0.9848078, 0.9876883, 0.9902681, 0.9925462, 0.9945219, 0.9961947, 0.9975641, 0.9986295,
    0.9993908, 0.9998477, 1.0000000,
];

/// `ellipse2Poly(Point2d center, Size2d axes, angle, arc_start, arc_end, delta, pts)`.
pub fn ellipse2poly(
    center: (f64, f64),
    axes: (f64, f64),
    angle: i32,
    arc_start: i32,
    arc_end: i32,
    delta: i32,
) -> Vec<(f64, f64)> {
    let mut angle = angle;
    while angle < 0 {
        angle += 360;
    }
    while angle > 360 {
        angle -= 360;
    }
    let (mut arc_start, mut arc_end) = if arc_start > arc_end { (arc_end, arc_start) } else { (arc_start, arc_end) };
    while arc_start < 0 {
        arc_start += 360;
        arc_end += 360;
    }
    while arc_end > 360 {
        arc_end -= 360;
        arc_start -= 360;
    }
    if arc_end - arc_start > 360 {
        arc_start = 0;
        arc_end = 360;
    }
    // `sincos(angle, alpha, beta)`: the cosine, then the sine.
    let a = (angle + if angle < 0 { 360 } else { 0 }) as usize;
    let (alpha, beta) = (f64::from(SIN_TABLE[450 - a]), f64::from(SIN_TABLE[a]));
    let mut pts = Vec::new();
    let mut i = arc_start;
    while i < arc_end + delta {
        let mut angle = i.min(arc_end);
        if angle < 0 {
            angle += 360;
        }
        let x = axes.0 * f64::from(SIN_TABLE[(450 - angle) as usize]);
        let y = axes.1 * f64::from(SIN_TABLE[angle as usize]);
        pts.push((center.0 + x * alpha - y * beta, center.1 + x * beta + y * alpha));
        i += delta;
    }
    if pts.len() == 1 {
        pts = vec![center; 2];
    }
    pts
}

/// `EllipseEx(img, center, axes, 0, 0, 360, color, thickness, line_type)`: a whole ellipse, its
/// centre and axes in `XY_SHIFT` fixed point, outlined (`thickness` ≥ 0) or filled.
pub fn ellipse_ex(cv: &mut Canvas, center: (i64, i64), axes: (i64, i64), thickness: i64, aa: bool) {
    let axes = (axes.0.abs(), axes.1.abs());
    let delta = ((axes.0.max(axes.1) + (XY_ONE >> 1)) >> XY_SHIFT) as i32;
    let delta = if delta < 3 {
        90
    } else if delta < 10 {
        30
    } else if delta < 15 {
        18
    } else {
        5
    };
    let poly = ellipse2poly((center.0 as f64, center.1 as f64), (axes.0 as f64, axes.1 as f64), 0, 0, 360, delta);
    let one = XY_ONE as f64;
    let mut v: Vec<(i64, i64)> = Vec::new();
    for &(x, y) in &poly {
        let mut pt = ((cv_round(x / one) as i64) << XY_SHIFT, (cv_round(y / one) as i64) << XY_SHIFT);
        pt.0 += cv_round(x - pt.0 as f64) as i64;
        pt.1 += cv_round(y - pt.1 as f64) as i64;
        if v.last() != Some(&pt) {
            v.push(pt);
        }
    }
    if v.len() <= 1 {
        v = vec![center; 2];
    }
    if thickness >= 0 {
        // `PolyLine(img, v, n, false, …, XY_SHIFT)`: open, both ends of the first segment capped.
        let mut flags = 3;
        let mut p0 = v[0];
        for &p in &v[1..] {
            thick_line_as(cv, p0, p, thickness, flags, XY_SHIFT, aa);
            p0 = p;
            flags = 2;
        }
    } else {
        fill_convex_poly_as(cv, &v, XY_SHIFT, aa);
    }
}

/// `circle(img, center, radius, color, thickness, LINE_AA, 0)`, thickness above 1 or AA.
pub fn circle_aa(cv: &mut Canvas, center: (i64, i64), radius: i64, thickness: i64) {
    ellipse_ex(
        cv,
        (center.0 << XY_SHIFT, center.1 << XY_SHIFT),
        (radius << XY_SHIFT, radius << XY_SHIFT),
        thickness,
        true,
    );
}

/// `SlopeCorrTable`: the correction for a line's slope.
const SLOPE_CORR: [i64; 32] = [
    181, 181, 181, 182, 182, 183, 184, 185, 187, 188, 190, 192, 194, 196, 198, 201, 203, 206, 209, 211, 214, 218, 221,
    224, 227, 231, 235, 238, 242, 246, 250, 254,
];

/// `FilterTable`: the Gaussian the antialiasing weighs by.
const FILTER: [i64; 64] = [
    168, 177, 185, 194, 202, 210, 218, 224, 231, 236, 241, 246, 249, 252, 254, 254, 254, 254, 252, 249, 246, 241, 236,
    231, 224, 218, 210, 202, 194, 185, 177, 168, 158, 149, 140, 131, 122, 114, 105, 97, 89, 82, 75, 68, 62, 56, 50, 45,
    40, 36, 32, 28, 25, 22, 19, 16, 14, 12, 11, 9, 8, 7, 5, 5,
];

impl Canvas<'_> {
    /// `ICV_PUT_POINT` of `LineAA`: each channel blended toward the colour by `a`/256, twice.
    fn blend(&mut self, x: i64, y: i64, a: i64) {
        let (w, cn) = (self.img.width, self.img.cn);
        let i = (y as usize * w + x as usize) * cn;
        for c in 0..cn {
            let target = i64::from(self.color[c]);
            let mut v = i64::from(self.img.data[i + c]);
            v += ((target - v) * a + 127) >> 8;
            v += ((target - v) * a + 127) >> 8;
            self.img.data[i + c] = v as u8;
        }
    }
}

/// `LineAA(img, pt1, pt2, color)`: an anti-aliased line between `XY_SHIFT` fixed-point points.
pub fn line_aa(cv: &mut Canvas, mut pt1: (i64, i64), mut pt2: (i64, i64)) {
    let (w0, h0) = cv.size();
    if !clip_line(w0 << XY_SHIFT, h0 << XY_SHIFT, &mut pt1, &mut pt2) {
        return;
    }
    let mut dx = pt2.0 - pt1.0;
    let mut dy = pt2.1 - pt1.1;
    let mut j: i64 = if dx < 0 { -1 } else { 0 };
    let ax = (dx ^ j) - j;
    let mut i: i64 = if dy < 0 { -1 } else { 0 };
    let ay = (dy ^ i) - i;
    let (x_step, y_step, mut ecount, mut slope);
    if ax > ay {
        dy = (dy ^ j) - j;
        pt1.0 ^= pt2.0 & j;
        pt2.0 ^= pt1.0 & j;
        pt1.0 ^= pt2.0 & j;
        pt1.1 ^= pt2.1 & j;
        pt2.1 ^= pt1.1 & j;
        pt1.1 ^= pt2.1 & j;
        x_step = XY_ONE;
        y_step = (((dy as u64) << XY_SHIFT) as i64) / (ax | 1);
        pt2.0 += XY_ONE;
        ecount = ((pt2.0 >> XY_SHIFT) - (pt1.0 >> XY_SHIFT)) as i32;
        j = -(pt1.0 & (XY_ONE - 1));
        pt1.1 += ((y_step * j) >> XY_SHIFT) + (XY_ONE >> 1);
        slope = (y_step >> (XY_SHIFT - 5)) & 0x3f;
        slope ^= if y_step < 0 { 0x3f } else { 0 };
        i = (pt1.0 >> (XY_SHIFT - 7)) & 0x78;
        j = (pt2.0 >> (XY_SHIFT - 7)) & 0x78;
    } else {
        dx = (dx ^ i) - i;
        pt1.0 ^= pt2.0 & i;
        pt2.0 ^= pt1.0 & i;
        pt1.0 ^= pt2.0 & i;
        pt1.1 ^= pt2.1 & i;
        pt2.1 ^= pt1.1 & i;
        pt1.1 ^= pt2.1 & i;
        x_step = (((dx as u64) << XY_SHIFT) as i64) / (ay | 1);
        y_step = XY_ONE;
        pt2.1 += XY_ONE;
        ecount = ((pt2.1 >> XY_SHIFT) - (pt1.1 >> XY_SHIFT)) as i32;
        j = -(pt1.1 & (XY_ONE - 1));
        pt1.0 += ((x_step * j) >> XY_SHIFT) + (XY_ONE >> 1);
        slope = (x_step >> (XY_SHIFT - 5)) & 0x3f;
        slope ^= if x_step < 0 { 0x3f } else { 0 };
        i = (pt1.1 >> (XY_SHIFT - 7)) & 0x78;
        j = (pt2.1 >> (XY_SHIFT - 7)) & 0x78;
    }
    let slope = if slope & 0x20 != 0 { 0x100 } else { SLOPE_CORR[slope as usize] };
    let mut ep = [0i64; 9];
    {
        let t0 = slope << 7;
        let t1 = ((0x78 - i) | 4) * slope;
        let t2 = (j | 4) * slope;
        ep[8] = slope;
        ep[1] = (((((j - i) & 0x78) | 4) * slope) >> 8) & 0x1ff;
        ep[3] = ep[1];
        ep[2] = (t1 >> 8) & 0x1ff;
        ep[4] = (((((j - i) + 0x80) | 4) * slope) >> 8) & 0x1ff;
        ep[5] = ((t1 + t0) >> 8) & 0x1ff;
        ep[6] = (t2 >> 8) & 0x1ff;
        ep[7] = ((t2 + t0) >> 8) & 0x1ff;
    }
    let corr = |scount: i32, ecount: i32| {
        let f = |c: i32| (i32::from(c >= 2) + 1) & (c | 2);
        ep[(f(scount) * 3 + f(ecount)) as usize]
    };
    let mut scount = 0i32;
    if ax > ay {
        let mut x = (pt1.0 >> XY_SHIFT) as i32 as i64;
        while ecount >= 0 {
            if (x as u32 as i64) < w0 && x >= 0 {
                let y = ((pt1.1 >> XY_SHIFT) - 1) as i32 as i64;
                let ep_corr = corr(scount, ecount);
                let dist = ((pt1.1 >> (XY_SHIFT - 5)) & 31) as usize;
                for (k, f) in [FILTER[dist + 32], FILTER[dist], FILTER[63 - dist]].into_iter().enumerate() {
                    let yy = y + k as i64;
                    if yy >= 0 && yy < h0 {
                        cv.blend(x, yy, ((ep_corr * f) >> 8) & 0xff);
                    }
                }
            }
            x += 1;
            pt1.1 += y_step;
            scount += 1;
            ecount -= 1;
        }
    } else {
        let mut y = (pt1.1 >> XY_SHIFT) as i32 as i64;
        while ecount >= 0 {
            if y >= 0 && y < h0 {
                let x = ((pt1.0 >> XY_SHIFT) - 1) as i32 as i64;
                let ep_corr = corr(scount, ecount);
                let dist = ((pt1.0 >> (XY_SHIFT - 5)) & 31) as usize;
                for (k, f) in [FILTER[dist + 32], FILTER[dist], FILTER[63 - dist]].into_iter().enumerate() {
                    let xx = x + k as i64;
                    if xx >= 0 && xx < w0 {
                        cv.blend(xx, y, ((ep_corr * f) >> 8) & 0xff);
                    }
                }
            }
            y += 1;
            pt1.0 += x_step;
            scount += 1;
            ecount -= 1;
        }
    }
}
