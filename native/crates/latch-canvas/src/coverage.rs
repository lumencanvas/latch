//! How much of each pixel a path covers, nonzero: the area inside it, from its outline flattened to
//! lines and swept along 16 scanlines a pixel row (exact across, within 1/32 of a pixel down).
//!
//! Chrome's GPU canvas anti-aliases rects and circles analytically and other paths with 4× MSAA
//! (measured on macOS; other GPUs differ again), and both come to that area: MSAA on average,
//! analytic AA nearly everywhere. tiny-skia's own anti-aliasing lands up to a quarter away, and
//! draws a stroke one pixel wide as a hairline without joins; so a path is filled here, a stroke
//! as the outline tiny-skia's stroker makes of it. Each scanline counts windings across, so where
//! the outline overlaps itself (a stroke's inner joins, a line folding back) it's covered once.

use crate::blur::Area;
use tiny_skia::{Path, PathSegment, Point};

/// How far a flattened curve may stray from the curve, in pixels.
const TOLERANCE: f32 = 0.005;
/// The most lines a curve is flattened to (a curve off across a huge area).
const MOST_LINES: f32 = 1024.0;
/// Scanlines a pixel row.
const LINES: usize = 16;

/// A line of the outline, top to bottom, and which way it winds.
struct Edge {
    top: Point,
    bottom: Point,
    dir: i32,
}

/// The coverage over `area` (rows first) of `path`, moved by `by`.
pub fn coverage(path: &Path, by: Point, area: Area) -> Vec<f32> {
    let at = |p: Point| Point::from_xy(p.x + by.x - area.x as f32, p.y + by.y - area.y as f32);
    let mut edges = Vec::new();
    let mut add = |a: Point, b: Point| {
        if a.y != b.y && a.x.is_finite() && a.y.is_finite() && b.x.is_finite() && b.y.is_finite() {
            let (top, bottom, dir) = if a.y < b.y { (a, b, 1) } else { (b, a, -1) };
            edges.push(Edge { top, bottom, dir });
        }
    };
    let (mut start, mut last) = (Point::zero(), Point::zero());
    for seg in path.segments() {
        match seg {
            PathSegment::MoveTo(p) => {
                add(last, start);
                (start, last) = (at(p), at(p));
            }
            PathSegment::LineTo(p) => {
                add(last, at(p));
                last = at(p);
            }
            PathSegment::QuadTo(c, p) => {
                let (c, p) = (at(c), at(p));
                let n = pieces(0.25 * second_difference(last, c, p));
                let mut prev = last;
                for i in 1..=n {
                    let t = i as f32 / n as f32;
                    let u = 1.0 - t;
                    let q = Point::from_xy(
                        u * u * last.x + 2.0 * u * t * c.x + t * t * p.x,
                        u * u * last.y + 2.0 * u * t * c.y + t * t * p.y,
                    );
                    add(prev, q);
                    prev = q;
                }
                last = p;
            }
            PathSegment::CubicTo(c1, c2, p) => {
                let (c1, c2, p) = (at(c1), at(c2), at(p));
                let n = pieces(0.75 * second_difference(last, c1, c2).max(second_difference(c1, c2, p)));
                let mut prev = last;
                for i in 1..=n {
                    let t = i as f32 / n as f32;
                    let u = 1.0 - t;
                    let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
                    let q = Point::from_xy(
                        a * last.x + b * c1.x + c * c2.x + d * p.x,
                        a * last.y + b * c1.y + c * c2.y + d * p.y,
                    );
                    add(prev, q);
                    prev = q;
                }
                last = p;
            }
            PathSegment::Close => {
                add(last, start);
                last = start;
            }
        }
    }
    add(last, start);
    sweep(&mut edges, area.w as usize, area.h as usize)
}

/// Each scanline's spans of nonzero winding, added to its pixels: a difference per row (a span
/// adds at its start and takes away at its end, each split between the two pixels it falls in)
/// summed across at the end.
fn sweep(edges: &mut [Edge], w: usize, h: usize) -> Vec<f32> {
    edges.sort_by(|a, b| a.top.y.total_cmp(&b.top.y));
    let weight = 1.0 / LINES as f32;
    let width = w as f32;
    let mut out = Vec::with_capacity(w * h);
    let mut cells = vec![0f32; w + 2];
    let mut next = 0;
    let mut active: Vec<usize> = Vec::new();
    let mut crossings: Vec<(f32, i32)> = Vec::new();
    for row in 0..h {
        cells.fill(0.0);
        for k in 0..LINES {
            let y = row as f32 + (k as f32 + 0.5) * weight;
            while next < edges.len() && edges[next].top.y <= y {
                active.push(next);
                next += 1;
            }
            active.retain(|&i| edges[i].bottom.y > y);
            crossings.clear();
            for &i in &active {
                let e = &edges[i];
                if e.top.y <= y {
                    let x = e.top.x + (y - e.top.y) * (e.bottom.x - e.top.x) / (e.bottom.y - e.top.y);
                    crossings.push((x, e.dir));
                }
            }
            crossings.sort_by(|a, b| a.0.total_cmp(&b.0));
            let mut winding = 0;
            for pair in crossings.windows(2) {
                winding += pair[0].1;
                if winding != 0 {
                    span(&mut cells, pair[0].0.clamp(0.0, width), pair[1].0.clamp(0.0, width), weight);
                }
            }
        }
        let mut sum = 0.0;
        for c in &cells[..w] {
            sum += c;
            out.push(sum.clamp(0.0, 1.0));
        }
    }
    out
}

/// A span from `a` to `b` across a row, `weight` deep, into the row's differences.
fn span(cells: &mut [f32], a: f32, b: f32, weight: f32) {
    if b <= a {
        return;
    }
    let (i, j) = (a.floor(), b.floor());
    let (fa, fb) = (a - i, b - j);
    let (i, j) = (i as usize, j as usize);
    cells[i] += weight * (1.0 - fa);
    cells[i + 1] += weight * fa;
    cells[j] -= weight * (1.0 - fb);
    cells[j + 1] -= weight * fb;
}

/// The larger second difference of three points (how far a curve bends), for Wang's formula.
fn second_difference(a: Point, b: Point, c: Point) -> f32 {
    let (x, y) = (a.x - 2.0 * b.x + c.x, a.y - 2.0 * b.y + c.y);
    (x * x + y * y).sqrt()
}

/// How many lines keep a curve within [`TOLERANCE`] (Wang's formula, given its bend times
/// d(d−1)/8 for degree d).
fn pieces(bend: f32) -> usize {
    (bend / TOLERANCE).sqrt().ceil().clamp(1.0, MOST_LINES) as usize
}

#[cfg(test)]
mod tests {
    use super::*;
    use tiny_skia::{PathBuilder, Rect};

    fn cover(p: &Path, w: i32, h: i32) -> Vec<f32> {
        coverage(p, Point::zero(), Area { x: 0, y: 0, w, h })
    }

    #[test]
    fn a_rect_covers_its_area_exactly() {
        let r = PathBuilder::from_rect(Rect::from_ltrb(1.25, 1.5, 3.75, 3.0).unwrap());
        let c = cover(&r, 5, 4);
        let at = |x: usize, y: usize| c[y * 5 + x];
        assert_eq!((at(1, 1), at(2, 1), at(3, 1)), (0.375, 0.5, 0.375));
        assert_eq!((at(1, 2), at(2, 2), at(3, 2), at(4, 2)), (0.75, 1.0, 0.75, 0.0));
        assert_eq!(at(2, 3), 0.0);
    }

    #[test]
    fn a_diagonal_and_what_lies_off_the_area() {
        // A triangle half of a 4×4 square, its left part off the area: each diagonal pixel half.
        let mut b = PathBuilder::new();
        b.move_to(-6.0, 0.0);
        b.line_to(4.0, 0.0);
        b.line_to(4.0, 4.0);
        b.line_to(0.0, 0.0);
        b.close();
        let c = cover(&b.finish().unwrap(), 4, 4);
        for i in 0..4 {
            assert!((c[i * 4 + i] - 0.5).abs() < 1e-5, "{c:?}");
        }
        assert_eq!((c[1], c[4]), (1.0, 0.0));
    }

    #[test]
    fn a_slanted_shape_covers_its_area() {
        // A diamond at no whole pixel, and a quad's curve: the totals of their areas.
        let (cx, cy, r) = (10.3, 9.7, 6.1);
        let mut b = PathBuilder::new();
        b.move_to(cx - r, cy);
        b.line_to(cx, cy - r);
        b.line_to(cx + r, cy);
        b.line_to(cx, cy + r);
        b.close();
        let total: f32 = cover(&b.finish().unwrap(), 20, 20).iter().sum();
        assert!((total - 2.0 * r * r).abs() < 0.01, "{total}");
        let mut b = PathBuilder::new();
        b.move_to(2.0, 10.0);
        b.quad_to(9.0, -4.0, 16.0, 10.0); // a parabola's segment: 2/3 of its box, 14 × 7
        b.close();
        let total: f32 = cover(&b.finish().unwrap(), 20, 20).iter().sum();
        assert!((total - 2.0 / 3.0 * 14.0 * 7.0).abs() < 0.05, "{total}");
    }

    #[test]
    fn opposite_windings_cancel_and_like_ones_cover_once() {
        let mut b = PathBuilder::new();
        b.push_rect(Rect::from_ltrb(0.0, 0.0, 4.0, 4.0).unwrap());
        b.push_rect(Rect::from_ltrb(1.0, 1.0, 3.0, 3.0).unwrap());
        let c = cover(&b.finish().unwrap(), 4, 4);
        assert_eq!((c[0], c[5]), (1.0, 1.0), "a rect over a rect");
        let mut b = PathBuilder::new();
        b.push_rect(Rect::from_ltrb(0.0, 0.0, 4.0, 4.0).unwrap());
        b.move_to(1.0, 1.0);
        b.line_to(1.0, 3.0);
        b.line_to(3.0, 3.0);
        b.line_to(3.0, 1.0);
        b.close();
        let c = cover(&b.finish().unwrap(), 4, 4);
        assert_eq!((c[0], c[5]), (1.0, 0.0), "wound the other way: a hole");
    }

    #[test]
    fn a_stroke_folding_back_covers_once() {
        // Two 1-pixel bands overlapping in x by half a pixel: their union, not their sum.
        let mut b = PathBuilder::new();
        b.push_rect(Rect::from_ltrb(1.2, 0.0, 2.2, 2.0).unwrap());
        b.push_rect(Rect::from_ltrb(1.7, 0.0, 2.7, 2.0).unwrap());
        let c = cover(&b.finish().unwrap(), 4, 2);
        assert!((c[1] - 0.8).abs() < 1e-5 && (c[2] - 0.7).abs() < 1e-5, "{c:?}");
    }
}
