//! `avatar-face` (registry/characters/avatar-face, Face → Avatar): a tracked face's ARKit
//! blendshapes become the avatar's VRM presets (solved together from `@hackbuild/rig`'s table, as
//! `logic.ts`'s `FaceSolver`), or the ARKit names themselves for Perfect Sync; its head rotation
//! turns the neck and head, added to the pose.

use latch_core::registry::{Parity, Ported};
use latch_core::three::math::{self, Quat};
use latch_core::three::vrm::Release;
use latch_core::three::{Three, handle, id_of};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, js_pow, to_number};
use latch_value::{Value, math as m};

/// The presets a face drives (`FACE_PRESETS`).
const FACE_PRESETS: [&str; 15] = [
    "happy",
    "angry",
    "sad",
    "surprised",
    "aa",
    "ih",
    "ou",
    "ee",
    "oh",
    "blinkLeft",
    "blinkRight",
    "lookUp",
    "lookDown",
    "lookLeft",
    "lookRight",
];

/// Presets it holds at 0 while tracking, so nothing before it shows through.
const HELD: [&str; 2] = ["relaxed", "blink"];

/// `ARKIT_COMPOSITES` (@hackbuild/rig/expressions), for the presets above.
fn composite(preset: &str) -> &'static [(&'static str, f64)] {
    match preset {
        "happy" => &[
            ("mouthSmileLeft", 0.8),
            ("mouthSmileRight", 0.8),
            ("cheekSquintLeft", 0.35),
            ("cheekSquintRight", 0.35),
            ("eyeSquintLeft", 0.2),
            ("eyeSquintRight", 0.2),
        ],
        "angry" => &[
            ("browDownLeft", 0.9),
            ("browDownRight", 0.9),
            ("noseSneerLeft", 0.4),
            ("noseSneerRight", 0.4),
            ("mouthPressLeft", 0.4),
            ("mouthPressRight", 0.4),
        ],
        "sad" => &[("browInnerUp", 0.8), ("mouthFrownLeft", 0.7), ("mouthFrownRight", 0.7), ("mouthShrugLower", 0.3)],
        "surprised" => &[
            ("browInnerUp", 0.8),
            ("browOuterUpLeft", 0.8),
            ("browOuterUpRight", 0.8),
            ("eyeWideLeft", 0.7),
            ("eyeWideRight", 0.7),
            ("jawOpen", 0.3),
        ],
        "aa" => &[("jawOpen", 0.7), ("mouthLowerDownLeft", 0.2), ("mouthLowerDownRight", 0.2)],
        "ih" => &[
            ("jawOpen", 0.25),
            ("mouthSmileLeft", 0.25),
            ("mouthSmileRight", 0.25),
            ("mouthStretchLeft", 0.2),
            ("mouthStretchRight", 0.2),
        ],
        "ou" => &[("mouthPucker", 0.85), ("jawOpen", 0.15)],
        "ee" => &[("mouthStretchLeft", 0.55), ("mouthStretchRight", 0.55), ("jawOpen", 0.2)],
        "oh" => &[("mouthFunnel", 0.7), ("jawOpen", 0.45)],
        "blinkLeft" => &[("eyeBlinkLeft", 1.0)],
        "blinkRight" => &[("eyeBlinkRight", 1.0)],
        "lookUp" => &[("eyeLookUpLeft", 1.0), ("eyeLookUpRight", 1.0)],
        "lookDown" => &[("eyeLookDownLeft", 1.0), ("eyeLookDownRight", 1.0)],
        "lookLeft" => &[("eyeLookOutLeft", 1.0), ("eyeLookInRight", 1.0)],
        "lookRight" => &[("eyeLookInLeft", 1.0), ("eyeLookOutRight", 1.0)],
        _ => &[],
    }
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    let mut s = 0.0;
    for i in 0..a.len() {
        s += a[i] * b[i];
    }
    s
}

/// `FaceSolver`: bounded least squares over the presets, a few projected gradient steps a frame
/// from the last answer.
struct FaceSolver {
    shapes: Vec<&'static str>,
    cols: Vec<Vec<f64>>,
    ata: Vec<f64>,
    lipschitz: f64,
    weights: Vec<f64>,
}

impl FaceSolver {
    fn new() -> FaceSolver {
        let mut shapes: Vec<&'static str> = Vec::new();
        for p in FACE_PRESETS {
            for (s, _) in composite(p) {
                if !shapes.contains(s) {
                    shapes.push(s);
                }
            }
        }
        let cols: Vec<Vec<f64>> = FACE_PRESETS
            .iter()
            .map(|p| {
                let mut c = vec![0.0; shapes.len()];
                for (s, w) in composite(p) {
                    let i = shapes.iter().position(|x| x == s).expect("listed above");
                    c[i] += w;
                }
                c
            })
            .collect();
        let n = FACE_PRESETS.len();
        let mut ata = vec![0.0; n * n];
        for i in 0..n {
            for j in 0..n {
                ata[i * n + j] = dot(&cols[i], &cols[j]);
            }
        }
        let mut solver = FaceSolver { shapes, cols, ata, lipschitz: 1.0, weights: vec![0.0; n] };
        // Largest eigenvalue of AᵀA by power iteration: 1/L is a step that always converges.
        let mut v = vec![1.0; n];
        let mut lambda = 1.0;
        for _ in 0..50 {
            let w = solver.mul(&v);
            let l = dot(&w, &w).sqrt();
            lambda = if l == 0.0 || l.is_nan() { 1.0 } else { l };
            v = w.iter().map(|x| x / lambda).collect();
        }
        solver.lipschitz = lambda;
        solver
    }

    fn mul(&self, v: &[f64]) -> Vec<f64> {
        let n = FACE_PRESETS.len();
        (0..n)
            .map(|i| {
                let mut s = 0.0;
                for (j, vj) in v.iter().enumerate() {
                    s += self.ata[i * n + j] * vj;
                }
                s
            })
            .collect()
    }

    /// `solve(scores, 30)`.
    fn solve(&mut self, score: impl Fn(&str) -> Value) -> &[f64] {
        let s: Vec<f64> = self
            .shapes
            .iter()
            .map(|name| {
                let v = match score(name) {
                    v if v.is_nullish() => 0.0,
                    v => to_number(&v),
                };
                js_min(1.0, js_max(0.0, v))
            })
            .collect();
        let atb: Vec<f64> = self.cols.iter().map(|c| dot(c, &s)).collect();
        for _ in 0..30 {
            let g = self.mul(&self.weights);
            for i in 0..self.weights.len() {
                self.weights[i] = js_min(1.0, js_max(0.0, self.weights[i] - (g[i] - atb[i]) / self.lipschitz));
            }
        }
        &self.weights
    }
}

/// `ease(cur, goal, smoothing, dt)`.
pub(crate) fn ease(cur: f64, goal: f64, smoothing: f64, dt: f64) -> f64 {
    let keep = js_pow(js_min(0.99, js_max(0.0, smoothing)), dt * 60.0);
    goal + (cur - goal) * keep
}

/// `Object.entries(v)` of a wired object (an array's indices, as JavaScript gives them).
fn entries(v: &Value) -> Vec<(String, Value)> {
    match v {
        Value::Object(o) => o.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        Value::Array(a) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        _ => Vec::new(),
    }
}

/// `mirrorShapes`: Left and Right swapped in the names, keys in JavaScript's order (a key set
/// again keeps its place).
pub(crate) fn mirror_shapes(scores: &[(String, Value)]) -> Vec<(String, Value)> {
    let mut out: Vec<(String, Value)> = Vec::new();
    for (name, v) in scores {
        let swapped = if let Some(base) = name.strip_suffix("Left") {
            format!("{base}Right")
        } else if let Some(base) = name.strip_suffix("Right") {
            format!("{base}Left")
        } else {
            name.clone()
        };
        match out.iter_mut().find(|(k, _)| *k == swapped) {
            Some(e) => e.1 = v.clone(),
            None => out.push((swapped, v.clone())),
        }
    }
    out
}

/// `new Euler(x, y, z, 'YXZ')` as a quaternion (`setFromEuler`).
fn quat_from_euler_yxz(x: f64, y: f64, z: f64) -> Quat {
    let (c1, c2, c3) = (m::cos(x / 2.0), m::cos(y / 2.0), m::cos(z / 2.0));
    let (s1, s2, s3) = (m::sin(x / 2.0), m::sin(y / 2.0), m::sin(z / 2.0));
    [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3]
}

const DEG: f64 = std::f64::consts::PI / 180.0;

/// `FaceState`.
struct St {
    root: u32,
    solver: FaceSolver,
    /// Smoothed expression weights by name, in the order first written.
    values: Vec<(String, f64)>,
    yaw: f64,
    pitch: f64,
    roll: f64,
}

#[derive(Default)]
pub struct AvatarFace {
    st: Option<St>,
}

impl AvatarFace {
    /// `faceStates.delete`: its pose layer off, and every expression it wrote back to 0.
    fn drop_state(&mut self, three: &mut Three, node: &str) {
        if self.st.take().is_some() {
            three.release_adder(node);
        }
    }
}

impl Node for AvatarFace {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let node = ctx.node_id.to_owned();
        let obj = ctx.input("object").clone();
        let mut out: Outputs = latch_core::outputs([
            ("object", if obj.is_nullish() { Value::Null } else { obj.clone() }),
            ("detected", Value::Bool(false)),
        ]);
        let dt = js_min(0.1, js_max(0.0, ctx.delta_time));
        let smoothing = ctx.num("smoothing", 0.5);
        let mirror = ctx.bool("mirror", true);
        let raw = ctx.input("blendshapes").clone();
        let rot = ctx.input("headRotation").clone();
        let face_on = ctx.bool("face", true);
        let perfect_sync = ctx.bool("perfectSync", false);
        let head_on = ctx.bool("head", true);
        let turn_ctl = ctx.num("turn", 1.0);
        let flip = ctx.bool("flipPitch", false);
        let three = ctx.shared::<Three>();
        if !obj.truthy() {
            self.drop_state(three, &node); // unwired: let go of the face and head
            return Ok(out);
        }
        let Some(root) = id_of(&obj).filter(|&r| three.avatars.of(&handle(r)).is_some()) else {
            self.drop_state(three, &node);
            out.insert(
                "_error".into(),
                Value::Str("Wire an Avatar into Avatar (a plain 3D model has no face to drive)".into()),
            );
            return Ok(out);
        };
        if self.st.as_ref().is_some_and(|s| s.root != root) {
            self.drop_state(three, &node);
        }
        let st = self.st.get_or_insert_with(|| St {
            root,
            solver: FaceSolver::new(),
            values: Vec::new(),
            yaw: 0.0,
            pitch: 0.0,
            roll: 0.0,
        });
        // Degrees, or 0 for anything that isn't a finite number.
        let angle = |key: &str| match &rot {
            Value::Object(o) => match o.get(key) {
                Some(Value::Num(n)) if n.is_finite() => *n,
                _ => 0.0,
            },
            _ => 0.0,
        };
        // `raw && typeof raw === 'object' && Object.keys(raw).length`
        let shapes = match &raw {
            Value::Object(o) if !o.is_empty() => Some(entries(&raw)),
            Value::Array(a) if !a.is_empty() => Some(entries(&raw)),
            _ => None,
        };
        let rot_on = rot.truthy();
        out.insert("detected".into(), Value::Bool(shapes.is_some() || rot_on));
        let mut owned: Vec<(String, f64)> = Vec::new();
        let own = |owned: &mut Vec<(String, f64)>, name: &str, v: f64| match owned.iter_mut().find(|(k, _)| k == name) {
            Some(e) => e.1 = v,
            None => owned.push((name.to_owned(), v)),
        };
        if let Some(shapes) = shapes.filter(|_| face_on) {
            let scores = if mirror { mirror_shapes(&shapes) } else { shapes };
            let w: Option<Vec<f64>> = (!perfect_sync).then(|| {
                st.solver
                    .solve(|name| scores.iter().find(|(k, _)| k == name).map_or(Value::Undefined, |(_, v)| v.clone()))
                    .to_vec()
            });
            for (i, p) in FACE_PRESETS.iter().enumerate() {
                own(&mut owned, p, w.as_ref().map_or(0.0, |w| w[i]));
            }
            for p in HELD {
                own(&mut owned, p, 0.0);
            }
            if w.is_none() {
                for (name, v) in &scores {
                    own(&mut owned, name, js_min(1.0, js_max(0.0, to_number(v))));
                }
            }
        }
        let mut names: Vec<String> = owned.iter().map(|(k, _)| k.clone()).collect();
        for (k, _) in &st.values {
            if !names.contains(k) {
                names.push(k.clone());
            }
        }
        let mut writes: Vec<(String, f64)> = Vec::new();
        for name in names {
            let cur = st.values.iter().find(|(k, _)| *k == name).map_or(0.0, |(_, v)| *v);
            let goal = owned.iter().find(|(k, _)| *k == name).map(|(_, v)| *v);
            let v = ease(cur, goal.unwrap_or(0.0), smoothing, dt);
            if goal.is_none() && v < 1e-3 {
                writes.push((name.clone(), 0.0));
                st.values.retain(|(k, _)| *k != name);
                continue;
            }
            match st.values.iter_mut().find(|(k, _)| *k == name) {
                Some(e) => e.1 = v,
                None => st.values.push((name.clone(), v)),
            }
            writes.push((name, v));
        }
        if let Some(manager) = three.avatars.of(&handle(root)).and_then(|a| a.vrm.expressions.as_mut()) {
            for (name, w) in &writes {
                // the sink's clamp, then the manager's
                manager.set_value(name, js_max(0.0, js_min(1.0, *w)));
            }
        }
        // Head: Face Mesh gives degrees; a reflection turns and tilts the other way.
        let s = if mirror { -1.0 } else { 1.0 };
        let turn = if head_on && rot_on { js_max(0.0, turn_ctl) } else { 0.0 };
        st.yaw = ease(st.yaw, s * angle("yaw") * DEG * turn, smoothing, dt);
        st.pitch = ease(st.pitch, (if flip { -1.0 } else { 1.0 }) * angle("pitch") * DEG * turn, smoothing, dt);
        st.roll = ease(st.roll, s * angle("roll") * DEG * turn, smoothing, dt);
        let bones = &three.avatars.of(&handle(root)).expect("checked above").vrm.humanoid.normalized;
        let chain: Vec<u32> = ["neck", "head"].iter().filter_map(|n| bones.get(n).copied()).collect();
        if !chain.is_empty() {
            three.pose_begin(&node, &chain);
            let shares: &[f64] = if chain.len() == 2 { &[0.4, 0.6] } else { &[1.0] };
            for (i, &bone) in chain.iter().enumerate() {
                let q = quat_from_euler_yxz(st.pitch * shares[i], st.yaw * shares[i], st.roll * shares[i]);
                let cur = three.get(bone).map_or([0.0, 0.0, 0.0, 1.0], latch_core::three::Item::quat);
                if let Some(item) = three.get_mut(bone) {
                    item.set_nums("quaternion", &math::quat_multiply(q, cur));
                }
            }
            three.pose_end(&chain);
        }
        // What `release` puts back: the pose layer off, and every expression still held to 0.
        let written = st.values.iter().map(|(k, _)| k.clone()).collect();
        three.avatars.releases.insert(node, Release { root, arms: Vec::new(), positions: Vec::new(), written });
        Ok(out)
    }
}

// three's and the solver's maths on V8's sin, cos and pow, here on libm's.
pub const NODES: &[Ported] = &[Ported::new::<AvatarFace>("avatar-face")
    .parity(Parity::Relative(1e-12))
    .changes_input("object")
    .faked_tests("they drive a hand-made avatar")];
