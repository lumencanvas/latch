//! The 3D shape nodes made from a list of points (registry/3d/lathe-3d, line-3d), read by
//! `parsePoints` (registry/3d/points.ts). A shape three keeps as parameters is described by them;
//! a thin line is a geometry of its own points.

use crate::three3d::{is_mesh, num, primitive};
use latch_core::registry::{Parity, Ported};
use latch_core::three::{self, Three, color, handle, id_of};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::math::pow;
use latch_value::number::{is_js_space, js_max, js_min, js_round, js_trim, number_to_string, to_number};
use latch_value::{Map, Value, json};

/// `MAX_POINTS`: a runaway list can't build a mesh the GPU chokes on.
const MAX_POINTS: usize = 4096;

/// `num` of points.ts: a number, or a string that isn't blank through `Number`; finite, or none.
fn point_num(v: &Value) -> Option<f64> {
    let n = match v {
        Value::Num(n) => *n,
        Value::Str(s) if !js_trim(s).is_empty() => to_number(v),
        _ => f64::NAN,
    };
    n.is_finite().then_some(n)
}

/// `parsePoints(value, dims)`: from text ("x, y, z; x, y, z", any run of `;` and newlines between
/// points, of commas and spaces between numbers) or a list (numbers in a row, `dims` to a point,
/// or `[x, y, z]` / `{x, y, z}` items). A point needs its first two numbers; a missing third is 0.
pub(crate) fn parse_points(value: &Value, dims: usize) -> Vec<[f64; 3]> {
    let mut out: Vec<[f64; 3]> = Vec::new();
    let mut push = |x: &Value, y: &Value, z: &Value| {
        let (Some(px), Some(py)) = (point_num(x), point_num(y)) else { return };
        if out.len() >= MAX_POINTS {
            return;
        }
        out.push([px, py, point_num(z).unwrap_or(0.0)]);
    };
    let at = |xs: &[Value], i: usize| xs.get(i).cloned().unwrap_or(Value::Undefined);
    match value {
        Value::Str(s) => {
            for part in s.split([';', '\n']) {
                let nums: Vec<Value> = part
                    .split(|c: char| c == ',' || is_js_space(c))
                    .filter(|p| !p.is_empty())
                    .map(Value::from)
                    .collect();
                if nums.len() >= 2 {
                    push(&nums[0], &nums[1], &at(&nums, 2));
                }
            }
        }
        Value::Array(xs) if xs.iter().all(|v| matches!(v, Value::Num(_))) => {
            let mut i = 0;
            while i + dims <= xs.len() {
                let z = if dims == 3 { xs[i + 2].clone() } else { num(0.0) };
                push(&xs[i], &xs[i + 1], &z);
                i += dims;
            }
        }
        Value::Array(xs) => {
            for item in xs.iter() {
                match item {
                    Value::Array(p) => push(&at(p, 0), &at(p, 1), &at(p, 2)),
                    Value::Object(o) => {
                        let f = |k: &str| o.get(k).cloned().unwrap_or(Value::Undefined);
                        push(&f("x"), &f("y"), &f("z"));
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }
    out
}

/// `JSON.stringify(points)`, the part of a shape's key that is its points.
fn points_json(points: &[[f64; 3]], dims: usize) -> String {
    let list = points.iter().map(|p| Value::array(p[..dims].iter().map(|x| num(*x)).collect())).collect();
    json::stringify(&Value::array(list)).unwrap_or_default()
}

/// What was wired, or the control's text (`wired !== undefined ? wired : ctx.str(id, fallback)`).
fn wired_or_text(ctx: &Ctx<'_>, id: &str, fallback: &str) -> Value {
    match ctx.input(id) {
        Value::Undefined => Value::Str(ctx.str(id, fallback)),
        v => v.clone(),
    }
}

/// `x || fallback` for a number.
fn or(x: f64, fallback: f64) -> f64 {
    if x == 0.0 || x.is_nan() { fallback } else { x }
}

/// `lathe-3d`'s Profile control.
const DEFAULT_PROFILE: &str = "0, 0; 0.4, 0; 0.5, 0.3; 0.3, 0.7; 0.25, 1; 0.35, 1.2";

/// `lathe-3d`: a profile of (radius, height) points spun round the Y axis, a `LatheGeometry`.
#[derive(Default)]
pub struct Lathe3d;

impl Node for Lathe3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // Profiles are read as `[r, h]`: a flat list two numbers to a point, the third dropped.
        let points = parse_points(&wired_or_text(ctx, "profile", DEFAULT_PROFILE), 2);
        let segments = js_round(js_min(128.0, js_max(3.0, or(ctx.num("segments", 32.0), 3.0))));
        let angle = js_min(360.0, js_max(1.0, or(ctx.num("angle", 360.0), 360.0)));
        // Fewer than two points can't make a surface: a flat disc keeps the node visible and wired.
        let profile: Vec<[f64; 3]> = if points.len() >= 2 { points.clone() } else { vec![[0.0; 3], [0.5, 0.0, 0.0]] };
        let key = format!("{}|{}|{}", points_json(&profile, 3), number_to_string(segments), number_to_string(angle));
        // `new LatheGeometry(profile.map(([r, h]) => new Vector2(Math.abs(r), h)), segments, 0,
        // (angle / 180) * Math.PI)`.
        let vs = profile.iter().map(|p| Value::array(vec![num(p[0].abs()), num(p[1])])).collect();
        let params = [Value::array(vs), num(segments), num(0.0), num((angle / 180.0) * std::f64::consts::PI)];
        let mut out = primitive(ctx, key, "LatheGeometry", &params, true)?;
        if points.len() < 2 {
            out.insert("_error".into(), "Profile needs at least two points (radius, height; radius, height)".into());
        }
        Ok(out)
    }
}

/// `line-3d`'s Points control.
const DEFAULT_POINTS: &str = "-1, 0, 0; -0.5, 0.6, 0; 0, 0, 0; 0.5, 0.6, 0; 1, 0, 0";
/// `SAMPLES`: steps a curve takes between two points.
const SAMPLES: f64 = 12.0;

/// three's `CubicPoly`: `c0 + c1·t + c2·t² + c3·t³`.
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
fn dist2(a: [f64; 3], b: [f64; 3]) -> f64 {
    let (dx, dy, dz) = (a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    dx * dx + dy * dy + dz * dz
}

/// `tmp.subVectors(a, b).add(a)`: the point past `a`, away from `b`.
fn past(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0] + a[0], a[1] - b[1] + a[1], a[2] - b[2] + a[2]]
}

/// `new CatmullRomCurve3(points, closed)` (centripetal)`.getPoint(t)`.
fn catmull_rom(points: &[[f64; 3]], closed: bool, t: f64) -> [f64; 3] {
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

/// `drop­Object`: the node's object let go of (a tube when it turns thin, a line when it turns
/// thick, a line for a loop), its geometry with it; a tube's default material stays.
fn drop_object(three: &mut Three, node: &str) {
    if let Some(obj) = three.node_objects.remove(node) {
        let geometry = three.get(obj).filter(|o| is_mesh(o) || is_line(o)).and_then(|o| id_of(o.get("geometry")));
        three.free(obj);
        if let Some(g) = geometry {
            three.free(g);
        }
    }
    three.geo_keys.remove(node);
}

/// `instanceof THREE.Line` (a loop and line segments are lines).
fn is_line(item: &three::Item) -> bool {
    matches!(item.kind.as_str(), "Line" | "LineLoop" | "LineSegments" | "GridHelper")
}

/// `line-3d`: a thin line through the points (a `Line`, or a `LineLoop` closed), or a tube
/// round them (Thickness above 0); straight between them or a curve through them (Smooth).
#[derive(Default)]
pub struct Line3d;

impl Node for Line3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let raw = parse_points(&wired_or_text(ctx, "points", DEFAULT_POINTS), 3);
        let thickness = js_max(0.0, or(ctx.num("thickness", 0.0), 0.0));
        let smooth = ctx.bool("smooth", false);
        let closed = ctx.bool("closed", false) && raw.len() > 2;
        let key = format!("{}|{smooth}|{closed}|{}", points_json(&raw, 3), number_to_string(thickness));
        let error = (raw.len() < 2).then_some("Points needs at least two points (x, y, z; x, y, z)");
        let usable = if raw.len() >= 2 { raw } else { vec![[0.0; 3]; 2] };
        let id = ctx.node_id.to_owned();

        if thickness > 0.0 {
            let three = ctx.shared::<Three>();
            if !three.node_objects.get(&id).and_then(|o| three.get(*o)).is_some_and(is_mesh) {
                drop_object(three, &id);
            }
            // `new TubeGeometry(curve, max(2, (n - 1) · SAMPLES), thickness / 2, 8, closed && smooth)`:
            // the description writes the curve as its class; the points go with the geometry for
            // the renderer.
            let segments = js_max(2.0, (usable.len() as f64 - 1.0) * SAMPLES);
            let params =
                [Value::Undefined, num(segments), num(thickness / 2.0), num(8.0), Value::Bool(closed && smooth)];
            let mut out = primitive(ctx, key, "TubeGeometry", &params, false)?;
            let three = ctx.shared::<Three>();
            let geometry =
                three.node_objects.get(&id).and_then(|m| three.get(*m)).and_then(|m| id_of(m.get("geometry")));
            if let Some(g) = geometry.and_then(|g| three.get_mut(g)) {
                let mut p = match g.get("parameters") {
                    Value::Object(p) => (**p).clone(),
                    _ => Map::new(),
                };
                let mut path = Map::new();
                path.insert("kind".into(), Value::Str(if smooth { "CatmullRomCurve3" } else { "CurvePath" }.into()));
                p.insert("path".into(), Value::object(path));
                g.set("parameters", Value::object(p));
                let mut curve = Map::new();
                let pts = usable.iter().map(|p| Value::array(p.iter().map(|x| num(*x)).collect())).collect();
                curve.insert("points".into(), Value::array(pts));
                curve.insert("smooth".into(), Value::Bool(smooth));
                curve.insert("closed".into(), Value::Bool(closed));
                g.set("curve", Value::object(curve));
            }
            if let Some(e) = error {
                out.insert("_error".into(), e.into());
            }
            return Ok(out);
        }

        let hex = Value::Str(ctx.str("color", "#e0e0e0"));
        let pos = [ctx.num("posX", 0.0), ctx.num("posY", 0.0), ctx.num("posZ", 0.0)];
        let three = ctx.shared::<Three>();
        // Closed swaps Line ↔ LineLoop (a different object).
        let kind = if closed { "LineLoop" } else { "Line" };
        let current = three.node_objects.get(&id).copied();
        let line = match current.filter(|l| three.get(*l).is_some_and(is_line)) {
            Some(l) if three.get(l).is_some_and(|i| (i.kind == "LineLoop") == closed) => l,
            _ => {
                drop_object(three, &id);
                let material = match three.node_materials.get(&id) {
                    Some((m, _)) if three.get(*m).is_some_and(|i| i.kind == "LineBasicMaterial") => *m,
                    old => {
                        if let Some(&(m, _)) = old {
                            three.free(m);
                        }
                        let m = three.make("LineBasicMaterial");
                        three.node_materials.insert(id.clone(), (m, Value::Undefined));
                        m
                    }
                };
                let l = three.make(kind);
                if let Some(it) = three.get_mut(l) {
                    it.set("material", handle(material));
                }
                three.node_objects.insert(id.clone(), l);
                l
            }
        };
        if three.geo_keys.get(&id) != Some(&key) {
            let drawn: Vec<[f64; 3]> = if smooth {
                let divisions = js_max(2.0, usable.len() as f64 * SAMPLES);
                (0..=divisions as usize).map(|d| catmull_rom(&usable, closed, d as f64 / divisions)).collect()
            } else {
                usable
            };
            // `setFromPoints`: `point.z || 0`, as 32-bit floats.
            let position: Vec<f32> =
                drawn.iter().flat_map(|p| [p[0] as f32, p[1] as f32, or(p[2], 0.0) as f32]).collect();
            let old = three.get(line).and_then(|l| id_of(l.get("geometry")));
            let g = three.buffer_geometry(position);
            if let Some(it) = three.get_mut(line) {
                it.set("geometry", handle(g));
            }
            if let Some(old) = old {
                three.free(old);
            }
            three.geo_keys.insert(id.clone(), key);
        }
        if let Some(m) = three.get(line).and_then(|l| id_of(l.get("material")))
            && let Some(mat) = three.get_mut(m)
        {
            let c = color::set(color::of(mat.get("color")), &hex);
            mat.set("color", color::value(c));
        }
        if let Some(it) = three.get_mut(line) {
            it.set_nums("position", &pos);
        }
        let mut out = latch_core::outputs([("object", handle(line))]);
        if let Some(e) = error {
            out.insert("_error".into(), e.into());
        }
        Ok(out)
    }
}

/// Their points go through `Math.pow` (a smooth line) and three's trigonometry (the renderer).
pub const NODES: &[Ported] = &[
    Ported::new::<Lathe3d>("lathe-3d").parity(Parity::Ulps(4)),
    Ported::new::<Line3d>("line-3d").parity(Parity::Ulps(4)),
];
