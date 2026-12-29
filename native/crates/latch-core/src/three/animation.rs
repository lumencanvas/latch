//! three.js's animation system, as Clip Player plays a model's clips with it (three 0.187.0:
//! `src/animation/` and `src/math/interpolants/`, and GLTFLoader's cubic-spline interpolants):
//! clips and their keyframe tracks, the interpolants, `PropertyBinding`, `PropertyMixer`,
//! `AnimationAction` and `AnimationMixer`, each ported line for line.
//!
//! What the numbers pass through is kept as three keeps it: a track's times and values are
//! `Float32Array`s, a binding's buffer a `Float64Array` (a bool or string track's a plain array),
//! and the interpolants that fade an action's weight or warp its speed write to a one-element
//! `Float32Array`, so a fade's start and end times and its weight are rounded to f32 as there.
//! The mixer's arrays are swapped as three swaps them (active actions first), since the order
//! actions run in is the order a crossfade's weights mix in.
//!
//! A binding reaches what the native objects keep: an object's `position`, `quaternion`, `scale`
//! (three's `fromArray`/`toArray`) and its flags, and a material's colours and numbers. What a
//! native object doesn't keep (an Euler `rotation`, morph target weights, a skeleton's bones, a
//! texture) binds to nothing, as three binds a track whose target it can't find.

use super::math::slerp_flat;
use super::{Item, Three, id_of};
use indexmap::IndexMap;
use latch_value::number::{js_max, js_trim, to_int32, to_number};
use latch_value::regexp::RegExp;
use latch_value::{Value, jsstr, strict_eq};
use std::sync::{Arc, OnceLock};

pub const LOOP_ONCE: f64 = 2200.0;
pub const LOOP_REPEAT: f64 = 2201.0;
pub const LOOP_PING_PONG: f64 = 2202.0;
pub const INTERPOLATE_DISCRETE: f64 = 2300.0;
pub const INTERPOLATE_LINEAR: f64 = 2301.0;
pub const INTERPOLATE_SMOOTH: f64 = 2302.0;
pub const INTERPOLATE_BEZIER: f64 = 2303.0;
const ZERO_CURVATURE_ENDING: f64 = 2400.0;
const ZERO_SLOPE_ENDING: f64 = 2401.0;
const WRAP_AROUND_ENDING: f64 = 2402.0;
pub const NORMAL_BLEND: f64 = 2500.0;
pub const ADDITIVE_BLEND: f64 = 2501.0;

// ── Clips and tracks ────────────────────────────────────────────────────────────────────────────

/// A keyframe track's class (`ValueTypeName`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrackKind {
    Vector,
    Quaternion,
    Number,
    Color,
    Bool,
    String,
}

impl TrackKind {
    /// `ValueTypeName`.
    pub fn name(self) -> &'static str {
        match self {
            TrackKind::Vector => "vector",
            TrackKind::Quaternion => "quaternion",
            TrackKind::Number => "number",
            TrackKind::Color => "color",
            TrackKind::Bool => "bool",
            TrackKind::String => "string",
        }
    }

    pub fn from_name(name: &str) -> Option<TrackKind> {
        Some(match name {
            "vector" => TrackKind::Vector,
            "quaternion" => TrackKind::Quaternion,
            "number" => TrackKind::Number,
            "color" => TrackKind::Color,
            "bool" => TrackKind::Bool,
            "string" => TrackKind::String,
            _ => return None,
        })
    }
}

/// How a track interpolates (its `createInterpolant`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Interpolation {
    Discrete,
    Linear,
    Smooth,
    /// GLTFLoader's for a `CUBICSPLINE` sampler: in-tangent, value and out-tangent per keyframe.
    GltfCubic,
}

impl Interpolation {
    /// `track.getInterpolation()`: `None` for GLTFLoader's own.
    pub fn constant(self) -> Option<f64> {
        match self {
            Interpolation::Discrete => Some(INTERPOLATE_DISCRETE),
            Interpolation::Linear => Some(INTERPOLATE_LINEAR),
            Interpolation::Smooth => Some(INTERPOLATE_SMOOTH),
            Interpolation::GltfCubic => None,
        }
    }
}

/// A track's values: a `Float32Array`, or a plain array (a bool or string track's).
#[derive(Debug, Clone, PartialEq)]
pub enum TrackValues {
    Numbers(Vec<f32>),
    Other(Vec<Value>),
}

impl TrackValues {
    pub fn len(&self) -> usize {
        match self {
            TrackValues::Numbers(v) => v.len(),
            TrackValues::Other(v) => v.len(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// A `KeyframeTrack`.
#[derive(Debug, Clone, PartialEq)]
pub struct Track {
    pub name: String,
    pub kind: TrackKind,
    pub interpolation: Interpolation,
    pub times: Vec<f32>,
    pub values: TrackValues,
}

impl Track {
    /// `getValueSize()`: `values.length / times.length`.
    pub fn value_size(&self) -> f64 {
        self.values.len() as f64 / self.times.len() as f64
    }
}

/// An `AnimationClip`. Its `uuid` is its handle's number.
#[derive(Debug, Clone, PartialEq)]
pub struct Clip {
    pub name: String,
    pub duration: f64,
    pub blend_mode: f64,
    pub tracks: Vec<Track>,
}

impl Clip {
    /// `new AnimationClip(name, -1, tracks)`: its duration the latest track's last time
    /// (`resetDuration`).
    pub fn new(name: String, tracks: Vec<Track>) -> Clip {
        let mut duration = 0.0;
        for t in &tracks {
            let last = t.times.last().map_or(f64::NAN, |x| f64::from(*x));
            duration = js_max(duration, last);
        }
        Clip { name, duration, blend_mode: NORMAL_BLEND, tracks }
    }
}

/// The number in a clip's handle (`clip#<n>`).
pub fn clip_id(v: &Value) -> Option<u64> {
    match v {
        Value::Opaque(s) => s.strip_prefix("clip#")?.parse().ok(),
        _ => None,
    }
}

impl Three {
    /// A clip kept, and its handle (what an object's `animations` holds).
    pub fn add_clip(&mut self, clip: Clip) -> Value {
        self.next_clip += 1;
        self.clips.insert(self.next_clip, Arc::new(clip));
        Value::Opaque(format!("clip#{}", self.next_clip))
    }

    /// The clip a handle names.
    pub fn clip(&self, v: &Value) -> Option<Arc<Clip>> {
        self.clips.get(&clip_id(v)?).cloned()
    }

    /// Clips let go of (a model's, as it is disposed).
    pub fn free_clips(&mut self, handles: &[Value]) {
        for h in handles {
            if let Some(n) = clip_id(h) {
                self.clips.remove(&n);
            }
        }
    }

    /// `clipsOf(root)` (services/visual/animation.ts): every clip in an object and those inside
    /// it, each once, as `traverse` meets them.
    pub fn clips_of(&self, root: u32) -> Vec<u64> {
        let mut out = Vec::new();
        self.traverse(root, &mut |item| {
            if let Value::Array(hs) = item.get("animations") {
                for n in hs.iter().filter_map(clip_id) {
                    if !out.contains(&n) {
                        out.push(n);
                    }
                }
            }
        });
        out
    }

    /// `object.traverse(f)`: the object, then each child's subtree in order.
    pub fn traverse(&self, id: u32, f: &mut dyn FnMut(&Item)) {
        let Some(item) = self.get(id) else { return };
        f(item);
        for c in item.children.clone() {
            self.traverse(c, f);
        }
    }
}

// ── Interpolants ────────────────────────────────────────────────────────────────────────────────

/// An action's interpolant settings, shared by its tracks' interpolants (`_interpolantSettings`).
#[derive(Debug, Clone, Copy)]
struct Endings {
    start: f64,
    end: f64,
}

const DEFAULT_ENDINGS: Endings = Endings { start: ZERO_CURVATURE_ENDING, end: ZERO_CURVATURE_ENDING };

#[derive(Debug, Clone, Copy, PartialEq)]
enum Method {
    Discrete,
    Linear,
    QuaternionLinear,
    Cubic,
    GltfCubic,
    GltfCubicQuaternion,
}

/// An `Interpolant` over a track's times and values (or a control interpolant's two of each).
#[derive(Debug, Clone)]
struct Interpolant {
    method: Method,
    times: Arc<[f32]>,
    values: Arc<[f32]>,
    value_size: usize,
    cached_index: isize,
    /// `CubicInterpolant`'s `_weightPrev`, `_offsetPrev`, `_weightNext`, `_offsetNext`.
    cubic: [f64; 4],
}

/// Where [`Interpolant::locate`] found `t`.
enum Loc {
    /// Before the first key or after the last: that key's value.
    Copy(isize),
    /// Between keys `i1 - 1` and `i1`, at these times.
    Interval(isize, f64, f64),
}

/// `a < b` with `b` possibly `undefined` (false).
fn lt(a: f64, b: Option<f64>) -> bool {
    b.is_some_and(|b| a < b)
}

/// `a >= b` with `b` possibly `undefined` (false).
fn ge(a: f64, b: Option<f64>) -> bool {
    b.is_some_and(|b| a >= b)
}

impl Interpolant {
    fn new(method: Method, times: Arc<[f32]>, values: Arc<[f32]>, value_size: usize) -> Interpolant {
        Interpolant { method, times, values, value_size, cached_index: 0, cubic: [-0.0; 4] }
    }

    /// `pp[i]`: `undefined` outside the array.
    fn pp(&self, i: isize) -> Option<f64> {
        usize::try_from(i).ok().and_then(|i| self.times.get(i)).map(|t| f64::from(*t))
    }

    /// `sampleValues[i]`: `undefined` (NaN once in a typed array) outside it.
    fn v(&self, i: isize) -> f64 {
        usize::try_from(i).ok().and_then(|i| self.values.get(i)).map_or(f64::NAN, |x| f64::from(*x))
    }

    /// `evaluate(t)`, into `result` (the first `value_size` numbers).
    fn evaluate(&mut self, t: f64, settings: Endings, result: &mut [f64]) {
        match self.locate(t, settings) {
            Loc::Copy(i) => self.copy_sample_value(i, result),
            Loc::Interval(i1, t0, t1) => self.interpolate(i1, t0, t, t1, result),
        }
    }

    /// `evaluate`'s search: the key to copy, or the interval `t` is in (its end's index and
    /// times), the interval checked against the cached one first.
    fn locate(&mut self, t: f64, settings: Endings) -> Loc {
        let len = self.times.len() as isize;
        let mut i1 = self.cached_index;
        let mut t1 = self.pp(i1);
        let mut t0 = self.pp(i1 - 1);
        'validate_interval: {
            'seek: {
                let mut right;
                'linear_scan: {
                    'forward_scan: {
                        if !lt(t, t1) {
                            let give_up_at = i1 + 2;
                            loop {
                                if t1.is_none() {
                                    if lt(t, t0) {
                                        break 'forward_scan;
                                    }
                                    // After the end of the track.
                                    i1 = len;
                                    self.cached_index = i1;
                                    return Loc::Copy(i1 - 1);
                                }
                                if i1 == give_up_at {
                                    break;
                                }
                                t0 = t1;
                                i1 += 1;
                                t1 = self.pp(i1);
                                if lt(t, t1) {
                                    break 'seek;
                                }
                            }
                            right = len;
                            break 'linear_scan;
                        }
                    }
                    if !ge(t, t0) {
                        // Looping back.
                        let t1global = self.pp(1);
                        if lt(t, t1global) {
                            i1 = 2;
                            t0 = t1global;
                        }
                        let give_up_at = i1 - 2;
                        loop {
                            if t0.is_none() {
                                // Before the start of the track.
                                self.cached_index = 0;
                                return Loc::Copy(0);
                            }
                            if i1 == give_up_at {
                                break;
                            }
                            t1 = t0;
                            i1 -= 1;
                            t0 = self.pp(i1 - 1);
                            if ge(t, t0) {
                                break 'seek;
                            }
                        }
                        right = i1;
                        i1 = 0;
                        break 'linear_scan;
                    }
                    break 'validate_interval;
                }
                while i1 < right {
                    let mid = (i1 + right) / 2;
                    if lt(t, self.pp(mid)) {
                        right = mid;
                    } else {
                        i1 = mid + 1;
                    }
                }
                t1 = self.pp(i1);
                t0 = self.pp(i1 - 1);
                if t0.is_none() {
                    self.cached_index = 0;
                    return Loc::Copy(0);
                }
                if t1.is_none() {
                    i1 = len;
                    self.cached_index = i1;
                    return Loc::Copy(i1 - 1);
                }
            }
            self.cached_index = i1;
            self.interval_changed(i1, t0.unwrap_or(f64::NAN), t1.unwrap_or(f64::NAN), settings);
        }
        Loc::Interval(i1, t0.unwrap_or(f64::NAN), t1.unwrap_or(f64::NAN))
    }

    /// `copySampleValue_(index)`.
    fn copy_sample_value(&self, index: isize, result: &mut [f64]) {
        let stride = self.value_size as isize;
        let offset = match self.method {
            Method::GltfCubic | Method::GltfCubicQuaternion => index * stride * 3 + stride,
            _ => index * stride,
        };
        for i in 0..stride {
            result[i as usize] = self.v(offset + i);
        }
    }

    /// `intervalChanged_`: only the cubic interpolant keeps anything.
    fn interval_changed(&mut self, i1: isize, t0: f64, t1: f64, settings: Endings) {
        if self.method != Method::Cubic {
            return;
        }
        let len = self.times.len() as isize;
        let (mut i_prev, mut i_next) = (i1 - 2, i1 + 1);
        let mut t_prev = self.pp(i_prev);
        let mut t_next = self.pp(i_next);
        let t_prev = match t_prev.take() {
            Some(t) => t,
            None => match settings.start {
                ZERO_SLOPE_ENDING => {
                    i_prev = i1;
                    2.0 * t0 - t1
                }
                WRAP_AROUND_ENDING => {
                    i_prev = len - 2;
                    t0 + self.pp(i_prev).unwrap_or(f64::NAN) - self.pp(i_prev + 1).unwrap_or(f64::NAN)
                }
                _ => {
                    i_prev = i1;
                    t1
                }
            },
        };
        let t_next = match t_next.take() {
            Some(t) => t,
            None => match settings.end {
                ZERO_SLOPE_ENDING => {
                    i_next = i1;
                    2.0 * t1 - t0
                }
                WRAP_AROUND_ENDING => {
                    i_next = 1;
                    t1 + self.pp(1).unwrap_or(f64::NAN) - self.pp(0).unwrap_or(f64::NAN)
                }
                _ => {
                    i_next = i1 - 1;
                    t0
                }
            },
        };
        let half_dt = (t1 - t0) * 0.5;
        let stride = self.value_size as f64;
        self.cubic = [half_dt / (t0 - t_prev), i_prev as f64 * stride, half_dt / (t_next - t1), i_next as f64 * stride];
    }

    /// `interpolate_(i1, t0, t, t1)`.
    fn interpolate(&self, i1: isize, t0: f64, t: f64, t1: f64, result: &mut [f64]) {
        let stride = self.value_size as isize;
        match self.method {
            Method::Discrete => self.copy_sample_value(i1 - 1, result),
            Method::Linear => {
                let offset1 = i1 * stride;
                let offset0 = offset1 - stride;
                let weight1 = (t - t0) / (t1 - t0);
                let weight0 = 1.0 - weight1;
                for i in 0..stride {
                    result[i as usize] = self.v(offset0 + i) * weight0 + self.v(offset1 + i) * weight1;
                }
            }
            Method::QuaternionLinear => {
                let alpha = (t - t0) / (t1 - t0);
                let mut offset = i1 * stride;
                let end = offset + stride;
                while offset != end {
                    let a = [
                        self.v(offset - stride),
                        self.v(offset - stride + 1),
                        self.v(offset - stride + 2),
                        self.v(offset - stride + 3),
                    ];
                    let b = [self.v(offset), self.v(offset + 1), self.v(offset + 2), self.v(offset + 3)];
                    let q = slerp_flat(a, b, alpha);
                    result[..4].copy_from_slice(&q);
                    offset += 4;
                }
            }
            Method::Cubic => {
                let o1 = i1 * stride;
                let o0 = o1 - stride;
                let [wp, op, wn, on] = self.cubic;
                let (op, on) = (op as isize, on as isize);
                let p = (t - t0) / (t1 - t0);
                let pp = p * p;
                let ppp = pp * p;
                let sp = -wp * ppp + 2.0 * wp * pp - wp * p;
                let s0 = (1.0 + wp) * ppp + (-1.5 - 2.0 * wp) * pp + (-0.5 + wp) * p + 1.0;
                let s1 = (-1.0 - wn) * ppp + (1.5 + wn) * pp + 0.5 * p;
                let sn = wn * ppp - wn * pp;
                for i in 0..stride {
                    result[i as usize] =
                        sp * self.v(op + i) + s0 * self.v(o0 + i) + s1 * self.v(o1 + i) + sn * self.v(on + i);
                }
            }
            Method::GltfCubic | Method::GltfCubicQuaternion => {
                let (stride2, stride3) = (stride * 2, stride * 3);
                let td = t1 - t0;
                let p = (t - t0) / td;
                let pp = p * p;
                let ppp = pp * p;
                let offset1 = i1 * stride3;
                let offset0 = offset1 - stride3;
                let s2 = -2.0 * ppp + 3.0 * pp;
                let s3 = ppp - pp;
                let s0 = 1.0 - s2;
                let s1 = s3 - pp + p;
                for i in 0..stride {
                    let p0 = self.v(offset0 + i + stride);
                    let m0 = self.v(offset0 + i + stride2) * td;
                    let p1 = self.v(offset1 + i + stride);
                    let m1 = self.v(offset1 + i) * td;
                    result[i as usize] = s0 * p0 + s1 * m0 + s2 * p1 + s3 * m1;
                }
                if self.method == Method::GltfCubicQuaternion {
                    // `_quaternion.fromArray(result).normalize().toArray(result)`.
                    let [x, y, z, w] = [result[0], result[1], result[2], result[3]];
                    let l = (x * x + y * y + z * z + w * w).sqrt();
                    let q = if l == 0.0 {
                        [0.0, 0.0, 0.0, 1.0]
                    } else {
                        let l = 1.0 / l;
                        [x * l, y * l, z * l, w * l]
                    };
                    result[..4].copy_from_slice(&q);
                }
            }
        }
    }
}

/// `Quaternion.multiplyQuaternionsFlat`: `a × b`.
fn multiply_flat(a: [f64; 4], b: [f64; 4]) -> [f64; 4] {
    let [x0, y0, z0, w0] = a;
    let [x1, y1, z1, w1] = b;
    [
        x0 * w1 + w0 * x1 + y0 * z1 - z0 * y1,
        y0 * w1 + w0 * y1 + z0 * x1 - x0 * z1,
        z0 * w1 + w0 * z1 + x0 * y1 - y0 * x1,
        w0 * w1 - x0 * x1 - y0 * y1 - z0 * z1,
    ]
}

/// A track's interpolant (`track.createInterpolant(null)`). A bool or string track's is discrete
/// over its plain array: its numbers are left empty here, and [`Interpolant::locate`] finds the key
/// whose values the mixer copies.
fn track_interpolant(track: &Track) -> Interpolant {
    let values: &[f32] = match &track.values {
        TrackValues::Numbers(v) => v,
        TrackValues::Other(_) => &[],
    };
    let size = track.value_size();
    let method = match (track.interpolation, track.kind) {
        (Interpolation::Discrete, _) => Method::Discrete,
        (Interpolation::Linear, TrackKind::Quaternion) => Method::QuaternionLinear,
        (Interpolation::Linear, _) => Method::Linear,
        (Interpolation::Smooth, _) => Method::Cubic,
        (Interpolation::GltfCubic, TrackKind::Quaternion) => Method::GltfCubicQuaternion,
        (Interpolation::GltfCubic, _) => Method::GltfCubic,
    };
    let value_size =
        if method == Method::GltfCubic || method == Method::GltfCubicQuaternion { size / 3.0 } else { size };
    Interpolant::new(method, track.times.as_slice().into(), values.into(), value_size as usize)
}

// ── Bindings ────────────────────────────────────────────────────────────────────────────────────

/// `PropertyBinding.parseTrackName`'s result.
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedPath {
    pub node_name: Option<String>,
    pub object_name: Option<String>,
    pub object_index: Option<String>,
    pub property_name: String,
    pub property_index: Option<String>,
}

fn track_re() -> &'static RegExp {
    static RE: OnceLock<RegExp> = OnceLock::new();
    RE.get_or_init(|| {
        // three's `_trackRe`, built as it builds it.
        let reserved = r"\[\]\.:\/";
        let word = format!("[^{reserved}]");
        let word_or_dot = format!("[^{}]", reserved.replace(r"\.", ""));
        let directory = r"((?:WC+[\/:])*)".replace("WC", &word);
        let node = r"(WCOD+)?".replace("WCOD", &word_or_dot);
        let object = r"(?:\.(WC+)(?:\[(.+)\])?)?".replace("WC", &word);
        let property = r"\.(WC+)(?:\[(.+)\])?".replace("WC", &word);
        RegExp::new(&format!("^{directory}{node}{object}{property}$"), "").expect("three's track regex")
    })
}

/// `PropertyBinding.parseTrackName(trackName)`.
///
/// # Errors
/// Three's message for a name it can't parse.
pub fn parse_track_name(track_name: &str) -> Result<ParsedPath, String> {
    let s = jsstr::units(track_name);
    let Some(m) = track_re().exec(&s) else {
        return Err(format!("THREE.PropertyBinding: Cannot parse trackName: {track_name}"));
    };
    let mut results = ParsedPath {
        node_name: m.group(&s, 2),
        object_name: m.group(&s, 3),
        object_index: m.group(&s, 4),
        property_name: m.group(&s, 5).unwrap_or_default(),
        property_index: m.group(&s, 6),
    };
    if let Some(node) = results.node_name.clone() {
        let n = jsstr::units(&node);
        if let Some(dot) = n.iter().rposition(|u| *u == u16::from(b'.')) {
            let object_name = jsstr::from_units(&n[dot + 1..]);
            if ["material", "materials", "bones", "map"].contains(&object_name.as_str()) {
                results.node_name = Some(jsstr::from_units(&n[..dot]));
                results.object_name = Some(object_name);
            }
        }
    }
    if results.property_name.is_empty() {
        return Err(format!("THREE.PropertyBinding: can not parse propertyName from trackName: {track_name}"));
    }
    Ok(results)
}

/// `PropertyBinding.sanitizeNodeName(name)`: whitespace (JavaScript's `\s`) to `_`, and the
/// reserved `[ ] . : /` taken out.
pub fn sanitize_node_name(name: &str) -> String {
    let js_space = |c: char| {
        matches!(
            c,
            '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
                ..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
        )
    };
    name.chars()
        .filter(|c| !matches!(c, '[' | ']' | '.' | ':' | '/'))
        .map(|c| if js_space(c) { '_' } else { c })
        .collect()
}

/// `PropertyBinding.findNode(root, nodeName)`: the root, or the first object under it so named.
fn find_node(three: &Three, root: u32, node_name: Option<&str>) -> Option<u32> {
    let root_item = three.get(root)?;
    match node_name {
        None | Some("" | ".") => return Some(root),
        Some(n) if root_item.get("name").is_str(n) || root_item.get("uuid").is_str(n) => return Some(root),
        _ => {}
    }
    let name = node_name?;
    // `root.skeleton.getBoneByName(name)`: a USD stage's root has one, so that a joint is found
    // before a mesh of the same name.
    if let Value::Object(skeleton) = root_item.get("skeleton")
        && let Some(Value::Array(bones)) = skeleton.get("bones")
        && let Some(bone) =
            bones.iter().filter_map(id_of).find(|b| three.get(*b).is_some_and(|b| b.get("name").is_str(name)))
    {
        return Some(bone);
    }
    fn search(three: &Three, children: &[u32], name: &str) -> Option<u32> {
        for &c in children {
            let item = three.get(c)?;
            if item.get("name").is_str(name) || item.get("uuid").is_str(name) {
                return Some(c);
            }
            if let Some(found) = search(three, &item.children, name) {
                return Some(found);
            }
        }
        None
    }
    search(three, &root_item.children, name)
}

/// What a bound binding reads and writes.
#[derive(Debug, Clone, PartialEq)]
enum Target {
    /// `_getValue_unavailable` / `_setValue_unavailable`.
    Unavailable,
    /// A property with `fromArray`/`toArray` (a vector, quaternion or colour) of `n` numbers.
    Array { item: u32, prop: String, n: usize },
    /// A property read and written whole (`Direct`).
    Direct { item: u32, prop: String },
}

/// A `PropertyBinding`, bound on first use as three binds it.
#[derive(Debug, Clone)]
struct Binding {
    root: u32,
    path: String,
    parsed: ParsedPath,
    node: Option<u32>,
    bound: Option<Target>,
}

/// A buffer slot: a number (`Float64Array`) or a value (a bool or string track's plain array).
#[derive(Debug, Clone)]
enum Buffer {
    Numbers(Vec<f64>),
    Values(Vec<Value>),
}

impl Binding {
    fn new(three: &Three, root: u32, path: &str, parsed: ParsedPath) -> Binding {
        let node = find_node(three, root, parsed.node_name.as_deref());
        Binding { root, path: path.to_owned(), parsed, node, bound: None }
    }

    /// `bind()`.
    fn bind(&mut self, three: &Three) -> &Target {
        if self.bound.is_none() {
            let target = self.target(three);
            self.bound = Some(target);
        }
        self.bound.as_ref().unwrap_or(&Target::Unavailable)
    }

    fn target(&mut self, three: &Three) -> Target {
        if self.node.is_none() {
            self.node = find_node(three, self.root, self.parsed.node_name.as_deref());
        }
        let Some(mut target) = self.node else { return Target::Unavailable };
        if let Some(object) = &self.parsed.object_name {
            let Some(item) = three.get(target) else { return Target::Unavailable };
            // `material` (or a named object a native item keeps as a handle); the others a native
            // object doesn't keep.
            match object.as_str() {
                "materials" | "bones" | "map" => return Target::Unavailable,
                _ => {}
            }
            let held = item.get(object);
            let picked = match (&self.parsed.object_index, held) {
                (Some(i), Value::Array(xs)) => i.parse::<usize>().ok().and_then(|i| xs.get(i)).cloned(),
                (Some(_), _) => None,
                (None, v) => Some(v.clone()),
            };
            match picked.as_ref().and_then(id_of) {
                Some(id) => target = id,
                None => return Target::Unavailable,
            }
        }
        let Some(item) = three.get(target) else { return Target::Unavailable };
        let prop = self.parsed.property_name.clone();
        if self.parsed.property_index.is_some() {
            // An element of an array property (`morphTargetInfluences[…]`): none a native object
            // keeps.
            return Target::Unavailable;
        }
        // A vector, quaternion or colour (`fromArray`/`toArray`) is kept as an array of its numbers,
        // as a plain array property is (`EntireArray`): both are read and written element by
        // element. An Euler `rotation` isn't kept (the quaternion is), so it's unavailable.
        match item.get(&prop) {
            Value::Undefined => Target::Unavailable,
            Value::Array(xs) => Target::Array { item: target, prop, n: xs.len() },
            Value::Object(_) | Value::Opaque(_) => Target::Unavailable,
            _ => Target::Direct { item: target, prop },
        }
    }

    /// `getValue(buffer, offset)`.
    fn get_value(&mut self, three: &Three, buffer: &mut Buffer, offset: usize) {
        match self.bind(three).clone() {
            Target::Unavailable => {}
            Target::Array { item, prop, n } => {
                let Some(it) = three.get(item) else { return };
                let xs = match it.get(&prop) {
                    Value::Array(xs) => xs.clone(),
                    _ => return,
                };
                for i in 0..n {
                    let x = xs.get(i).cloned().unwrap_or(Value::Undefined);
                    buffer.put(offset + i, x);
                }
            }
            Target::Direct { item, prop } => {
                if let Some(it) = three.get(item) {
                    buffer.put(offset, it.get(&prop).clone());
                }
            }
        }
    }

    /// `setValue(buffer, offset)`.
    fn set_value(&mut self, three: &mut Three, buffer: &Buffer, offset: usize) {
        match self.bind(three).clone() {
            Target::Unavailable => {}
            Target::Array { item, prop, n } => {
                let xs: Vec<Value> = (0..n).map(|i| buffer.value(offset + i)).collect();
                if let Some(it) = three.get_mut(item) {
                    it.set(&prop, Value::array(xs));
                }
            }
            Target::Direct { item, prop } => {
                let v = buffer.value(offset);
                if let Some(it) = three.get_mut(item) {
                    it.set(&prop, v);
                }
            }
        }
    }
}

impl Buffer {
    /// `buffer[i] = v`: a typed array's store converts to a number.
    fn put(&mut self, i: usize, v: Value) {
        match self {
            Buffer::Numbers(b) => {
                if let Some(slot) = b.get_mut(i) {
                    *slot = to_number(&v);
                }
            }
            Buffer::Values(b) => {
                if let Some(slot) = b.get_mut(i) {
                    *slot = v;
                }
            }
        }
    }

    fn value(&self, i: usize) -> Value {
        match self {
            Buffer::Numbers(b) => b.get(i).map_or(Value::Undefined, |x| Value::Num(*x)),
            Buffer::Values(b) => b.get(i).cloned().unwrap_or(Value::Undefined),
        }
    }
}

/// A `PropertyMixer`: a binding and its buffer, in regions of `value_size`: what the interpolant
/// wrote (0), the two accumulation regions (1, 2), the original value (3), the additive one (4)
/// and, for a quaternion, a work region (5).
#[derive(Debug, Clone)]
struct PropertyMixer {
    binding: Binding,
    value_size: usize,
    kind: TrackKind,
    buffer: Buffer,
    cumulative_weight: f64,
    cumulative_weight_additive: f64,
    use_count: u32,
    reference_count: u32,
    cache_index: Option<usize>,
}

const ORIG: usize = 3;
const ADD: usize = 4;
const WORK: usize = 5;

impl PropertyMixer {
    fn new(binding: Binding, kind: TrackKind, value_size: usize) -> PropertyMixer {
        let buffer = match kind {
            TrackKind::Quaternion => Buffer::Numbers(vec![0.0; value_size * 6]),
            TrackKind::Bool | TrackKind::String => Buffer::Values(vec![Value::Undefined; value_size * 5]),
            _ => Buffer::Numbers(vec![0.0; value_size * 5]),
        };
        PropertyMixer {
            binding,
            value_size,
            kind,
            buffer,
            cumulative_weight: 0.0,
            cumulative_weight_additive: 0.0,
            use_count: 0,
            reference_count: 0,
            cache_index: None,
        }
    }

    /// The mix function for this kind (`_mixBufferRegion`): select, slerp or lerp.
    fn mix(&mut self, dst: usize, src: usize, t: f64) {
        let stride = self.value_size;
        match (&mut self.buffer, self.kind) {
            (Buffer::Values(b), _) => {
                if t >= 0.5 {
                    for i in 0..stride {
                        b[dst + i] = b[src + i].clone();
                    }
                }
            }
            (Buffer::Numbers(b), TrackKind::Quaternion) => {
                let q = slerp_flat(quat(b, dst), quat(b, src), t);
                b[dst..dst + 4].copy_from_slice(&q);
            }
            (Buffer::Numbers(b), _) => {
                let s = 1.0 - t;
                for i in 0..stride {
                    let j = dst + i;
                    b[j] = b[j] * s + b[src + i] * t;
                }
            }
        }
    }

    /// `_mixBufferRegionAdditive`.
    fn mix_additive(&mut self, dst: usize, src: usize, t: f64) {
        let stride = self.value_size;
        match (&mut self.buffer, self.kind) {
            (Buffer::Values(b), _) => {
                if t >= 0.5 {
                    for i in 0..stride {
                        b[dst + i] = b[src + i].clone();
                    }
                }
            }
            (Buffer::Numbers(b), TrackKind::Quaternion) => {
                let work = WORK * stride;
                let w = multiply_flat(quat(b, dst), quat(b, src));
                b[work..work + 4].copy_from_slice(&w);
                let q = slerp_flat(quat(b, dst), quat(b, work), t);
                b[dst..dst + 4].copy_from_slice(&q);
            }
            (Buffer::Numbers(b), _) => {
                for i in 0..stride {
                    let j = dst + i;
                    b[j] += b[src + i] * t;
                }
            }
        }
    }

    /// `_setIdentity`.
    fn set_identity(&mut self) {
        let stride = self.value_size;
        let start = ADD * stride;
        match (&mut self.buffer, self.kind) {
            (Buffer::Values(b), _) => {
                for i in 0..stride {
                    b[start + i] = b[ORIG * stride + i].clone();
                }
            }
            (Buffer::Numbers(b), kind) => {
                for x in &mut b[start..start + stride] {
                    *x = 0.0;
                }
                if kind == TrackKind::Quaternion {
                    b[start + 3] = 1.0;
                }
            }
        }
    }

    /// `accumulate(accuIndex, weight)`.
    fn accumulate(&mut self, accu_index: usize, weight: f64) {
        let stride = self.value_size;
        let offset = accu_index * stride + stride;
        let mut current = self.cumulative_weight;
        if current == 0.0 {
            for i in 0..stride {
                let v = self.buffer.value(i);
                self.buffer.put_raw(offset + i, v);
            }
            current = weight;
        } else {
            current += weight;
            let mix = weight / current;
            self.mix(offset, 0, mix);
        }
        self.cumulative_weight = current;
    }

    /// `accumulateAdditive(weight)`.
    fn accumulate_additive(&mut self, weight: f64) {
        let offset = self.value_size * ADD;
        if self.cumulative_weight_additive == 0.0 {
            self.set_identity();
        }
        self.mix_additive(offset, 0, weight);
        self.cumulative_weight_additive += weight;
    }

    /// `apply(accuIndex)`: the mixed value written to the property, when it changed.
    fn apply(&mut self, three: &mut Three, accu_index: usize) {
        let stride = self.value_size;
        let offset = accu_index * stride + stride;
        let weight = self.cumulative_weight;
        let weight_additive = self.cumulative_weight_additive;
        self.cumulative_weight = 0.0;
        self.cumulative_weight_additive = 0.0;
        if weight < 1.0 {
            self.mix(offset, stride * ORIG, 1.0 - weight);
        }
        if weight_additive > 0.0 {
            self.mix_additive(offset, ADD * stride, 1.0);
        }
        let changed = (stride..stride + stride).any(|i| match &self.buffer {
            Buffer::Numbers(b) => b[i] != b[i + stride],
            Buffer::Values(b) => !strict_eq(&b[i], &b[i + stride]),
        });
        if changed {
            self.binding.set_value(three, &self.buffer, offset);
        }
    }

    /// `saveOriginalState()`.
    fn save_original_state(&mut self, three: &Three) {
        let stride = self.value_size;
        let orig = stride * ORIG;
        self.binding.get_value(three, &mut self.buffer, orig);
        for i in stride..orig {
            let v = self.buffer.value(orig + (i % stride));
            self.buffer.put_raw(i, v);
        }
        self.set_identity();
        self.cumulative_weight = 0.0;
        self.cumulative_weight_additive = 0.0;
    }

    /// `restoreOriginalState()`.
    fn restore_original_state(&mut self, three: &mut Three) {
        let orig = self.value_size * ORIG;
        self.binding.set_value(three, &self.buffer, orig);
    }
}

impl Buffer {
    /// A copy between slots of the same buffer (no conversion: the value is already the slot's).
    fn put_raw(&mut self, i: usize, v: Value) {
        match self {
            Buffer::Numbers(b) => b[i] = v.as_num().unwrap_or(f64::NAN),
            Buffer::Values(b) => b[i] = v,
        }
    }
}

fn quat(b: &[f64], at: usize) -> [f64; 4] {
    [b[at], b[at + 1], b[at + 2], b[at + 3]]
}

// ── Actions ─────────────────────────────────────────────────────────────────────────────────────

/// A mixer event (`dispatchEvent`): only `finished` has a listener in the app.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Event {
    Finished,
    Loop,
}

/// An `AnimationAction`.
#[derive(Debug, Clone)]
struct Action {
    clip_id: u64,
    clip: Arc<Clip>,
    blend_mode: f64,
    /// Each track's interpolant.
    interpolants: Vec<Interpolant>,
    settings: Endings,
    /// Each track's mixer binding.
    bindings: Vec<Option<usize>>,
    cache_index: Option<usize>,
    by_clip_cache_index: Option<usize>,
    time_scale_interpolant: Option<usize>,
    restore_time_scale: Option<f64>,
    weight_interpolant: Option<usize>,
    loop_mode: f64,
    loop_count: f64,
    start_time: Option<f64>,
    time: f64,
    time_scale: f64,
    effective_time_scale: f64,
    weight: f64,
    effective_weight: f64,
    repetitions: f64,
    paused: bool,
    enabled: bool,
    clamp_when_finished: bool,
    zero_slope_at_start: bool,
    zero_slope_at_end: bool,
}

impl Action {
    fn new(clip_id: u64, clip: Arc<Clip>, blend_mode: f64) -> Action {
        let interpolants = clip.tracks.iter().map(track_interpolant).collect();
        let n = clip.tracks.len();
        Action {
            clip_id,
            clip,
            blend_mode,
            interpolants,
            settings: DEFAULT_ENDINGS,
            bindings: vec![None; n],
            cache_index: None,
            by_clip_cache_index: None,
            time_scale_interpolant: None,
            restore_time_scale: None,
            weight_interpolant: None,
            loop_mode: LOOP_REPEAT,
            loop_count: -1.0,
            start_time: None,
            time: 0.0,
            time_scale: 1.0,
            effective_time_scale: 1.0,
            weight: 1.0,
            effective_weight: 1.0,
            repetitions: f64::INFINITY,
            paused: false,
            enabled: true,
            clamp_when_finished: false,
            zero_slope_at_start: true,
            zero_slope_at_end: true,
        }
    }

    /// `_setEndings(atStart, atEnd, pingPong)`.
    fn set_endings(&mut self, at_start: bool, at_end: bool, ping_pong: bool) {
        if ping_pong {
            self.settings = Endings { start: ZERO_SLOPE_ENDING, end: ZERO_SLOPE_ENDING };
        } else {
            self.settings.start = if at_start {
                if self.zero_slope_at_start { ZERO_SLOPE_ENDING } else { ZERO_CURVATURE_ENDING }
            } else {
                WRAP_AROUND_ENDING
            };
            self.settings.end = if at_end {
                if self.zero_slope_at_end { ZERO_SLOPE_ENDING } else { ZERO_CURVATURE_ENDING }
            } else {
                WRAP_AROUND_ENDING
            };
        }
    }

    /// `_updateTime(deltaTime)`: the clip time to sample, and what the mixer dispatched.
    fn update_time(&mut self, delta_time: f64, events: &mut Vec<Event>) -> f64 {
        let duration = self.clip.duration;
        let loop_mode = self.loop_mode;
        let mut time = self.time + delta_time;
        let mut loop_count = self.loop_count;
        let ping_pong = loop_mode == LOOP_PING_PONG;
        let odd = |n: f64| to_int32(n) & 1 == 1;
        if delta_time == 0.0 {
            if loop_count == -1.0 {
                return time;
            }
            return if ping_pong && odd(loop_count) { duration - time } else { time };
        }
        if loop_mode == LOOP_ONCE {
            if loop_count == -1.0 {
                self.loop_count = 0.0;
                self.set_endings(true, true, false);
            }
            'handle_stop: {
                if time >= duration {
                    time = duration;
                } else if time < 0.0 {
                    time = 0.0;
                } else {
                    self.time = time;
                    break 'handle_stop;
                }
                if self.clamp_when_finished {
                    self.paused = true;
                } else {
                    self.enabled = false;
                }
                self.time = time;
                events.push(Event::Finished);
            }
        } else {
            if loop_count == -1.0 {
                if delta_time >= 0.0 {
                    loop_count = 0.0;
                    self.set_endings(true, self.repetitions == 0.0, ping_pong);
                } else {
                    self.set_endings(self.repetitions == 0.0, true, ping_pong);
                }
            }
            if time >= duration || time < 0.0 {
                let loop_delta = (time / duration).floor();
                time -= duration * loop_delta;
                loop_count += loop_delta.abs();
                let pending = self.repetitions - loop_count;
                if pending <= 0.0 {
                    if self.clamp_when_finished {
                        self.paused = true;
                    } else {
                        self.enabled = false;
                    }
                    time = if delta_time > 0.0 { duration } else { 0.0 };
                    self.time = time;
                    events.push(Event::Finished);
                } else {
                    if pending == 1.0 {
                        let at_start = delta_time < 0.0;
                        self.set_endings(at_start, !at_start, ping_pong);
                    } else {
                        self.set_endings(false, false, ping_pong);
                    }
                    self.loop_count = loop_count;
                    self.time = time;
                    events.push(Event::Loop);
                }
            } else {
                self.loop_count = loop_count;
                self.time = time;
            }
            if ping_pong && odd(loop_count) {
                return duration - time;
            }
        }
        time
    }
}

/// A control interpolant: a linear one over two times and two values, all `Float32Array`s, into
/// a `Float32Array(1)`.
#[derive(Debug, Clone)]
struct Control {
    times: [f32; 2],
    values: [f32; 2],
    cached_index: isize,
    cache_index: usize,
}

impl Control {
    /// `evaluate(time)[0]`.
    fn evaluate(&mut self, t: f64) -> f64 {
        let mut i = Interpolant::new(Method::Linear, self.times.as_slice().into(), self.values.as_slice().into(), 1);
        i.cached_index = self.cached_index;
        let mut out = [0.0];
        i.evaluate(t, DEFAULT_ENDINGS, &mut out);
        self.cached_index = i.cached_index;
        f64::from(out[0] as f32)
    }
}

/// `actionsForClip`.
#[derive(Debug, Clone, Default)]
struct ForClip {
    known: Vec<usize>,
    by_root: IndexMap<u32, usize>,
}

/// An `AnimationMixer` on one root (an object id: three's `root.uuid`). Its actions, bindings and
/// control interpolants live in arenas; the lists three swaps hold their indices.
#[derive(Debug, Clone)]
pub struct Mixer {
    root: u32,
    pub time: f64,
    pub time_scale: f64,
    accu_index: usize,
    all_actions: Vec<Action>,
    actions: Vec<usize>,
    n_active_actions: usize,
    actions_by_clip: IndexMap<u64, ForClip>,
    all_bindings: Vec<PropertyMixer>,
    bindings: Vec<usize>,
    n_active_bindings: usize,
    bindings_by_root: IndexMap<u32, IndexMap<String, usize>>,
    all_controls: Vec<Control>,
    controls: Vec<usize>,
    n_active_controls: usize,
}

/// An action of a [`Mixer`]: its index there.
pub type ActionId = usize;

impl Mixer {
    /// `new AnimationMixer(root)`.
    pub fn new(root: u32) -> Mixer {
        Mixer {
            root,
            time: 0.0,
            time_scale: 1.0,
            accu_index: 0,
            all_actions: Vec::new(),
            actions: Vec::new(),
            n_active_actions: 0,
            actions_by_clip: IndexMap::new(),
            all_bindings: Vec::new(),
            bindings: Vec::new(),
            n_active_bindings: 0,
            bindings_by_root: IndexMap::new(),
            all_controls: Vec::new(),
            controls: Vec::new(),
            n_active_controls: 0,
        }
    }

    pub fn root(&self) -> u32 {
        self.root
    }

    /// `action.time`.
    pub fn action_time(&self, a: ActionId) -> f64 {
        self.all_actions[a].time
    }

    /// `action.setLoop(mode, repetitions)`.
    pub fn set_loop(&mut self, a: ActionId, mode: f64, repetitions: f64) {
        let action = &mut self.all_actions[a];
        action.loop_mode = mode;
        action.repetitions = repetitions;
    }

    /// `action.clampWhenFinished = clamp`.
    pub fn set_clamp_when_finished(&mut self, a: ActionId, clamp: bool) {
        self.all_actions[a].clamp_when_finished = clamp;
    }

    /// `mixer.clipAction(clip)`: the action for `clip` on the mixer's root, made and bound once.
    ///
    /// # Errors
    /// A track name three can't parse (it throws).
    pub fn clip_action(&mut self, three: &Three, clip_id: u64) -> Result<Option<ActionId>, String> {
        let Some(clip) = three.clips.get(&clip_id).cloned() else { return Ok(None) };
        let root = self.root;
        let blend_mode = clip.blend_mode;
        let mut prototype = None;
        if let Some(for_clip) = self.actions_by_clip.get(&clip_id) {
            if let Some(&existing) = for_clip.by_root.get(&root)
                && self.all_actions[existing].blend_mode == blend_mode
            {
                return Ok(Some(existing));
            }
            prototype = for_clip.known.first().copied();
        }
        let action = self.all_actions.len();
        self.all_actions.push(Action::new(clip_id, clip, blend_mode));
        self.bind_action(three, action, prototype)?;
        self.add_inactive_action(action, clip_id, root);
        Ok(Some(action))
    }

    /// `mixer.existingAction(clip)`.
    pub fn existing_action(&self, clip_id: u64) -> Option<ActionId> {
        self.actions_by_clip.get(&clip_id)?.by_root.get(&self.root).copied()
    }

    /// `_bindAction(action, prototypeAction)`.
    fn bind_action(&mut self, three: &Three, a: ActionId, prototype: Option<ActionId>) -> Result<(), String> {
        let root = self.root;
        let tracks = self.all_actions[a].clip.tracks.clone();
        self.bindings_by_root.entry(root).or_default();
        for (i, track) in tracks.iter().enumerate() {
            let existing = self.bindings_by_root.get(&root).and_then(|m| m.get(&track.name)).copied();
            if let Some(b) = existing {
                self.all_bindings[b].reference_count += 1;
                self.all_actions[a].bindings[i] = Some(b);
            } else {
                if let Some(b) = self.all_actions[a].bindings[i] {
                    if self.all_bindings[b].cache_index.is_none() {
                        self.all_bindings[b].reference_count += 1;
                        self.add_inactive_binding(b, root, &track.name);
                    }
                    continue;
                }
                let parsed = match prototype.and_then(|p| self.all_actions[p].bindings[i]) {
                    Some(pb) => self.all_bindings[pb].binding.parsed.clone(),
                    None => parse_track_name(&track.name)?,
                };
                let size = track.value_size();
                let binding = Binding::new(three, root, &track.name, parsed);
                let b = self.all_bindings.len();
                self.all_bindings.push(PropertyMixer::new(binding, track.kind, size as usize));
                self.all_bindings[b].reference_count += 1;
                self.add_inactive_binding(b, root, &track.name);
                self.all_actions[a].bindings[i] = Some(b);
            }
        }
        Ok(())
    }

    /// `_activateAction(action)` (`play()`).
    pub fn play(&mut self, three: &Three, a: ActionId) -> Result<(), String> {
        if self.is_active(a) {
            return Ok(());
        }
        if self.all_actions[a].cache_index.is_none() {
            let clip_id = self.all_actions[a].clip_id;
            let prototype = self.actions_by_clip.get(&clip_id).and_then(|f| f.known.first().copied());
            self.bind_action(three, a, prototype)?;
            self.add_inactive_action(a, clip_id, self.root);
        }
        for b in self.all_actions[a].bindings.clone().into_iter().flatten() {
            let binding = &mut self.all_bindings[b];
            binding.use_count += 1;
            if binding.use_count == 1 {
                self.lend_binding(b);
                self.all_bindings[b].save_original_state(three);
            }
        }
        self.lend_action(a);
        Ok(())
    }

    /// `_deactivateAction(action)`.
    fn deactivate(&mut self, three: &mut Three, a: ActionId) {
        if !self.is_active(a) {
            return;
        }
        for b in self.all_actions[a].bindings.clone().into_iter().flatten() {
            let binding = &mut self.all_bindings[b];
            binding.use_count -= 1;
            if binding.use_count == 0 {
                binding.restore_original_state(three);
                self.take_back_binding(b);
            }
        }
        self.take_back_action(a);
    }

    /// `action.stop()`.
    pub fn stop(&mut self, three: &mut Three, a: ActionId) {
        self.deactivate(three, a);
        self.reset(a);
    }

    /// `action.reset()`.
    pub fn reset(&mut self, a: ActionId) {
        let action = &mut self.all_actions[a];
        action.paused = false;
        action.enabled = true;
        action.time = 0.0;
        action.loop_count = -1.0;
        action.start_time = None;
        self.stop_fading(a);
        self.stop_warping(a);
    }

    /// `action.stopFading()`.
    fn stop_fading(&mut self, a: ActionId) {
        if let Some(c) = self.all_actions[a].weight_interpolant.take() {
            self.take_back_control(c);
        }
    }

    /// `action.stopWarping()`.
    fn stop_warping(&mut self, a: ActionId) {
        if let Some(c) = self.all_actions[a].time_scale_interpolant.take() {
            self.take_back_control(c);
        }
        self.all_actions[a].restore_time_scale = None;
    }

    /// `_scheduleFading(duration, weightNow, weightThen)`.
    fn schedule_fading(&mut self, a: ActionId, duration: f64, now_weight: f64, then_weight: f64) {
        let now = self.time;
        let c = match self.all_actions[a].weight_interpolant {
            Some(c) => c,
            None => {
                let c = self.lend_control();
                self.all_actions[a].weight_interpolant = Some(c);
                c
            }
        };
        let ctl = &mut self.all_controls[c];
        ctl.times[0] = now as f32;
        ctl.values[0] = now_weight as f32;
        ctl.times[1] = (now + duration) as f32;
        ctl.values[1] = then_weight as f32;
    }

    /// `fadeOut.crossFadeTo(fadeIn, duration, false)`.
    pub fn cross_fade_to(&mut self, fade_out: ActionId, fade_in: ActionId, duration: f64) {
        self.schedule_fading(fade_out, duration, 1.0, 0.0);
        self.schedule_fading(fade_in, duration, 0.0, 1.0);
    }

    /// `mixer.stopAllAction()`.
    pub fn stop_all_action(&mut self, three: &mut Three) {
        for i in (0..self.n_active_actions).rev() {
            let a = self.actions[i];
            self.stop(three, a);
        }
    }

    /// `mixer.setTime(time)`: every action from its start, played to `time`.
    pub fn set_time(&mut self, three: &mut Three, time: f64) -> Vec<Event> {
        self.time = 0.0;
        for a in self.actions.clone() {
            self.all_actions[a].time = 0.0;
        }
        self.update(three, time)
    }

    /// `mixer.update(deltaTime)`: what the mixer dispatched while it ran.
    pub fn update(&mut self, three: &mut Three, delta_time: f64) -> Vec<Event> {
        let delta_time = delta_time * self.time_scale;
        self.time += delta_time;
        let time = self.time;
        let direction = if delta_time.is_nan() || delta_time == 0.0 { delta_time } else { delta_time.signum() };
        self.accu_index ^= 1;
        let accu = self.accu_index;
        let mut events = Vec::new();
        for i in 0..self.n_active_actions {
            let a = self.actions[i];
            self.update_action(a, time, delta_time, direction, accu, &mut events);
        }
        for i in 0..self.n_active_bindings {
            let b = self.bindings[i];
            self.all_bindings[b].apply(three, accu);
        }
        events
    }

    /// `action._update(time, deltaTime, timeDirection, accuIndex)`.
    fn update_action(
        &mut self,
        a: ActionId,
        time: f64,
        delta_time: f64,
        direction: f64,
        accu: usize,
        events: &mut Vec<Event>,
    ) {
        if !self.all_actions[a].enabled {
            self.update_weight(a, time);
            return;
        }
        let mut delta_time = delta_time;
        if let Some(start) = self.all_actions[a].start_time {
            let running = (time - start) * direction;
            if running < 0.0 || direction == 0.0 {
                delta_time = 0.0;
            } else {
                self.all_actions[a].start_time = None;
                delta_time = direction * running;
            }
        }
        delta_time *= self.update_time_scale(a, time);
        let clip_time = self.all_actions[a].update_time(delta_time, events);
        let weight = self.update_weight(a, time);
        if weight > 0.0 {
            let additive = self.all_actions[a].blend_mode == ADDITIVE_BLEND;
            let settings = self.all_actions[a].settings;
            let tracks = self.all_actions[a].clip.clone();
            for j in 0..self.all_actions[a].interpolants.len() {
                let Some(b) = self.all_actions[a].bindings[j] else { continue };
                let mixer = &mut self.all_bindings[b];
                let interp = &mut self.all_actions[a].interpolants[j];
                match &mut mixer.buffer {
                    Buffer::Numbers(buffer) => {
                        let n = interp.value_size.min(buffer.len());
                        interp.evaluate(clip_time, settings, &mut buffer[..n]);
                    }
                    Buffer::Values(buffer) => {
                        let key = match interp.locate(clip_time, settings) {
                            Loc::Copy(i) => i,
                            Loc::Interval(i1, _, _) => i1 - 1,
                        };
                        copy_values(&tracks.tracks[j], key, buffer);
                    }
                }
                if additive {
                    mixer.accumulate_additive(weight);
                } else {
                    mixer.accumulate(accu, weight);
                }
            }
        }
    }

    /// `action._updateWeight(time)`.
    fn update_weight(&mut self, a: ActionId, time: f64) -> f64 {
        let mut weight = 0.0;
        if self.all_actions[a].enabled {
            weight = self.all_actions[a].weight;
            if let Some(c) = self.all_actions[a].weight_interpolant {
                let v = self.all_controls[c].evaluate(time);
                weight *= v;
                if time > f64::from(self.all_controls[c].times[1]) {
                    self.stop_fading(a);
                    if v == 0.0 {
                        self.all_actions[a].enabled = false;
                    }
                }
            }
        }
        self.all_actions[a].effective_weight = weight;
        weight
    }

    /// `action._updateTimeScale(time)`.
    fn update_time_scale(&mut self, a: ActionId, time: f64) -> f64 {
        let mut time_scale = 0.0;
        if !self.all_actions[a].paused {
            time_scale = self.all_actions[a].time_scale;
            if let Some(c) = self.all_actions[a].time_scale_interpolant {
                let v = self.all_controls[c].evaluate(time);
                time_scale *= v;
                if time > f64::from(self.all_controls[c].times[1]) {
                    if time_scale == 0.0 {
                        self.all_actions[a].paused = true;
                    } else {
                        if let Some(r) = self.all_actions[a].restore_time_scale {
                            time_scale = r;
                        }
                        self.all_actions[a].time_scale = time_scale;
                    }
                    self.stop_warping(a);
                }
            }
        }
        self.all_actions[a].effective_time_scale = time_scale;
        time_scale
    }

    /// `mixer.uncacheRoot(root)`: its actions and bindings forgotten, the bindings' properties
    /// put back as they were.
    pub fn uncache_root(&mut self, three: &mut Three) {
        let root = self.root;
        let clips: Vec<u64> = self.actions_by_clip.keys().copied().collect();
        for clip in clips {
            let action = self.actions_by_clip.get(&clip).and_then(|f| f.by_root.get(&root).copied());
            if let Some(a) = action {
                self.deactivate(three, a);
                self.remove_inactive_action(a);
            }
        }
        if let Some(by_name) = self.bindings_by_root.get(&root).cloned() {
            for (_, b) in by_name {
                self.all_bindings[b].restore_original_state(three);
                self.remove_inactive_binding(b);
            }
        }
    }

    fn is_active(&self, a: ActionId) -> bool {
        self.all_actions[a].cache_index.is_some_and(|i| i < self.n_active_actions)
    }

    fn add_inactive_action(&mut self, a: ActionId, clip_id: u64, root: u32) {
        let for_clip = self.actions_by_clip.entry(clip_id).or_default();
        self.all_actions[a].by_clip_cache_index = Some(for_clip.known.len());
        for_clip.known.push(a);
        for_clip.by_root.insert(root, a);
        self.all_actions[a].cache_index = Some(self.actions.len());
        self.actions.push(a);
    }

    fn remove_inactive_action(&mut self, a: ActionId) {
        let Some(cache_index) = self.all_actions[a].cache_index else { return };
        let last = *self.actions.last().unwrap_or(&a);
        self.all_actions[last].cache_index = Some(cache_index);
        self.actions[cache_index] = last;
        self.actions.pop();
        self.all_actions[a].cache_index = None;
        let clip_id = self.all_actions[a].clip_id;
        if let Some(for_clip) = self.actions_by_clip.get_mut(&clip_id) {
            let last_known = *for_clip.known.last().unwrap_or(&a);
            let by_clip = self.all_actions[a].by_clip_cache_index.unwrap_or(0);
            self.all_actions[last_known].by_clip_cache_index = Some(by_clip);
            for_clip.known[by_clip] = last_known;
            for_clip.known.pop();
            self.all_actions[a].by_clip_cache_index = None;
            for_clip.by_root.shift_remove(&self.root);
            if for_clip.known.is_empty() {
                self.actions_by_clip.shift_remove(&clip_id);
            }
        }
        for b in self.all_actions[a].bindings.clone().into_iter().flatten() {
            self.all_bindings[b].reference_count -= 1;
            if self.all_bindings[b].reference_count == 0 {
                self.remove_inactive_binding(b);
            }
        }
    }

    fn lend_action(&mut self, a: ActionId) {
        let prev = self.all_actions[a].cache_index.unwrap_or(0);
        let last_active = self.n_active_actions;
        self.n_active_actions += 1;
        let first_inactive = self.actions[last_active];
        self.all_actions[a].cache_index = Some(last_active);
        self.actions[last_active] = a;
        self.all_actions[first_inactive].cache_index = Some(prev);
        self.actions[prev] = first_inactive;
    }

    fn take_back_action(&mut self, a: ActionId) {
        let prev = self.all_actions[a].cache_index.unwrap_or(0);
        self.n_active_actions -= 1;
        let first_inactive = self.n_active_actions;
        let last_active = self.actions[first_inactive];
        self.all_actions[a].cache_index = Some(first_inactive);
        self.actions[first_inactive] = a;
        self.all_actions[last_active].cache_index = Some(prev);
        self.actions[prev] = last_active;
    }

    fn add_inactive_binding(&mut self, b: usize, root: u32, track_name: &str) {
        self.bindings_by_root.entry(root).or_default().insert(track_name.to_owned(), b);
        self.all_bindings[b].cache_index = Some(self.bindings.len());
        self.bindings.push(b);
    }

    fn remove_inactive_binding(&mut self, b: usize) {
        let root = self.all_bindings[b].binding.root;
        let track_name = self.all_bindings[b].binding.path.clone();
        let Some(cache_index) = self.all_bindings[b].cache_index else { return };
        let last = *self.bindings.last().unwrap_or(&b);
        self.all_bindings[last].cache_index = Some(cache_index);
        self.bindings[cache_index] = last;
        self.bindings.pop();
        if let Some(by_name) = self.bindings_by_root.get_mut(&root) {
            by_name.shift_remove(&track_name);
            if by_name.is_empty() {
                self.bindings_by_root.shift_remove(&root);
            }
        }
    }

    fn lend_binding(&mut self, b: usize) {
        let prev = self.all_bindings[b].cache_index.unwrap_or(0);
        let last_active = self.n_active_bindings;
        self.n_active_bindings += 1;
        let first_inactive = self.bindings[last_active];
        self.all_bindings[b].cache_index = Some(last_active);
        self.bindings[last_active] = b;
        self.all_bindings[first_inactive].cache_index = Some(prev);
        self.bindings[prev] = first_inactive;
    }

    fn take_back_binding(&mut self, b: usize) {
        let prev = self.all_bindings[b].cache_index.unwrap_or(0);
        self.n_active_bindings -= 1;
        let first_inactive = self.n_active_bindings;
        let last_active = self.bindings[first_inactive];
        self.all_bindings[b].cache_index = Some(first_inactive);
        self.bindings[first_inactive] = b;
        self.all_bindings[last_active].cache_index = Some(prev);
        self.bindings[prev] = last_active;
    }

    /// `_lendControlInterpolant()`: the next spare one, or a new one.
    fn lend_control(&mut self) -> usize {
        let last_active = self.n_active_controls;
        self.n_active_controls += 1;
        if let Some(&c) = self.controls.get(last_active) {
            return c;
        }
        let c = self.all_controls.len();
        self.all_controls.push(Control {
            times: [0.0; 2],
            values: [0.0; 2],
            cached_index: 0,
            cache_index: last_active,
        });
        self.controls.push(c);
        c
    }

    /// `_takeBackControlInterpolant(interpolant)`.
    fn take_back_control(&mut self, c: usize) {
        let prev = self.all_controls[c].cache_index;
        self.n_active_controls -= 1;
        let first_inactive = self.n_active_controls;
        let last_active = self.controls[first_inactive];
        self.all_controls[c].cache_index = first_inactive;
        self.controls[first_inactive] = c;
        self.all_controls[last_active].cache_index = prev;
        self.controls[prev] = last_active;
    }
}

/// `DiscreteInterpolant.copySampleValue_(key)` over a bool or string track's plain array.
fn copy_values(track: &Track, key: isize, buffer: &mut [Value]) {
    let TrackValues::Other(values) = &track.values else { return };
    let size = track.value_size() as usize;
    for (i, slot) in buffer.iter_mut().take(size).enumerate() {
        let at = usize::try_from(key).ok().map(|k| k * size + i);
        *slot = at.and_then(|at| values.get(at)).cloned().unwrap_or(Value::Undefined);
    }
}

/// `clips.find`/`pickClip` (services/visual/animation.ts): a clip by its number from 0, or its
/// name (any case); anything else, or nothing, the first.
pub fn pick_clip(three: &Three, clips: &[u64], want: &Value) -> Option<u64> {
    if clips.is_empty() {
        return None;
    }
    if let Value::Num(n) = want
        && n.is_finite()
    {
        let last = (clips.len() - 1) as f64;
        let i = js_max(0.0, latch_value::number::js_min(last, n.floor()));
        return clips.get(i as usize).copied();
    }
    let name = match want {
        Value::Str(s) => js_trim(s).to_owned(),
        _ => String::new(),
    };
    if name.is_empty() {
        return clips.first().copied();
    }
    if name.bytes().all(|b| b.is_ascii_digit()) {
        return pick_clip(three, clips, &Value::Num(to_number(&Value::Str(name))));
    }
    let name_of = |c: &u64| three.clips.get(c).map(|c| c.name.clone()).unwrap_or_default();
    let lower = jsstr::to_lower(&name);
    clips
        .iter()
        .find(|c| name_of(c) == name)
        .or_else(|| clips.iter().find(|c| jsstr::to_lower(&name_of(c)) == lower))
        .or(clips.first())
        .copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn track_names_parse_as_three_parses_them() {
        let p = parse_track_name("Body.position").unwrap();
        assert_eq!(
            (p.node_name.as_deref(), p.object_name.as_deref(), p.property_name.as_str()),
            (Some("Body"), None, "position")
        );
        let p = parse_track_name("Arm.material.opacity").unwrap();
        assert_eq!(
            (p.node_name.as_deref(), p.object_name.as_deref(), p.property_name.as_str()),
            (Some("Arm"), Some("material"), "opacity")
        );
        let p = parse_track_name(".scale").unwrap();
        assert_eq!((p.node_name, p.property_name.as_str()), (None, "scale"));
        let p = parse_track_name("Mesh.morphTargetInfluences[smile]").unwrap();
        assert_eq!(p.property_index.as_deref(), Some("smile"));
        assert_eq!(parse_track_name("nodot").unwrap_err(), "THREE.PropertyBinding: Cannot parse trackName: nodot");
    }

    #[test]
    fn names_are_sanitised_as_three_does() {
        assert_eq!(sanitize_node_name("Clip demo"), "Clip_demo");
        assert_eq!(sanitize_node_name("a.b:c/d[e]"), "abcde");
        assert_eq!(sanitize_node_name("tab\there\u{a0}"), "tab_here_");
    }

    #[test]
    fn a_root_with_a_skeleton_finds_its_bones_before_its_other_objects() {
        let mut three = Three::default();
        let [root, prim, bone] = [("Group", ""), ("Object3D", "Knee"), ("Bone", "Knee")].map(|(kind, name)| {
            let id = three.make(kind);
            three.get_mut(id).unwrap().set("name", Value::Str(name.into()));
            id
        });
        three.add(root, prim);
        three.add(root, bone);
        assert_eq!(find_node(&three, root, Some("Knee")), Some(prim));
        let mut skeleton = latch_value::Map::new();
        skeleton.insert("bones".into(), Value::array(vec![crate::three::handle(bone)]));
        three.get_mut(root).unwrap().set("skeleton", Value::object(skeleton));
        assert_eq!(find_node(&three, root, Some("Knee")), Some(bone));
        // A copy is a plain group again.
        let copy = three.clone_object(root).unwrap();
        assert_eq!(find_node(&three, copy, Some("Knee")), Some(three.get(copy).unwrap().children[0]));
    }

    #[test]
    fn a_linear_track_interpolates_and_holds_its_ends() {
        let mut i = Interpolant::new(Method::Linear, vec![0.0, 1.0, 2.0].into(), vec![0.0, 10.0, 30.0].into(), 1);
        let mut out = [0.0];
        for (t, want) in [(0.5, 5.0), (1.5, 20.0), (3.0, 30.0), (-1.0, 0.0), (0.25, 2.5), (f64::NAN, 30.0)] {
            i.evaluate(t, DEFAULT_ENDINGS, &mut out);
            assert_eq!(out[0], want, "at {t}");
        }
    }
}
