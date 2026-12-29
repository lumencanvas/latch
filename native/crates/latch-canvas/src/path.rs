//! The current default path, as the HTML standard keeps it (`beginPath`, `moveTo`, `lineTo`,
//! `closePath`, `arc`, `rect`). A call with a coordinate that isn't finite is ignored, as the
//! standard says. Points go in through the transform current when they're added (`scale`, the
//! only one the nodes use), so the path is kept on the canvas's pixels; under a transform that
//! can't be inverted (a factor of 0) Chrome ignores the call.

use latch_value::math::{cos, sin, tan};
use std::f64::consts::{FRAC_PI_2, PI, TAU};
use tiny_skia::PathBuilder;

#[derive(Default)]
pub struct Path {
    b: PathBuilder,
    /// The current subpath's first point (`None`: there's no subpath yet).
    start: Option<(f64, f64)>,
}

fn finite(v: &[f64]) -> bool {
    v.iter().all(|x| x.is_finite())
}

/// The current transform: a scale, `(x, y)`, each factor finite.
pub type Scale = (f64, f64);

fn invertible((sx, sy): Scale) -> bool {
    sx != 0.0 && sy != 0.0
}

fn map((sx, sy): Scale, x: f64, y: f64) -> (f32, f32) {
    ((x * sx) as f32, (y * sy) as f32)
}

impl Path {
    pub fn begin(&mut self) {
        *self = Path::default();
    }

    pub fn move_to(&mut self, x: f64, y: f64, t: Scale) {
        if finite(&[x, y]) && invertible(t) {
            let (x, y) = map(t, x, y);
            self.b.move_to(x, y);
            self.start = Some((f64::from(x), f64::from(y)));
        }
    }

    /// With no subpath it starts one there ("ensure there is a subpath").
    pub fn line_to(&mut self, x: f64, y: f64, t: Scale) {
        if !finite(&[x, y]) || !invertible(t) {
            return;
        }
        if self.start.is_none() {
            return self.move_to(x, y, t);
        }
        let (x, y) = map(t, x, y);
        self.b.line_to(x, y);
    }

    /// Closes the subpath; the next starts at its first point.
    pub fn close(&mut self) {
        if self.start.is_some() {
            self.b.close();
        }
    }

    /// A closed rectangle, and a new subpath at its corner.
    pub fn rect(&mut self, x: f64, y: f64, w: f64, h: f64, t: Scale) {
        if !finite(&[x, y, w, h]) || !invertible(t) {
            return;
        }
        self.move_to(x, y, t);
        for (cx, cy) in [(x + w, y), (x + w, y + h), (x, y + h)] {
            let (cx, cy) = map(t, cx, cy);
            self.b.line_to(cx, cy);
        }
        self.b.close();
    }

    /// `roundRect(x, y, w, h, r)` with one radius, as the HTML standard draws it: a negative side
    /// reaching the other way, the radius scaled down to fit both sides, the corners' arcs
    /// clockwise from the top edge, closed, and a new subpath at `(x, y)`. A negative radius
    /// throws in the browser, which no node gives (they clamp it); here it's ignored.
    pub fn round_rect(&mut self, x: f64, y: f64, w: f64, h: f64, r: f64, t: Scale) {
        if !finite(&[x, y, w, h, r]) || r < 0.0 || !invertible(t) {
            return;
        }
        let (x0, w) = if w < 0.0 { (x + w, -w) } else { (x, w) };
        let (y0, h) = if h < 0.0 { (y + h, -h) } else { (y, h) };
        let r = if r > 0.0 { r * (w / (2.0 * r)).min(h / (2.0 * r)).min(1.0) } else { 0.0 };
        let (x1, y1) = (x0 + w, y0 + h);
        self.move_to(x0 + r, y0, t);
        self.line_to(x1 - r, y0, t);
        self.arc(x1 - r, y0 + r, r, -FRAC_PI_2, 0.0, t);
        self.line_to(x1, y1 - r, t);
        self.arc(x1 - r, y1 - r, r, 0.0, FRAC_PI_2, t);
        self.line_to(x0 + r, y1, t);
        self.arc(x0 + r, y1 - r, r, FRAC_PI_2, PI, t);
        self.line_to(x0, y0 + r, t);
        self.arc(x0 + r, y0 + r, r, PI, PI + FRAC_PI_2, t);
        self.close();
        self.move_to(x, y, t);
    }

    /// `arc(x, y, r, a0, a1)`, clockwise: a line from the subpath's last point to the arc's start,
    /// then the arc. The sweep is Chrome's (`AdjustEndAngle`): a whole circle from a difference of
    /// 2π or more, and when the start is past the end, the rest of the way round. A negative radius
    /// throws in the browser, which no node does; here it's ignored.
    pub fn arc(&mut self, x: f64, y: f64, r: f64, a0: f64, a1: f64, t: Scale) {
        if !finite(&[x, y, r, a0, a1]) || r < 0.0 || !invertible(t) {
            return;
        }
        let sweep = if a0 > a1 { TAU - (a0 - a1) % TAU } else { (a1 - a0).min(TAU) };
        let at = |t: f64| (x + r * cos(t), y + r * sin(t));
        let (sx, sy) = at(a0);
        self.line_to(sx, sy, t);
        if r == 0.0 || sweep == 0.0 {
            return;
        }
        // Cubic Béziers of at most a quarter turn each: within 0.03% of the radius of the circle.
        let n = (sweep / FRAC_PI_2).ceil().max(1.0);
        let step = sweep / n;
        let k = 4.0 / 3.0 * tan(step / 4.0) * r;
        for i in 0..n as usize {
            let (t0, t1) = (a0 + step * i as f64, a0 + step * (i + 1) as f64);
            let ((x0, y0), (x1, y1)) = (at(t0), at(t1));
            let c1 = (x0 - k * sin(t0), y0 + k * cos(t0));
            let c2 = (x1 + k * sin(t1), y1 - k * cos(t1));
            // A scale is affine: the curve's control points map to the scaled curve's.
            let ((c1x, c1y), (c2x, c2y), (ex, ey)) = (map(t, c1.0, c1.1), map(t, c2.0, c2.1), map(t, x1, y1));
            self.b.cubic_to(c1x, c1y, c2x, c2y, ex, ey);
        }
    }

    /// The path to fill or stroke (`None` when it has nothing to draw).
    pub fn to_skia(&self) -> Option<tiny_skia::Path> {
        self.b.clone().finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The identity, for a path built untransformed.
    const IDENTITY: Scale = (1.0, 1.0);

    fn bounds(p: &Path) -> Option<[f32; 4]> {
        p.to_skia().map(|p| {
            let b = p.bounds();
            [b.left(), b.top(), b.right(), b.bottom()]
        })
    }

    #[test]
    fn calls_the_standard_ignores_change_nothing() {
        let mut p = Path::default();
        p.move_to(f64::NAN, 0.0, IDENTITY);
        p.line_to(f64::INFINITY, 2.0, IDENTITY);
        p.arc(0.0, 0.0, -1.0, 0.0, 1.0, IDENTITY);
        p.close();
        assert!(p.to_skia().is_none());
        p.line_to(3.0, 4.0, IDENTITY); // no subpath: it starts one
        p.line_to(5.0, 9.0, IDENTITY);
        assert_eq!(bounds(&p), Some([3.0, 4.0, 5.0, 9.0]));
    }

    #[test]
    fn a_start_past_the_end_goes_the_rest_of_the_way_round() {
        let mut whole = Path::default();
        whole.arc(10.0, 10.0, 5.0, TAU, 0.0, IDENTITY);
        let b = bounds(&whole).unwrap();
        assert!((b[0] - 5.0).abs() < 1e-4 && (b[3] - 15.0).abs() < 1e-4, "{b:?}");
        let mut none = Path::default();
        none.arc(10.0, 10.0, 5.0, 1.0, 1.0, IDENTITY);
        assert!(none.to_skia().is_none(), "no sweep: only the start point");
    }

    #[test]
    fn an_arc_past_a_whole_turn_ends_where_it_started() {
        // 0 to 3π is the whole circle, back at 0 (where a lineTo after it starts), not at π.
        let mut p = Path::default();
        p.arc(10.0, 10.0, 5.0, 0.0, 3.0 * std::f64::consts::PI, IDENTITY);
        let end = p.b.last_point().unwrap();
        assert!((end.x - 15.0).abs() < 1e-4 && (end.y - 10.0).abs() < 1e-4, "{end:?}");
    }
}
