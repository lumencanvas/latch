//! `Path2D` as Chrome builds one from `moveTo`, `lineTo` and `closePath`, and `isPointInPath` on
//! it with no transform: Skia's `SkPath::contains` (winding, its rules for a point on an edge, and
//! the tangent test for one two edges pass through), on the path's float points. Checked against
//! Chrome 150 on 673 200 points (the tests' table): random polygons at pixel centres, and polygons
//! on a small integer grid at half steps, where points fall on vertices and edges.
//!
//! Blink rounds each coordinate to a float and drops a call whose float isn't finite; a `lineTo`
//! with no point yet moves there first, and one after `closePath` starts a new contour at the last
//! `moveTo`'s point. Each contour is closed for the test (Skia's iterator closes it). A vertex at
//! the float range's end (about 3.4e38) is the one place measured to differ: Chrome answers
//! otherwise there, and the recorders' fake refuses such a path.

/// A point the path is tested at, as Blink takes it: clamped to the float range, then rounded.
fn point_coord(v: f64) -> f32 {
    v.clamp(f64::from(f32::MIN), f64::from(f32::MAX)) as f32
}

/// `SkScalarNearlyZero`'s tolerance.
const NEARLY_ZERO: f32 = 1.0 / 4096.0;

/// `CanvasFillRule`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FillRule {
    NonZero,
    EvenOdd,
}

/// A `Path2D` of straight lines.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Path2d {
    contours: Vec<Vec<[f32; 2]>>,
    /// The last `moveTo`'s point, where a line after `closePath` starts.
    start: Option<[f32; 2]>,
    closed: bool,
}

impl Path2d {
    pub fn new() -> Self {
        Path2d::default()
    }

    /// `moveTo(x, y)`.
    pub fn move_to(&mut self, x: f64, y: f64) {
        let (x, y) = (x as f32, y as f32);
        if !x.is_finite() || !y.is_finite() {
            return;
        }
        self.start = Some([x, y]);
        self.contours.push(vec![[x, y]]);
        self.closed = false;
    }

    /// `lineTo(x, y)`.
    pub fn line_to(&mut self, x: f64, y: f64) {
        let (fx, fy) = (x as f32, y as f32);
        if !fx.is_finite() || !fy.is_finite() {
            return;
        }
        match self.start {
            None => self.move_to(x, y),
            Some(start) if self.closed => {
                self.contours.push(vec![start]);
                self.closed = false;
            }
            Some(_) => {}
        }
        self.contours.last_mut().expect("a contour once a point is").push([fx, fy]);
    }

    /// `closePath()`.
    pub fn close_path(&mut self) {
        if !self.contours.is_empty() {
            self.closed = true;
        }
    }

    /// Each contour's lines, closed back to its start.
    fn lines(&self) -> impl Iterator<Item = ([f32; 2], [f32; 2])> + '_ {
        self.contours.iter().flat_map(|c| {
            let back = (c.len() > 1 && c[c.len() - 1] != c[0]).then(|| (c[c.len() - 1], c[0]));
            c.windows(2).map(|w| (w[0], w[1])).chain(back)
        })
    }

    /// `isPointInPath(path, x, y, rule)` on a context with no transform.
    pub fn contains(&self, x: f64, y: f64, rule: FillRule) -> bool {
        if !x.is_finite() || !y.is_finite() || self.contours.is_empty() {
            return false;
        }
        let (x, y) = (point_coord(x), point_coord(y));
        let even_odd = rule == FillRule::EvenOdd;
        let (mut l, mut t, mut r, mut b) = (f32::INFINITY, f32::INFINITY, f32::NEG_INFINITY, f32::NEG_INFINITY);
        for p in self.contours.iter().flatten() {
            (l, r, t, b) = (l.min(p[0]), r.max(p[0]), t.min(p[1]), b.max(p[1]));
        }
        if !(x >= l && x <= r && y >= t && y <= b) {
            return false;
        }
        let mut w = 0i32;
        let mut on = 0u32;
        for (p0, p1) in self.lines() {
            w += winding_line(p0, p1, x, y, &mut on);
        }
        if even_odd {
            w &= 1;
        }
        if w != 0 {
            return true;
        }
        if on <= 1 {
            return on == 1;
        }
        if on & 1 == 1 || even_odd {
            return on & 1 == 1;
        }
        // On an even number of edges with the winding rule: inside unless they cancel, edges
        // through the point with opposite tangents cancelling in pairs.
        let mut tangents: Vec<[f32; 2]> = Vec::new();
        for (p0, p1) in self.lines() {
            let Some(v) = tangent_line(p0, p1, x, y) else { continue };
            if v[0] * v[0] + v[1] * v[1] <= NEARLY_ZERO {
                continue;
            }
            let opposite = tangents.iter().position(|u| {
                (u[0] * v[1] - u[1] * v[0]).abs() <= NEARLY_ZERO && sign(v[0] * u[0]) <= 0 && sign(v[1] * u[1]) <= 0
            });
            match opposite {
                // `removeShuffle`: the last takes its place.
                Some(i) => {
                    tangents.swap_remove(i);
                }
                None => tangents.push(v),
            }
        }
        !tangents.is_empty()
    }
}

/// `SkScalarSignAsInt`.
fn sign(v: f32) -> i32 {
    if v < 0.0 { -1 } else { i32::from(v > 0.0) }
}

/// `between(a, b, c)`: b lies between a and c.
fn between(a: f32, b: f32, c: f32) -> bool {
    (a - b) * (c - b) <= 0.0
}

/// `checkOnCurve` for a line.
fn on_line(x: f32, y: f32, s: [f32; 2], e: [f32; 2]) -> bool {
    if s[1] == e[1] { between(s[0], x, e[0]) && x != e[0] } else { x == s[0] && y == s[1] }
}

/// `winding_line`: the line's crossing of the ray left of the point, counting the point on it.
fn winding_line(p0: [f32; 2], p1: [f32; 2], x: f32, y: f32, on: &mut u32) -> i32 {
    let (x0, x1) = (p0[0], p1[0]);
    let (mut y0, mut y1) = (p0[1], p1[1]);
    let dy = y1 - y0;
    let mut dir = 1;
    if y0 > y1 {
        std::mem::swap(&mut y0, &mut y1);
        dir = -1;
    }
    if y < y0 || y > y1 {
        return 0;
    }
    if on_line(x, y, p0, p1) {
        *on += 1;
        return 0;
    }
    if y == y1 {
        return 0;
    }
    let cross = (x1 - x0) * (y - p0[1]) - dy * (x - x0);
    if cross == 0.0 {
        if x != x1 || y != p1[1] {
            *on += 1;
        }
        dir = 0;
    } else if sign(cross) == dir {
        dir = 0;
    }
    dir
}

/// `tangent_line`: the line's direction when the point is on it.
fn tangent_line(p0: [f32; 2], p1: [f32; 2], x: f32, y: f32) -> Option<[f32; 2]> {
    if !between(p0[1], y, p1[1]) || !between(p0[0], x, p1[0]) {
        return None;
    }
    let (dx, dy) = (p1[0] - p0[0], p1[1] - p0[1]);
    ((x - p0[0]) * dy - dx * (y - p0[1])).abs().le(&NEARLY_ZERO).then_some([dx, dy])
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The table's generator: xorshift32 as a JavaScript page runs it, over 2^32.
    struct Rnd(u32);
    impl Rnd {
        fn next(&mut self) -> f64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 17;
            self.0 ^= self.0 << 5;
            f64::from(self.0) / 4_294_967_296.0
        }
        fn below(&mut self, n: f64) -> f64 {
            (self.next() * n).floor()
        }
    }

    /// FNV-1a over each answer (a byte, 1 inside), the points counted, those inside.
    struct Tally(u32, usize, usize);
    impl Tally {
        fn new() -> Self {
            Tally(0x811c_9dc5, 0, 0)
        }
        fn add(&mut self, inside: bool) {
            self.0 = (self.0 ^ u32::from(inside)).wrapping_mul(0x0100_0193);
            self.1 += 1;
            self.2 += usize::from(inside);
        }
    }

    fn path(polys: &[Vec<[f64; 2]>]) -> Path2d {
        let mut p = Path2d::new();
        for poly in polys {
            for (i, &[x, y]) in poly.iter().enumerate() {
                if i == 0 { p.move_to(x, y) } else { p.line_to(x, y) }
            }
            p.close_path();
        }
        p
    }

    #[test]
    fn answers_as_chrome_does_on_its_table() {
        let mut centers = Vec::new();
        for y in 0..24 {
            for x in 0..40 {
                centers.push([f64::from(x) + 0.5, f64::from(y) + 0.5]);
            }
        }
        let mut grid = Vec::new();
        for y in -2..=18 {
            for x in -2..=18 {
                grid.push([f64::from(x) / 2.0, f64::from(y) / 2.0]);
            }
        }
        let tally = |t: &mut Tally, p: &Path2d, pts: &[[f64; 2]], rule| {
            for &[x, y] in pts {
                t.add(p.contains(x, y, rule));
            }
        };
        let mut rnd = Rnd(12345);
        let [mut float, mut int, mut int_eo, mut multi, mut multi_eo] = std::array::from_fn(|_| Tally::new());
        for _ in 0..150 {
            let n = 3 + rnd.below(20.0) as usize;
            let poly: Vec<[f64; 2]> = (0..n).map(|_| [rnd.next() * 40.0, rnd.next() * 24.0]).collect();
            tally(&mut float, &path(&[poly]), &centers, FillRule::NonZero);
        }
        for _ in 0..400 {
            let n = 3 + rnd.below(8.0) as usize;
            let poly: Vec<[f64; 2]> = (0..n).map(|_| [rnd.below(9.0), rnd.below(9.0)]).collect();
            let p = path(&[poly]);
            tally(&mut int, &p, &grid, FillRule::NonZero);
            tally(&mut int_eo, &p, &grid, FillRule::EvenOdd);
        }
        for _ in 0..200 {
            let count = 2 + rnd.below(2.0) as usize;
            let polys: Vec<Vec<[f64; 2]>> = (0..count)
                .map(|_| {
                    let n = 3 + rnd.below(5.0) as usize;
                    let mut pts: Vec<[f64; 2]> = (0..n).map(|_| [rnd.below(5.0) * 2.0, rnd.below(5.0) * 2.0]).collect();
                    if rnd.next() < 0.5 {
                        pts.push(pts[pts.len() - 1]);
                        pts.push(pts[0]);
                    }
                    pts
                })
                .collect();
            let p = path(&polys);
            tally(&mut multi, &p, &grid, FillRule::NonZero);
            tally(&mut multi_eo, &p, &grid, FillRule::EvenOdd);
        }
        // Chrome 150's answers (macOS arm64).
        let got = |t: &Tally| (format!("{:08x}", t.0), t.1, t.2);
        assert_eq!(got(&float), ("10e8b852".into(), 144_000, 33_131));
        assert_eq!(got(&int), ("f201d912".into(), 176_400, 23_537));
        assert_eq!(got(&int_eo), ("2690d4ce".into(), 176_400, 22_887));
        assert_eq!(got(&multi), ("bc54b696".into(), 88_200, 22_363));
        assert_eq!(got(&multi_eo), ("8aad901d".into(), 88_200, 20_640));
    }

    #[test]
    fn takes_its_arguments_as_blink_does() {
        // A non-finite coordinate drops the call; one past the float range is infinite there.
        let mut p = Path2d::new();
        p.move_to(0.0, 0.0);
        p.line_to(f64::NAN, 4.0);
        p.line_to(1e39, 0.0);
        p.line_to(4.0, 4.0);
        p.line_to(4.0, 0.0);
        assert_eq!(p.contours, vec![vec![[0.0, 0.0], [4.0, 4.0], [4.0, 0.0]]]);
        // A line with no point yet moves there first; one after closePath starts at the moveTo.
        let mut q = Path2d::new();
        q.line_to(1.0, 1.0);
        q.line_to(6.0, 1.0);
        q.close_path();
        q.line_to(6.0, 6.0);
        assert_eq!(q.contours, vec![vec![[1.0, 1.0], [1.0, 1.0], [6.0, 1.0]], vec![[1.0, 1.0], [6.0, 6.0]]]);
        assert!(!q.contains(f64::NAN, 1.0, FillRule::NonZero));
        assert!(!Path2d::new().contains(0.0, 0.0, FillRule::NonZero));
    }
}
