//! three r187's `TubeGeometry` round the curve Line 3D gives it (`curveOf` in
//! registry/3d/line-3d/node.ts): a centripetal `CatmullRomCurve3` when Smooth, else a `CurvePath`
//! of `LineCurve3`s (closed by a last one back to the start). `Curve`'s arc lengths (200
//! divisions), its `u` to `t` mapping, tangents by finite difference and `computeFrenetFrames`,
//! operation for operation (`src/extras/core/Curve.js`, `CurvePath.js`, `curves/`,
//! `geometries/TubeGeometry.js`), so the buffers come out as three's within the trig's ulps.

use super::math::{V3, cross, length, normalize};
use latch_value::math::{acos, cos, pow, sin};

/// `CubicPoly`, as `CatmullRomCurve3` uses it.
#[derive(Clone, Copy)]
struct Cubic([f64; 4]);

impl Cubic {
    /// `init(x0, x1, t0, t1)`.
    fn new(x0: f64, x1: f64, t0: f64, t1: f64) -> Self {
        Cubic([x0, t0, -3.0 * x0 + 3.0 * x1 - 2.0 * t0 - t1, 2.0 * x0 - 2.0 * x1 + t0 + t1])
    }

    /// `initNonuniformCatmullRom`.
    fn nonuniform(x: [f64; 4], dt0: f64, dt1: f64, dt2: f64) -> Self {
        let [x0, x1, x2, x3] = x;
        let mut t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
        let mut t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
        t1 *= dt1;
        t2 *= dt1;
        Cubic::new(x1, x2, t1, t2)
    }

    /// `calc(t)`.
    fn calc(self, t: f64) -> f64 {
        let t2 = t * t;
        let t3 = t2 * t;
        let [c0, c1, c2, c3] = self.0;
        c0 + c1 * t + c2 * t2 + c3 * t3
    }
}

/// `Vector3.distanceToSquared`.
fn dist2(a: V3, b: V3) -> f64 {
    let (dx, dy, dz) = (a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    dx * dx + dy * dy + dz * dz
}

/// `tmp.subVectors(a, b).add(a)`: the point past `a`, away from `b`.
fn past(a: V3, b: V3) -> V3 {
    [a[0] - b[0] + a[0], a[1] - b[1] + a[1], a[2] - b[2] + a[2]]
}

/// `new CatmullRomCurve3(points, closed)` (centripetal)`.getPoint(t)`. `points` has at least two.
pub fn catmull_rom(points: &[V3], closed: bool, t: f64) -> V3 {
    let l = points.len();
    let lf = l as f64;
    let p = (lf - if closed { 0.0 } else { 1.0 }) * t;
    let mut int_point = p.floor();
    let mut weight = p - int_point;
    if closed {
        int_point += if int_point > 0.0 { 0.0 } else { ((int_point.abs() / lf).floor() + 1.0) * lf };
    } else if weight == 0.0 && int_point == lf - 1.0 {
        int_point = lf - 2.0;
        weight = 1.0;
    }
    // Whole and not negative from here.
    let i = int_point as usize;
    let p0 = if closed || i > 0 { points[(i + l - 1) % l] } else { past(points[0], points[1]) };
    let p1 = points[i % l];
    let p2 = points[(i + 1) % l];
    let p3 = if closed || i + 2 < l { points[(i + 2) % l] } else { past(points[l - 1], points[l - 2]) };
    let mut dt0 = pow(dist2(p0, p1), 0.25);
    let mut dt1 = pow(dist2(p1, p2), 0.25);
    let mut dt2 = pow(dist2(p2, p3), 0.25);
    // Repeated points.
    if dt1 < 1e-4 {
        dt1 = 1.0;
    }
    if dt0 < 1e-4 {
        dt0 = dt1;
    }
    if dt2 < 1e-4 {
        dt2 = dt1;
    }
    std::array::from_fn(|k| Cubic::nonuniform([p0[k], p1[k], p2[k], p3[k]], dt0, dt1, dt2).calc(weight))
}

/// `Curve.arcLengthDivisions`.
const DIVISIONS: usize = 200;

/// `LineCurve3(v1, v2).getPoint(t)` (`getPointAt` is the same).
fn line_point(v1: V3, v2: V3, t: f64) -> V3 {
    if t == 1.0 { v2 } else { std::array::from_fn(|k| (v2[k] - v1[k]) * t + v1[k]) }
}

/// `Curve.getLengths()` over any `getPoint`: the running sums of 200 chords.
fn lengths_of(point: impl Fn(f64) -> V3) -> Vec<f64> {
    let mut cache = Vec::with_capacity(DIVISIONS + 1);
    let mut last = point(0.0);
    let mut sum = 0.0;
    cache.push(0.0);
    for p in 1..=DIVISIONS {
        let current = point(p as f64 / DIVISIONS as f64);
        sum += dist2(current, last).sqrt();
        cache.push(sum);
        last = current;
    }
    cache
}

/// The curve a tube follows.
pub enum Curve {
    /// `new CatmullRomCurve3(points, closed)`.
    CatmullRom { points: Vec<V3>, closed: bool },
    /// A `CurvePath` of `LineCurve3`s: each with its own length (`getLength`: its 200 chords),
    /// and their running sums (`getCurveLengths`).
    Path { segments: Vec<(V3, V3)>, lens: Vec<f64>, sums: Vec<f64> },
}

impl Curve {
    /// `curveOf(points, smooth, closed)`. `points` has at least two.
    pub fn of(points: &[V3], smooth: bool, closed: bool) -> Curve {
        if smooth {
            return Curve::CatmullRom { points: points.to_vec(), closed };
        }
        let mut pts = points.to_vec();
        if closed {
            pts.push(points[0]);
        }
        let segments: Vec<(V3, V3)> = pts.windows(2).map(|w| (w[0], w[1])).collect();
        let lens: Vec<f64> = segments.iter().map(|&(a, b)| lengths_of(|t| line_point(a, b, t))[DIVISIONS]).collect();
        let sums = lens
            .iter()
            .scan(0.0, |total, len| {
                *total += len;
                Some(*total)
            })
            .collect();
        Curve::Path { segments, lens, sums }
    }

    /// `getPoint(t)`.
    pub fn point(&self, t: f64) -> V3 {
        match self {
            Curve::CatmullRom { points, closed } => catmull_rom(points, *closed, t),
            Curve::Path { segments, lens, sums } => {
                let d = t * sums[sums.len() - 1];
                for (i, &sum) in sums.iter().enumerate() {
                    if sum >= d {
                        let (a, b) = segments[i];
                        let u = if lens[i] == 0.0 { 0.0 } else { 1.0 - (sum - d) / lens[i] };
                        return line_point(a, b, u);
                    }
                }
                // (three returns null: past the end only by rounding)
                segments[segments.len() - 1].1
            }
        }
    }

    /// `getLengths()` (`Curve`'s, a `CurvePath`'s too: it doesn't override it).
    pub fn lengths(&self) -> Vec<f64> {
        lengths_of(|t| self.point(t))
    }

    /// `getUtoTmapping(u)`.
    fn u_to_t(arc: &[f64], u: f64) -> f64 {
        let il = arc.len();
        let target = u * arc[il - 1];
        let (mut low, mut high) = (0i64, il as i64 - 1);
        while low <= high {
            let i = (low as f64 + (high - low) as f64 / 2.0).floor() as i64;
            let comparison = arc[i as usize] - target;
            if comparison < 0.0 {
                low = i + 1;
            } else if comparison > 0.0 {
                high = i - 1;
            } else {
                high = i;
                break;
            }
        }
        let i = high.max(0) as usize;
        if arc[i] == target {
            return i as f64 / (il - 1) as f64;
        }
        let before = arc[i];
        let after = arc[(i + 1).min(il - 1)];
        let fraction = (target - before) / (after - before);
        (i as f64 + fraction) / (il - 1) as f64
    }

    /// `getPointAt(u)`, given [`Curve::lengths`].
    pub fn point_at(&self, arc: &[f64], u: f64) -> V3 {
        self.point(Self::u_to_t(arc, u))
    }

    /// `getTangentAt(u)`: `getTangent`'s finite difference at the mapped `t`.
    fn tangent_at(&self, arc: &[f64], u: f64) -> V3 {
        let t = Self::u_to_t(arc, u);
        let (t1, t2) = ((t - 0.0001).max(0.0), (t + 0.0001).min(1.0));
        let (p1, p2) = (self.point(t1), self.point(t2));
        normalize([p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]])
    }

    /// `computeFrenetFrames(segments, closed)`: tangents, normals and binormals.
    pub fn frenet_frames(&self, arc: &[f64], segments: usize, closed: bool) -> [Vec<V3>; 3] {
        let tangents: Vec<V3> = (0..=segments).map(|i| self.tangent_at(arc, i as f64 / segments as f64)).collect();
        let t0 = tangents[0];
        let mut min = f64::MAX;
        let mut normal = [0.0; 3];
        let (tx, ty, tz) = (t0[0].abs(), t0[1].abs(), t0[2].abs());
        if tx <= min {
            min = tx;
            normal = [1.0, 0.0, 0.0];
        }
        if ty <= min {
            min = ty;
            normal = [0.0, 1.0, 0.0];
        }
        if tz <= min {
            normal = [0.0, 0.0, 1.0];
        }
        let mut vec = normalize(cross(t0, normal));
        let mut normals = vec![cross(t0, vec)];
        let mut binormals = vec![cross(t0, normals[0])];
        for i in 1..=segments {
            let mut n = normals[i - 1];
            vec = cross(tangents[i - 1], tangents[i]);
            if length(vec) > f64::EPSILON {
                vec = normalize(vec);
                let theta = acos(dot(tangents[i - 1], tangents[i]).clamp(-1.0, 1.0));
                n = rotate(n, vec, theta);
            }
            normals.push(n);
            binormals.push(cross(tangents[i], n));
        }
        if closed {
            let mut theta = acos(dot(normals[0], normals[segments]).clamp(-1.0, 1.0)) / segments as f64;
            if dot(tangents[0], cross(normals[0], normals[segments])) > 0.0 {
                theta = -theta;
            }
            for i in 1..=segments {
                normals[i] = rotate(normals[i], tangents[i], theta * i as f64);
                binormals[i] = cross(tangents[i], normals[i]);
            }
        }
        [tangents, normals, binormals]
    }
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// `v.applyMatrix4(new Matrix4().makeRotationAxis(axis, angle))` (its `w` is 1).
fn rotate(v: V3, axis: V3, angle: f64) -> V3 {
    let (c, s) = (cos(angle), sin(angle));
    let t = 1.0 - c;
    let [x, y, z] = axis;
    let (tx, ty) = (t * x, t * y);
    // Column-major, as `set` stores its row-major arguments.
    let e = [
        tx * x + c,
        tx * y + s * z,
        tx * z - s * y,
        0.0,
        tx * y - s * z,
        ty * y + c,
        ty * z + s * x,
        0.0,
        tx * z + s * y,
        ty * z - s * x,
        t * z * z + c,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
    ];
    let [vx, vy, vz] = v;
    let w = 1.0 / (e[3] * vx + e[7] * vy + e[11] * vz + e[15]);
    [
        (e[0] * vx + e[4] * vy + e[8] * vz + e[12]) * w,
        (e[1] * vx + e[5] * vy + e[9] * vz + e[13]) * w,
        (e[2] * vx + e[6] * vy + e[10] * vz + e[14]) * w,
    ]
}

/// A tube's buffers, as `TubeGeometry` fills them.
pub struct Tube {
    pub position: Vec<f32>,
    pub normal: Vec<f32>,
    pub uv: Vec<f32>,
    pub index: Vec<u32>,
}

/// `new TubeGeometry(curve, tubularSegments, radius, radialSegments, closed)`.
pub fn tube(curve: &Curve, tubular: usize, radius: f64, radial: usize, closed: bool) -> Tube {
    let tubular = tubular.max(1);
    let radial = radial.max(1);
    let arc = curve.lengths();
    let [_, normals, binormals] = curve.frenet_frames(&arc, tubular, closed);
    let mut out = Tube { position: Vec::new(), normal: Vec::new(), uv: Vec::new(), index: Vec::new() };
    let mut segment = |i: usize| {
        let p = curve.point_at(&arc, i as f64 / tubular as f64);
        let (n, b) = (normals[i], binormals[i]);
        for j in 0..=radial {
            let v = j as f64 / radial as f64 * std::f64::consts::PI * 2.0;
            let (s, c) = (sin(v), -cos(v));
            let normal = normalize([c * n[0] + s * b[0], c * n[1] + s * b[1], c * n[2] + s * b[2]]);
            out.normal.extend(normal.map(|x| x as f32));
            out.position.extend((0..3).map(|k| (p[k] + radius * normal[k]) as f32));
        }
    };
    for i in 0..tubular {
        segment(i);
    }
    segment(if closed { 0 } else { tubular });
    for i in 0..=tubular {
        for j in 0..=radial {
            out.uv.push((i as f64 / tubular as f64) as f32);
            out.uv.push((j as f64 / radial as f64) as f32);
        }
    }
    for j in 1..=tubular {
        for i in 1..=radial {
            let a = (radial + 1) * (j - 1) + (i - 1);
            let b = (radial + 1) * j + (i - 1);
            let c = (radial + 1) * j + i;
            let d = (radial + 1) * (j - 1) + i;
            out.index.extend([a, b, d, b, c, d].map(|x| x as u32));
        }
    }
    out
}

/// A store `TubeGeometry` (Line 3D's), built: its `curve` (points, smooth, closed) and three's
/// parameters. `None` without at least two points.
pub fn of_item(item: &super::Item) -> Option<Tube> {
    use latch_value::Value;
    use latch_value::number::to_number;
    let curve = match item.get("curve") {
        Value::Object(c) => c,
        _ => return None,
    };
    let points: Vec<V3> = match curve.get("points") {
        Some(Value::Array(ps)) => ps
            .iter()
            .filter_map(|p| match p {
                Value::Array(xyz) if xyz.len() == 3 => Some([0, 1, 2].map(|k| to_number(&xyz[k]))),
                _ => None,
            })
            .collect(),
        _ => return None,
    };
    if points.len() < 2 {
        return None;
    }
    let flag = |v: Option<&Value>| matches!(v, Some(Value::Bool(true)));
    let p = item.get("parameters");
    let param = |k: &str, d: f64| match &p {
        Value::Object(m) => m.get(k).map(to_number).filter(|x| x.is_finite()).unwrap_or(d),
        _ => d,
    };
    let closed = matches!(&p, Value::Object(m) if flag(m.get("closed")));
    let c = Curve::of(&points, flag(curve.get("smooth")), flag(curve.get("closed")));
    Some(tube(
        &c,
        param("tubularSegments", 64.0) as usize,
        param("radius", 1.0),
        param("radialSegments", 8.0) as usize,
        closed,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// f32 ulps apart.
    fn ulps(a: f32, b: f32) -> u32 {
        if a == b {
            return 0;
        }
        let key = |x: f32| {
            let i = x.to_bits() as i32;
            if i < 0 { i32::MIN - i } else { i }
        };
        key(a).abs_diff(key(b))
    }

    /// three r187's own buffers (`tube_r187.json`, written by three in Node from Line 3D's
    /// `curveOf`): each of the four curves, smooth or straight, open or closed.
    #[test]
    fn matches_three() {
        let v: serde_json::Value = serde_json::from_str(include_str!("tube_r187.json")).unwrap();
        let points: Vec<V3> =
            v["points"].as_array().unwrap().iter().map(|p| [0, 1, 2].map(|k| p[k].as_f64().unwrap())).collect();
        let mut worst = 0;
        for c in v["cases"].as_array().unwrap() {
            let (smooth, closed) = (c["smooth"].as_bool().unwrap(), c["closed"].as_bool().unwrap());
            let curve = Curve::of(&points, smooth, closed);
            let t = tube(&curve, 9, 0.25, 5, closed && smooth);
            let index: Vec<u32> = c["index"].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as u32).collect();
            assert_eq!(t.index, index, "smooth {smooth}, closed {closed}: index");
            for (name, got) in [("position", &t.position), ("normal", &t.normal), ("uv", &t.uv)] {
                let want: Vec<f32> = c[name].as_array().unwrap().iter().map(|x| x.as_f64().unwrap() as f32).collect();
                assert_eq!(got.len(), want.len(), "smooth {smooth}, closed {closed}: {name}");
                for (k, (a, b)) in got.iter().zip(&want).enumerate() {
                    let d = ulps(*a, *b);
                    worst = worst.max(d);
                    assert!(d <= 2, "smooth {smooth}, closed {closed}: {name}[{k}] {a} vs three's {b}");
                }
            }
        }
        eprintln!("tube: worst {worst} ulps (f32)");
    }

    #[test]
    fn a_straight_tube_is_round_and_as_long_as_its_path() {
        let curve = Curve::of(&[[0.0, 0.0, 0.0], [0.0, 0.0, 2.0]], false, false);
        let t = tube(&curve, 4, 0.5, 8, false);
        assert_eq!(t.position.len(), 5 * 9 * 3);
        assert_eq!(t.index.len(), 4 * 8 * 6);
        for v in t.position.chunks(3) {
            let r = (v[0] * v[0] + v[1] * v[1]).sqrt();
            assert!((r - 0.5).abs() < 1e-6, "{v:?}");
        }
        assert_eq!(t.position[t.position.len() - 1], 2.0);
    }

    #[test]
    fn a_closed_path_comes_back_to_its_start() {
        let pts = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0]];
        let curve = Curve::of(&pts, true, true);
        let arc = curve.lengths();
        let (a, b) = (curve.point_at(&arc, 0.0), curve.point_at(&arc, 1.0));
        assert!(dist2(a, b) < 1e-20, "{a:?} {b:?}");
    }
}
