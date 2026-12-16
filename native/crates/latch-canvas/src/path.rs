//! The current default path, as the HTML standard keeps it (`beginPath`, `moveTo`, `lineTo`,
//! `closePath`, `arc`, `rect`). A call with a coordinate that isn't finite is ignored, as the
//! standard says.

use latch_value::math::{cos, sin, tan};
use std::f64::consts::{FRAC_PI_2, TAU};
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

impl Path {
    pub fn begin(&mut self) {
        *self = Path::default();
    }

    pub fn move_to(&mut self, x: f64, y: f64) {
        if finite(&[x, y]) {
            self.b.move_to(x as f32, y as f32);
            self.start = Some((x, y));
        }
    }

    /// With no subpath it starts one there ("ensure there is a subpath").
    pub fn line_to(&mut self, x: f64, y: f64) {
        if !finite(&[x, y]) {
            return;
        }
        if self.start.is_none() {
            return self.move_to(x, y);
        }
        self.b.line_to(x as f32, y as f32);
    }

    /// Closes the subpath; the next starts at its first point.
    pub fn close(&mut self) {
        if self.start.is_some() {
            self.b.close();
        }
    }

    /// A closed rectangle, and a new subpath at its corner.
    pub fn rect(&mut self, x: f64, y: f64, w: f64, h: f64) {
        if !finite(&[x, y, w, h]) {
            return;
        }
        self.move_to(x, y);
        self.b.line_to((x + w) as f32, y as f32);
        self.b.line_to((x + w) as f32, (y + h) as f32);
        self.b.line_to(x as f32, (y + h) as f32);
        self.b.close();
    }

    /// `arc(x, y, r, a0, a1)`, clockwise: a line from the subpath's last point to the arc's start,
    /// then the arc. The sweep is Chrome's (`AdjustEndAngle`): a whole circle from a difference of
    /// 2π or more, and when the start is past the end, the rest of the way round. A negative radius
    /// throws in the browser, which no node does; here it's ignored.
    pub fn arc(&mut self, x: f64, y: f64, r: f64, a0: f64, a1: f64) {
        if !finite(&[x, y, r, a0, a1]) || r < 0.0 {
            return;
        }
        let sweep = if a0 > a1 { TAU - (a0 - a1) % TAU } else { (a1 - a0).min(TAU) };
        let at = |t: f64| (x + r * cos(t), y + r * sin(t));
        let (sx, sy) = at(a0);
        self.line_to(sx, sy);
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
            self.b.cubic_to(c1.0 as f32, c1.1 as f32, c2.0 as f32, c2.1 as f32, x1 as f32, y1 as f32);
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

    fn bounds(p: &Path) -> Option<[f32; 4]> {
        p.to_skia().map(|p| {
            let b = p.bounds();
            [b.left(), b.top(), b.right(), b.bottom()]
        })
    }

    #[test]
    fn calls_the_standard_ignores_change_nothing() {
        let mut p = Path::default();
        p.move_to(f64::NAN, 0.0);
        p.line_to(f64::INFINITY, 2.0);
        p.arc(0.0, 0.0, -1.0, 0.0, 1.0);
        p.close();
        assert!(p.to_skia().is_none());
        p.line_to(3.0, 4.0); // no subpath: it starts one
        p.line_to(5.0, 9.0);
        assert_eq!(bounds(&p), Some([3.0, 4.0, 5.0, 9.0]));
    }

    #[test]
    fn a_start_past_the_end_goes_the_rest_of_the_way_round() {
        let mut whole = Path::default();
        whole.arc(10.0, 10.0, 5.0, TAU, 0.0);
        let b = bounds(&whole).unwrap();
        assert!((b[0] - 5.0).abs() < 1e-4 && (b[3] - 15.0).abs() < 1e-4, "{b:?}");
        let mut none = Path::default();
        none.arc(10.0, 10.0, 5.0, 1.0, 1.0);
        assert!(none.to_skia().is_none(), "no sweep: only the start point");
    }

    #[test]
    fn an_arc_past_a_whole_turn_ends_where_it_started() {
        // 0 to 3π is the whole circle, back at 0 (where a lineTo after it starts), not at π.
        let mut p = Path::default();
        p.arc(10.0, 10.0, 5.0, 0.0, 3.0 * std::f64::consts::PI);
        let end = p.b.last_point().unwrap();
        assert!((end.x - 15.0).abs() < 1e-4 && (end.y - 10.0).abs() < 1e-4, "{end:?}");
    }
}
