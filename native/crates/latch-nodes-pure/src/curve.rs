//! Curves for the `curve` control: src/renderer/utils/curve.ts. Points `[x, y]` in 0–1, sorted
//! by x, from x = 0 to x = 1, read by linear interpolation.

use latch_value::Value;
use latch_value::number::to_number;

pub type Point = (f64, f64);

/// `v < 0 ? 0 : v > 1 ? 1 : v`: -0 and NaN pass through, as with `f64::clamp`.
fn clamp01(v: f64) -> f64 {
    v.clamp(0.0, 1.0)
}

/// `normalizeCurve`: any saved value as a valid curve (bad points dropped, ends pinned to x = 0
/// and x = 1); fewer than two points give the straight line.
pub fn normalize(raw: &Value) -> Vec<Point> {
    let mut pts: Vec<Point> = match raw {
        Value::Array(items) => items
            .iter()
            .filter_map(|p| match p {
                Value::Array(xy) if xy.len() >= 2 => Some((to_number(&xy[0]), to_number(&xy[1]))),
                _ => None,
            })
            .filter(|(x, y)| x.is_finite() && y.is_finite())
            .map(|(x, y)| (clamp01(x), clamp01(y)))
            .collect(),
        _ => Vec::new(),
    };
    // `sort((a, b) => a[0] - b[0])`: stable, and every x is finite.
    pts.sort_by(|a, b| a.0.partial_cmp(&b.0).expect("finite"));
    if pts.len() < 2 {
        return vec![(0.0, 0.0), (1.0, 1.0)];
    }
    pts[0].0 = 0.0;
    let last = pts.len() - 1;
    pts[last].0 = 1.0;
    pts
}

/// `evaluateCurve`: the curve's value at x (clamped to 0–1).
pub fn evaluate(points: &[Point], x: f64) -> f64 {
    if points.is_empty() {
        return clamp01(x);
    }
    let t = clamp01(x);
    if t <= points[0].0 {
        return points[0].1;
    }
    for i in 1..points.len() {
        let (x1, y1) = points[i];
        if t <= x1 {
            let (x0, y0) = points[i - 1];
            return if x1 == x0 { y1 } else { y0 + ((t - x0) / (x1 - x0)) * (y1 - y0) };
        }
    }
    points[points.len() - 1].1
}
