//! three's 2D paths for text (src/extras/core/ShapePath.js, Path.js, CurvePath.js, the line and
//! Bézier curves): a glyph's outline as paths, their points, and `toShapes`' outers and holes.

use latch_value::number::{js_max, js_min};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct V2 {
    pub x: f64,
    pub y: f64,
}

/// One curve of a path.
#[derive(Clone, Copy, Debug)]
enum Curve {
    Line(V2, V2),
    Quad(V2, V2, V2),
}

/// `QuadraticBezier(t, p0, p1, p2)` (Interpolations.js).
fn quadratic(t: f64, p0: f64, p1: f64, p2: f64) -> f64 {
    let k = 1.0 - t;
    k * k * p0 + 2.0 * (1.0 - t) * t * p1 + t * t * p2
}

impl Curve {
    fn point(&self, t: f64) -> V2 {
        match *self {
            // `LineCurve.getPoint`: v2 at 1, else (v2 − v1)·t + v1.
            Curve::Line(v1, v2) => {
                if t == 1.0 {
                    v2
                } else {
                    V2 { x: (v2.x - v1.x) * t + v1.x, y: (v2.y - v1.y) * t + v1.y }
                }
            }
            Curve::Quad(v0, v1, v2) => V2 { x: quadratic(t, v0.x, v1.x, v2.x), y: quadratic(t, v0.y, v1.y, v2.y) },
        }
    }

    /// `Curve.getPoints(divisions)`: `getPoint(d / divisions)` for d in 0..=divisions.
    fn points(&self, divisions: f64) -> Vec<V2> {
        let mut out = Vec::new();
        let mut d = 0.0;
        while d <= divisions {
            out.push(self.point(d / divisions));
            d += 1.0;
        }
        out
    }
}

/// A `Path`: its curves, and where the pen is.
#[derive(Clone, Debug, Default)]
pub struct Path {
    curves: Vec<Curve>,
    current: V2,
}

impl Path {
    fn at(&self) -> V2 {
        self.current
    }

    fn move_to(&mut self, x: f64, y: f64) {
        self.current = V2 { x, y };
    }

    fn line_to(&mut self, x: f64, y: f64) {
        self.curves.push(Curve::Line(self.at(), V2 { x, y }));
        self.current = V2 { x, y };
    }

    fn quadratic_curve_to(&mut self, cpx: f64, cpy: f64, x: f64, y: f64) {
        self.curves.push(Curve::Quad(self.at(), V2 { x: cpx, y: cpy }, V2 { x, y }));
        self.current = V2 { x, y };
    }

    /// `CurvePath.getPoints(divisions)`: each curve's points (a line's two), no point twice in a
    /// row; not closed (`autoClose` is off).
    pub fn points(&self, divisions: f64) -> Vec<V2> {
        let mut out: Vec<V2> = Vec::new();
        for c in &self.curves {
            let resolution = if matches!(c, Curve::Line(..)) { 1.0 } else { divisions };
            for p in c.points(resolution) {
                // `last.equals(point)`.
                if out.last().is_some_and(|l| l.x == p.x && l.y == p.y) {
                    continue;
                }
                out.push(p);
            }
        }
        out
    }
}

/// A `Shape`: an outline and its holes.
#[derive(Clone, Debug)]
pub struct Shape {
    pub outline: Path,
    pub holes: Vec<Path>,
}

impl Shape {
    /// `extractPoints(divisions)`.
    pub fn extract_points(&self, divisions: f64) -> (Vec<V2>, Vec<Vec<V2>>) {
        (self.outline.points(divisions), self.holes.iter().map(|h| h.points(divisions)).collect())
    }
}

/// A `ShapePath`: a glyph's subpaths, one per `moveTo`.
#[derive(Default, Debug)]
pub struct ShapePath {
    sub_paths: Vec<Path>,
}

/// What a typeface glyph's outline asks of the pen (`glyph.o`: m, l, q, b and their points).
#[derive(Clone, Copy, Debug)]
pub enum Pen {
    Move(f64, f64),
    Line(f64, f64),
    /// End point, then control point, as the outline lists them. (TrueType outlines have no
    /// cubics, and CFF ones aren't read here.)
    Quad(f64, f64, f64, f64),
}

impl ShapePath {
    /// `createPath` of FontLoader.js: the outline's coordinates scaled and offset.
    pub fn from_outline(outline: &[Pen], scale: f64, ox: f64, oy: f64) -> ShapePath {
        let mut sp = ShapePath::default();
        let (sx, sy) = (|v: f64| v * scale + ox, |v: f64| v * scale + oy);
        for &pen in outline {
            match pen {
                Pen::Move(x, y) => {
                    let mut p = Path::default();
                    p.move_to(sx(x), sy(y));
                    sp.sub_paths.push(p);
                }
                // Before a move there's no current path: `null.lineTo` throws in the app; an
                // outline from a font always starts with one.
                Pen::Line(x, y) => {
                    if let Some(p) = sp.sub_paths.last_mut() {
                        p.line_to(sx(x), sy(y));
                    }
                }
                Pen::Quad(x, y, cx, cy) => {
                    if let Some(p) = sp.sub_paths.last_mut() {
                        p.quadratic_curve_to(sx(cx), sy(cy), sx(x), sy(y));
                    }
                }
            }
        }
        sp
    }

    /// `toShapes()` (nonzero fill): subpaths by area, largest first; each inside the smallest
    /// earlier one whose box and polygon hold its interior point; outers and holes from the
    /// winding.
    pub fn to_shapes(&self) -> Vec<Shape> {
        struct Entry {
            sub: usize,
            points: Vec<V2>,
            bbox: [f64; 4],
            interior: V2,
            abs_area: f64,
            winding: i64,
            container: Option<usize>,
            exclude: bool,
            role: Option<bool>, // Some(true) = outer, Some(false) = hole
        }
        let mut found: Vec<Entry> = Vec::new();
        for (sub, path) in self.sub_paths.iter().enumerate() {
            let points = path.points(12.0);
            if points.len() < 3 {
                continue;
            }
            let a = area(&points);
            if a == 0.0 {
                continue;
            }
            // `Box2.expandByPoint` from empty (+∞, −∞).
            let mut bbox = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
            for p in &points {
                bbox = [js_min(bbox[0], p.x), js_min(bbox[1], p.y), js_max(bbox[2], p.x), js_max(bbox[3], p.y)];
            }
            let interior = interior_point(&points, &bbox);
            found.push(Entry {
                sub,
                points,
                bbox,
                interior,
                abs_area: a.abs(),
                winding: if a < 0.0 { -1 } else { 1 },
                container: None,
                exclude: false,
                role: None,
            });
        }
        // `entries.sort((a, b) => b.absArea - a.absArea)`, as V8 sorts.
        let mut order: Vec<usize> = (0..found.len()).collect();
        latch_value::sort::sort_by(&mut order, |&a, &b| found[b].abs_area - found[a].abs_area);
        let mut slots: Vec<Option<Entry>> = found.into_iter().map(Some).collect();
        let mut entries: Vec<Entry> = order.iter().map(|&i| slots[i].take().expect("each once")).collect();
        let inside = |w: i64| w != 0;
        for i in 0..entries.len() {
            let mut container_winding = 0;
            for j in (0..i).rev() {
                let c = &entries[j];
                let e = &entries[i];
                let holds = c.bbox[0] <= e.bbox[0]
                    && e.bbox[2] <= c.bbox[2]
                    && c.bbox[1] <= e.bbox[1]
                    && e.bbox[3] <= c.bbox[3];
                if !holds || !point_in_polygon(e.interior, &c.points) {
                    continue;
                }
                let container = if c.exclude { c.container } else { Some(j) };
                container_winding = c.winding;
                let e = &mut entries[i];
                e.container = container;
                e.winding += container_winding;
                break;
            }
            if inside(entries[i].winding) == inside(container_winding) {
                entries[i].exclude = true;
            }
        }
        for i in 0..entries.len() {
            if entries[i].exclude {
                continue;
            }
            let outer = match entries[i].container {
                None => true,
                Some(c) => entries[c].role == Some(false),
            };
            entries[i].role = Some(outer);
        }
        let mut shapes: Vec<Shape> = Vec::new();
        let mut shape_of: Vec<Option<usize>> = vec![None; entries.len()];
        for (i, e) in entries.iter().enumerate() {
            if e.exclude || e.role != Some(true) {
                continue;
            }
            shape_of[i] = Some(shapes.len());
            shapes.push(Shape { outline: self.sub_paths[e.sub].clone(), holes: Vec::new() });
        }
        for e in entries.iter() {
            if e.exclude || e.role != Some(false) {
                continue;
            }
            let Some(s) = e.container.and_then(|c| shape_of[c]) else { continue };
            shapes[s].holes.push(self.sub_paths[e.sub].clone());
        }
        shapes
    }
}

/// `pointInPolygon(p, polygon)` of `toShapes`: even-odd crossings.
fn point_in_polygon(p: V2, polygon: &[V2]) -> bool {
    let mut inside = false;
    let n = polygon.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let (a, b) = (polygon[i], polygon[j]);
        if ((a.y > p.y) != (b.y > p.y)) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// `getInteriorPoint(polygon, boundingBox)`: the box's centre if inside, else the middle of the
/// first two crossings of the centre's row.
fn interior_point(polygon: &[V2], bbox: &[f64; 4]) -> V2 {
    // `Box2.getCenter`: (0, 0) for an empty box.
    let empty = bbox[2] < bbox[0] || bbox[3] < bbox[1];
    let mut point =
        if empty { V2 { x: 0.0, y: 0.0 } } else { V2 { x: (bbox[0] + bbox[2]) * 0.5, y: (bbox[1] + bbox[3]) * 0.5 } };
    if point_in_polygon(point, polygon) {
        return point;
    }
    let y = point.y;
    let mut intercepts: Vec<f64> = Vec::new();
    let n = polygon.len();
    for i in 0..n {
        let (a, b) = (polygon[i], polygon[(i + 1) % n]);
        if (a.y > y) != (b.y > y) {
            intercepts.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y));
        }
    }
    if intercepts.len() > 1 {
        latch_value::sort::sort_by(&mut intercepts, |a, b| a - b);
        point.x = (intercepts[0] + intercepts[1]) / 2.0;
    }
    point
}

/// `ShapeUtils.area(contour)`.
pub fn area(contour: &[V2]) -> f64 {
    let n = contour.len();
    let mut a = 0.0;
    let mut p = n.wrapping_sub(1);
    for q in 0..n {
        a += contour[p].x * contour[q].y - contour[q].x * contour[p].y;
        p = q;
    }
    a * 0.5
}

/// `ShapeUtils.isClockWise(pts)`.
pub fn is_clockwise(pts: &[V2]) -> bool {
    area(pts) < 0.0
}
