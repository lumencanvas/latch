//! Motion (`avatar-motion`, registry/characters/avatar-motion/node.ts): motion played on an
//! avatar's normalized skeleton. A BVH from a URL or the library goes through his retarget crate
//! (`@hackbuild/retarget`'s wasm is built from it): parsed, its rest found, mapped onto the humanoid
//! and settled on the floor. Each frame writes it onto the bones, crossfading on a clip change,
//! with a gesture played once over it.
//!
//! Natively only BVH: VMD (its Shift-JIS names), VRMA, FBX and glTF clips (an avatar's own among
//! them) say they aren't loaded natively yet.

use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::shared::Shared;
use latch_core::three::math::{Quat, V3};
use latch_core::three::pick::{apply_m4, invert};
use latch_core::three::vrm::{Release, quat_slerp, slerp_flat};
use latch_core::three::{Three, handle, id_of};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::jsstr::{text_decode, to_lower};
use latch_value::number::{is_js_space, js_max, js_min, js_round, js_trim, number_to_string, to_fixed};
use retarget::floor::settle_on_floor;
use retarget::rest_frame::{rest_from_first_frame, rest_from_pose};
use retarget::retarget::RetargetError;
use retarget::{HumanoidMotion, Rig};
use rig::bones::ALL;
use std::collections::HashMap;
use std::sync::Arc;

const TRIGGER: f64 = 1.0;
const IDENTITY: Quat = [0.0, 0.0, 0.0, 1.0];
const NOT_IN_LIBRARY: &str = "the file isn't in this browser's library";
/// `CACHE`: parsed files kept.
const CACHE: usize = 8;

/// A file's motion (`NamedMotion`).
#[derive(Debug, Clone)]
pub struct Named {
    name: String,
    times: Vec<f64>,
    /// Per keyed humanoid bone, in `HUMAN_BONES` order: its name and `x y z w` per frame.
    rotations: Vec<(&'static str, Vec<f64>)>,
    /// The hips' offsets, `x y z` per frame.
    hips: Option<Vec<f64>>,
    duration: f64,
}

type Motions = Arc<Vec<Named>>;

enum FileJob {
    /// `fetch(url)`, and the name the format is told by.
    Fetch(Ticket, Option<String>),
    Done(Result<Motions, String>),
}

/// The module's `cache`: parsed files by where they came from, so a Stop and Play doesn't fetch
/// and parse again. Each load is kept by its number, as its promise is held by whoever awaits
/// it, whether or not the cache still names it.
#[derive(Default)]
pub struct MotionFiles {
    /// The cache's keys, oldest first, each with its load.
    map: Vec<(String, u64)>,
    jobs: HashMap<u64, FileJob>,
    next: u64,
}

impl Shared for MotionFiles {}

impl MotionFiles {
    /// `motionsFrom(key, url, name)`.
    fn motions_from(&mut self, net: &mut dyn Net, key: &str, url: &str, name: Option<String>) -> u64 {
        if let Some(&(_, n)) = self.map.iter().find(|(k, _)| k == key) {
            return n;
        }
        let n = self.next;
        self.next += 1;
        let ticket = net.fetch_file(Request {
            url: url.to_owned(),
            method: Value::Undefined,
            headers: Value::Undefined,
            body: None,
            timeout: Value::Undefined,
        });
        self.jobs.insert(n, FileJob::Fetch(ticket, name));
        self.map.push((key.to_owned(), n));
        while self.map.len() > CACHE {
            self.map.remove(0);
        }
        n
    }

    /// What arrived: parsed, and a failure out of the cache.
    fn pump(&mut self, net: &mut dyn Net) {
        let mut failed = Vec::new();
        for (&n, job) in &mut self.jobs {
            let FileJob::Fetch(t, name) = job else { continue };
            let Some(f) = net.fetched(*t) else { continue };
            let result = match f {
                Fetched::Response { status, body, .. } if (200.0..300.0).contains(&status) => {
                    load_motions(&body, name.as_deref()).map(Arc::new)
                }
                Fetched::Response { status, .. } => Err(format!("the file didn't load ({})", number_to_string(status))),
                Fetched::Failed(m) => Err(m),
                Fetched::TimedOut => Err("The operation was aborted.".into()),
            };
            if result.is_err() {
                failed.push(n);
            }
            *job = FileJob::Done(result);
        }
        self.map.retain(|(_, n)| !failed.contains(n));
    }

    fn result(&self, n: u64) -> Option<&Result<Motions, String>> {
        match self.jobs.get(&n)? {
            FileJob::Done(r) => Some(r),
            FileJob::Fetch(..) => None,
        }
    }
}

/// `motionFormat(bytes, name)`.
fn motion_format(bytes: &[u8], name: Option<&str>) -> &'static str {
    let head = text_decode(&bytes[..bytes.len().min(32)]);
    if head.trim_start_matches(is_js_space).starts_with("HIERARCHY") {
        return "bvh";
    }
    if head.starts_with("Vocaloid Motion Data") {
        return "vmd";
    }
    let f = crate::avatar::sniff(bytes, name.unwrap_or(""));
    if f != "unknown" {
        return f;
    }
    let ext = |e: &str| name.is_some_and(|n| to_lower(n).ends_with(e));
    if ext(".bvh") {
        return "bvh";
    }
    if ext(".vmd") {
        return "vmd";
    }
    "unknown"
}

/// `stem(name)`: the file's name without its folders and its extension, or `Motion`.
fn stem(name: Option<&str>) -> String {
    let Some(n) = name else { return "Motion".into() };
    // `/^.*[\\/]/`: `.` stops at a line break.
    let line = n.find(['\n', '\r', '\u{2028}', '\u{2029}']).unwrap_or(n.len());
    let n = match n[..line].rfind(['\\', '/']) {
        Some(i) => &n[i + 1..],
        None => n,
    };
    // `/\.[^.]+$/`.
    let n = match n.rfind('.') {
        Some(i) if i + 1 < n.len() => &n[..i],
        _ => n,
    };
    if n.is_empty() { "Motion".into() } else { n.to_owned() }
}

/// The binding's `err(e)`: what `new RetargetRig` throws.
fn rig_error(e: RetargetError) -> String {
    match e {
        RetargetError::Missing(b) => {
            let names: Vec<&str> = b.iter().map(|x| x.name()).collect();
            format!("missing humanoid bones: {}", names.join(", "))
        }
        RetargetError::NoRestFrame => "rest pose needs the hips, the head and both arms".into(),
        RetargetError::NotOrdered => "joints must list parents before children".into(),
    }
}

/// `named(motion, name)`, as `fromWasmMotion` hands the motion over.
fn named(m: &HumanoidMotion, name: String) -> Named {
    let frames = m.times.len();
    let rotations = ALL
        .iter()
        .filter(|&&b| m.has(b))
        .map(|&b| {
            let r = (0..frames)
                .flat_map(|f| {
                    let q = m.rotation(b, f);
                    [q.x, q.y, q.z, q.w]
                })
                .collect();
            (b.name(), r)
        })
        .collect();
    let hips =
        m.hips.as_ref().map(|h| h.iter().flat_map(|v| [v.x, v.y, v.z]).collect::<Vec<f64>>()).filter(|h| !h.is_empty());
    let duration = if frames > 1 { m.times[frames - 1] - m.times[0] } else { 0.0 };
    Named { name, times: m.times.clone(), rotations, hips, duration }
}

/// `loadMotions(buffer, name)`.
fn load_motions(bytes: &[u8], name: Option<&str>) -> Result<Vec<Named>, String> {
    match motion_format(bytes, name) {
        "bvh" => {
            let (skel, clip) = retarget::bvh::parse_bvh(&text_decode(bytes)).map_err(|e| e.0)?;
            // `restForRetarget`: the first frame as the rest, a rest built from the clip, or the file's.
            let (skel, clip) = match rest_from_first_frame(&skel, &clip) {
                Some(r) => r,
                None => match rest_from_pose(&skel, &clip) {
                    Some(built) => (built, clip),
                    None => (skel, clip),
                },
            };
            let rig = Rig::new(skel, None).map_err(rig_error)?;
            let mut m = rig.to_humanoid(&clip);
            m.start_at_origin();
            settle_on_floor(&mut m);
            Ok(vec![named(&m, stem(name))])
        }
        "vmd" => Err("VMD motions aren't loaded natively yet".into()),
        "vrma" => Err("VRMA motions aren't loaded natively yet".into()),
        "fbx" => Err("FBX motions aren't loaded natively yet".into()),
        "glb" | "gltf" | "vrm" => match crate::avatar::gltf_json(bytes).map(|j| j.get("animations").cloned()) {
            Some(Some(Value::Array(a))) if !a.is_empty() => Err("glTF motions aren't loaded natively yet".into()),
            Some(_) => Err("the file has no animations".into()),
            None => Err("glTF motions aren't loaded natively yet".into()),
        },
        _ => Err("not a motion file (BVH, VMD, VRMA, FBX or GLB)".into()),
    }
}

/// `frameAt(times, t)`: the two frames around `t` (clamped) and how far between them.
fn frame_at(times: &[f64], t: f64) -> (usize, usize, f64) {
    let n = times.len();
    if n <= 1 || t <= times[0] {
        return (0, 0, 0.0);
    }
    if t >= times[n - 1] {
        return (n - 1, n - 1, 0.0);
    }
    let (mut lo, mut hi) = (0, n - 1);
    while hi - lo > 1 {
        let mid = (lo + hi) >> 1;
        if times[mid] <= t {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let span = times[hi] - times[lo];
    (lo, hi, if span > 0.0 { (t - times[lo]) / span } else { 0.0 })
}

/// `step(t, dt, start, duration, loop)`: the time after a step, and whether it ran into an end.
fn step(t: f64, dt: f64, start: f64, duration: f64, looping: bool) -> (f64, bool) {
    if duration <= 0.0 {
        return (start, !looping);
    }
    let next = t + dt;
    if looping {
        return (start + (((next - start) % duration) + duration) % duration, false);
    }
    if next >= start + duration {
        return (start + duration, dt > 0.0);
    }
    if next <= start {
        return (start, dt < 0.0);
    }
    (next, false)
}

/// `/^\d+$/`.
fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// `Number(s)` of a string of digits.
fn digits_value(s: &str) -> f64 {
    s.parse::<f64>().unwrap_or(f64::NAN)
}

fn by_name(motions: &[Named], s: &str) -> Option<usize> {
    let s = to_lower(s);
    motions.iter().position(|m| to_lower(&m.name) == s)
}

/// `pickMotion(motions, which)`: by name (any case) or number from 0; anything else is the first.
fn pick_motion(motions: &[Named], which: &Value) -> Option<usize> {
    if motions.is_empty() {
        return None;
    }
    let last = (motions.len() - 1) as f64;
    if let Value::Num(n) = which
        && n.is_finite()
    {
        return Some(js_min(last, js_max(0.0, js_round(*n))) as usize);
    }
    let s = match which {
        Value::Str(s) => js_trim(s),
        _ => "",
    };
    if s.is_empty() {
        return Some(0);
    }
    if digits(s) {
        return Some(js_min(last, digits_value(s)) as usize);
    }
    Some(by_name(motions, s).unwrap_or(0))
}

/// `findMotion(motions, which)`: by name or number; none for anything it doesn't have.
fn find_motion(motions: &[Named], which: &Value) -> Option<usize> {
    let at = |i: f64| (i >= 0.0 && i < motions.len() as f64).then_some(i as usize);
    if let Value::Num(n) = which
        && n.is_finite()
        && n.trunc() == *n
    {
        return at(*n);
    }
    let s = match which {
        Value::Str(s) => js_trim(s),
        _ => "",
    };
    if s.is_empty() {
        return None;
    }
    if digits(s) {
        return at(digits_value(s));
    }
    by_name(motions, s)
}

/// `nameOf(url)`: the path's last part, decoded; `Err` where `decodeURIComponent` throws.
fn name_of(url: &str) -> Result<Option<String>, String> {
    let path = &url[..url.find(['?', '#']).unwrap_or(url.len())];
    let last = &path[path.rfind('/').map_or(0, |i| i + 1)..];
    let decoded = crate::avatar::percent_decode(last).ok_or("URI malformed")?;
    Ok((!decoded.is_empty()).then_some(decoded))
}

/// `looksLikeUrl`.
fn looks_like_url(s: &str) -> bool {
    ["http:", "https:", "blob:", "data:", "/"].iter().any(|p| s.starts_with(p))
}

struct Fade {
    from: Vec<(u32, Quat)>,
    t: f64,
    length: f64,
}

struct Gesture {
    motion: usize,
    t: f64,
    from: Vec<(u32, Quat)>,
    fade: f64,
}

/// What a load waits for: the library's URL for a file, or a parsed file.
enum Wait {
    Asset(Ticket, String),
    File(u64),
}

/// `MotionState`.
struct St {
    avatar: Option<u32>,
    key: String,
    load_no: u64,
    loading: bool,
    error: String,
    motions: Motions,
    current: Option<usize>,
    t: f64,
    playing: bool,
    started: bool,
    fade: Option<Fade>,
    gesture: Option<Gesture>,
    /// Bones this node posed, in the order first posed.
    touched: Vec<u32>,
    hips_rest: Option<V3>,
    hip_height: f64,
    wait: Option<(u64, Wait)>,
}

impl St {
    fn new() -> St {
        St {
            avatar: None,
            key: String::new(),
            load_no: 0,
            loading: false,
            error: String::new(),
            motions: Arc::new(Vec::new()),
            current: None,
            t: 0.0,
            playing: false,
            started: false,
            fade: None,
            gesture: None,
            touched: Vec::new(),
            hips_rest: None,
            hip_height: 1.0,
            wait: None,
        }
    }

    fn touch(&mut self, b: u32) {
        if !self.touched.contains(&b) {
            self.touched.push(b);
        }
    }

    /// Each touched bone's pose now (`new Map(touched → quaternion.clone())`).
    fn snapshot(&self, three: &Three) -> Vec<(u32, Quat)> {
        self.touched.iter().map(|&b| (b, quat(three, b))).collect()
    }

    /// The load's end, as its promise's continuation sets it.
    fn finish(&mut self, load_no: u64, result: Result<Motions, String>) {
        if load_no != self.load_no {
            return;
        }
        match result {
            Ok(m) => {
                self.motions = m;
                self.error.clear();
            }
            Err(e) => {
                self.motions = Arc::new(Vec::new());
                self.error = e;
            }
        }
        self.loading = false;
    }
}

#[derive(Default)]
pub struct Motion {
    st: Option<St>,
}

fn quat(three: &Three, id: u32) -> Quat {
    three.get(id).map_or([f64::NAN; 4], |i| i.quat())
}

fn set_quat(three: &mut Three, id: u32, q: Quat) {
    if let Some(item) = three.get_mut(id) {
        item.set_nums("quaternion", &q);
    }
}

fn hips_of(three: &mut Three, root: Option<u32>) -> Option<u32> {
    let a = three.avatars.of(&handle(root?))?;
    a.vrm.humanoid.normalized.get("hips").copied()
}

/// `restore(st)`: touched bones back to rest (identity, as normalized bones rest), the hips back
/// to their place.
fn restore(three: &mut Three, st: &mut St) {
    for &b in &st.touched {
        set_quat(three, b, IDENTITY);
    }
    if let (Some(hips), Some(rest)) = (hips_of(three, st.avatar), st.hips_rest)
        && let Some(item) = three.get_mut(hips)
    {
        item.set_nums("position", &rest);
    }
    st.touched.clear();
}

/// What `restore` puts back when the node goes (`motionStates`' dispose).
fn release_of(three: &mut Three, st: &St) -> Release {
    let hips = hips_of(three, st.avatar);
    Release {
        root: st.avatar.unwrap_or(0),
        arms: st.touched.iter().map(|&b| (b, IDENTITY)).collect(),
        positions: hips.zip(st.hips_rest).into_iter().collect(),
        written: Vec::new(),
    }
}

/// `slerpFlat` of frames `i0` and `i1` of a bone's `x y z w` run.
fn frame_quat(arr: &[f64], i0: usize, i1: usize, a: f64) -> Quat {
    let at = |i: usize| std::array::from_fn(|c| arr.get(i * 4 + c).copied().unwrap_or(f64::NAN));
    slerp_flat(at(i0), at(i1), a)
}

/// `pose(st, avatar, m, travel)`: one frame of motion `m` on the bones, and the hips' travel.
fn pose(three: &mut Three, st: &mut St, bones: &HashMap<&'static str, u32>, m: &Named, travel: bool) {
    let (i0, i1, a) = frame_at(&m.times, st.t);
    let k = st.fade.as_ref().map_or(1.0, |f| js_min(1.0, f.t / js_max(1e-6, f.length)));
    for (name, arr) in &m.rotations {
        let Some(&b) = bones.get(name) else { continue };
        let mut q = frame_quat(arr, i0, i1, a);
        let from = st.fade.as_ref().and_then(|f| f.from.iter().find(|(x, _)| *x == b)).map(|&(_, q)| q);
        if let Some(from) = from
            && k < 1.0
        {
            q = quat_slerp(from, q, k);
        }
        set_quat(three, b, q);
        st.touch(b);
    }
    if let (Some(&hips), Some(rest), Some(h)) = (bones.get("hips"), st.hips_rest, &m.hips) {
        let at = |i: usize| h.get(i).copied().unwrap_or(f64::NAN);
        let off: [f64; 3] = std::array::from_fn(|c| at(i0 * 3 + c) + (at(i1 * 3 + c) - at(i0 * 3 + c)) * a);
        let p = [
            if travel { rest[0] + off[0] * st.hip_height } else { rest[0] },
            rest[1] + off[1] * st.hip_height,
            if travel { rest[2] + off[2] * st.hip_height } else { rest[2] },
        ];
        if let Some(item) = three.get_mut(hips) {
            item.set_nums("position", &p);
        }
    }
}

/// `poseGesture(avatar, st, g)`: the gesture's frame over the clip's, blending in from the pose it
/// started from, then back out to the clip near its end.
fn pose_gesture(three: &mut Three, st: &mut St, bones: &HashMap<&'static str, u32>, g: &Gesture) {
    let m = &st.motions[g.motion];
    let start = m.times.first().copied().unwrap_or(0.0);
    let into = g.t - start;
    let k = if g.fade > 0.0 { js_min(1.0, into / g.fade) } else { 1.0 };
    let back = if g.fade > 0.0 { js_min(1.0, js_max(0.0, (m.duration - into) / g.fade)) } else { 1.0 };
    let (i0, i1, a) = frame_at(&m.times, g.t);
    let motions = Arc::clone(&st.motions);
    for (name, arr) in &motions[g.motion].rotations {
        let Some(&b) = bones.get(name) else { continue };
        let target = frame_quat(arr, i0, i1, a);
        let q = if k < 1.0 {
            let from = g.from.iter().find(|(x, _)| *x == b).map_or_else(|| quat(three, b), |&(_, q)| q);
            quat_slerp(from, target, k)
        } else {
            quat_slerp(quat(three, b), target, back)
        };
        set_quat(three, b, q);
        st.touch(b);
    }
}

impl Motion {
    /// What the load's awaits brought since the last frame.
    fn pump(&mut self, ctx: &mut Ctx<'_>) {
        let Some(st) = self.st.as_mut() else { return };
        let Some((load_no, wait)) = st.wait.take() else { return };
        let (files, net, _) = ctx.shared_net::<MotionFiles>();
        let Some(net) = net else {
            st.wait = Some((load_no, wait));
            return;
        };
        let wait = match wait {
            Wait::Asset(t, key) => match net.asset_answer(t) {
                None => Wait::Asset(t, key),
                Some(Some(url)) if !url.is_empty() => Wait::File(files.motions_from(net, &key, &url, None)),
                Some(_) => {
                    st.finish(load_no, Err(NOT_IN_LIBRARY.into()));
                    return;
                }
            },
            w => w,
        };
        if let Wait::File(n) = wait {
            files.pump(net);
            if let Some(r) = files.result(n) {
                st.finish(load_no, r.clone());
                return;
            }
        }
        st.wait = Some((load_no, wait));
    }

    /// `load(st, key, url, asset, own)`: as far as it goes before its first wait.
    fn load(ctx: &mut Ctx<'_>, st: &mut St, url: &str, asset: &str, own: Option<(String, Option<String>)>) {
        st.loading = true;
        let key = st.key.clone();
        let (src, name) = if !url.is_empty() {
            match name_of(url) {
                Ok(name) => (url.to_owned(), name),
                Err(e) => return st.finish(st.load_no, Err(e)),
            }
        } else if !asset.is_empty() {
            if !looks_like_url(asset) {
                let (_, net, _) = ctx.shared_net::<MotionFiles>();
                match net {
                    Some(net) => st.wait = Some((st.load_no, Wait::Asset(net.asset_ask(asset), key))),
                    None => st.finish(st.load_no, Err(NOT_IN_LIBRARY.into())),
                }
                return;
            }
            (asset.to_owned(), None)
        } else {
            own.unwrap_or_default()
        };
        let (files, net, _) = ctx.shared_net::<MotionFiles>();
        match net {
            Some(net) => st.wait = Some((st.load_no, Wait::File(files.motions_from(net, &key, &src, name)))),
            None => st.finish(st.load_no, Err("Failed to fetch".into())),
        }
    }
}

impl Node for Motion {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        self.pump(ctx);
        let node = ctx.node_id.to_owned();
        let obj = ctx.input("object").clone();
        let mut out: Outputs = latch_core::outputs([
            ("object", if obj.is_nullish() { Value::Null } else { obj.clone() }),
            ("time", Value::Num(0.0)),
            ("duration", Value::Num(0.0)),
            ("done", Value::Num(0.0)),
            ("playing", Value::Bool(false)),
            ("clipName", Value::Str(String::new())),
            ("clips", Value::array(Vec::new())),
            ("status", Value::Str(String::new())),
            ("gesturing", Value::Bool(false)),
        ]);
        if !obj.truthy() {
            return Ok(out);
        }
        let three = ctx.shared::<Three>();
        let Some(root) = id_of(&obj).filter(|&r| three.avatars.of(&handle(r)).is_some()) else {
            out.insert(
                "_error".into(),
                Value::Str(
                    "Wire an Avatar into Avatar (for a plain 3D model's own animations, use Clip Player)".into(),
                ),
            );
            return Ok(out);
        };
        let mut st = self.st.take().unwrap_or_else(St::new);
        if st.avatar != Some(root) {
            restore(three, &mut st);
            st.avatar = Some(root);
            let hips = hips_of(three, Some(root));
            st.hips_rest = hips.and_then(|h| three.get(h)).map(|i| i.vec_num("position"));
            if let Some(hips) = hips {
                let mut mw = std::mem::take(&mut three.avatars.matrices);
                mw.update_world_matrix(three, root, true, true);
                let p = mw.world_position(three, hips);
                mw.update_world_matrix(three, root, true, false);
                let local = apply_m4(p, &invert(&mw.world(root)));
                three.avatars.matrices = mw;
                st.hip_height = js_max(0.1, local[1]);
            }
            st.current = None;
            st.started = false;
            st.gesture = None;
        }
        let own = three.avatars.of(&handle(root)).and_then(|a| a.source.clone());

        let url = js_trim(&ctx.str("url", "")).to_owned();
        let asset = match ctx.control("file") {
            Value::Str(a) => a.clone(),
            _ => String::new(),
        };
        let key = if !url.is_empty() {
            format!("url:{url}")
        } else if !asset.is_empty() {
            format!("asset:{asset}")
        } else if let Some((own_url, _)) = &own {
            format!("own:{own_url}")
        } else {
            String::new()
        };
        if key != st.key {
            st.key.clone_from(&key);
            st.load_no += 1;
            st.wait = None;
            st.motions = Arc::new(Vec::new());
            st.current = None;
            st.gesture = None;
            st.error.clear();
            st.started = false;
            if !key.is_empty() {
                Motion::load(ctx, &mut st, &url, &asset, own);
            }
        }

        let speed = ctx.num("speed", 1.0);
        let which = match ctx.input("clip") {
            v if v.is_nullish() => ctx.control("clip"),
            v => v,
        };
        let m = pick_motion(&st.motions, which);
        let three = ctx.shared::<Three>();
        if m != st.current {
            if st.current.is_some() && m.is_some() {
                let from = st.snapshot(three);
                st.fade = Some(Fade { from, t: 0.0, length: js_max(0.0, ctx.num("fade", 0.3)) });
            }
            st.current = m;
            st.started = false;
            if !ctx.bool("autoPlay", true) {
                st.playing = false;
            }
            if let Some(i) = m {
                let c = &st.motions[i];
                let first = c.times.first().copied().unwrap_or(f64::NAN);
                st.t = if speed < 0.0 { first + c.duration } else { first };
            }
        }

        let mut done = false;
        if let Some(i) = m {
            let motions = Arc::clone(&st.motions);
            let clip = &motions[i];
            let start = clip.times.first().copied().unwrap_or(0.0);
            if ctx.trig("play") || (!st.started && ctx.bool("autoPlay", true)) {
                st.t = if speed < 0.0 { start + clip.duration } else { start };
                st.playing = true;
            }
            st.started = true;
            if ctx.trig("stop") {
                st.playing = false;
            }
            let dt = js_min(0.1, js_max(0.0, ctx.delta_time));
            if st.playing {
                let (t, ended) = step(st.t, dt * speed, start, clip.duration, ctx.bool("loop", true));
                st.t = t;
                if ended {
                    st.playing = false;
                    done = true;
                }
            }
            if ctx.trig("playGesture") {
                let wired = ctx.input("gesture");
                let which = match wired {
                    Value::Num(_) => wired,
                    Value::Str(s) if !js_trim(s).is_empty() => wired,
                    _ => ctx.control("gesture"),
                };
                if let Some(g) = find_motion(&motions, which) {
                    let three = ctx.shared::<Three>();
                    let from = st.snapshot(three);
                    let fade = js_min(js_max(0.0, ctx.num("fade", 0.3)), motions[g].duration / 3.0);
                    let t = motions[g].times.first().copied().unwrap_or(0.0);
                    st.gesture = Some(Gesture { motion: g, t, from, fade });
                }
            }
            if let Some(f) = st.fade.as_mut() {
                f.t += dt;
                if f.t >= f.length {
                    st.fade = None;
                }
            }
            let travel = ctx.bool("travel", false);
            let three = ctx.shared::<Three>();
            let bones = three.avatars.of(&handle(root)).map(|a| a.vrm.humanoid.normalized.clone()).unwrap_or_default();
            pose(three, &mut st, &bones, clip, travel);
            if let Some(g) = st.gesture.take() {
                let gm = &motions[g.motion];
                if g.t < gm.times.first().copied().unwrap_or(0.0) + gm.duration {
                    pose_gesture(three, &mut st, &bones, &g);
                    let step = if speed.abs() == 0.0 { 1.0 } else { speed.abs() };
                    st.gesture = Some(Gesture { t: g.t + dt * step, ..g });
                }
            }
            out.insert("time".into(), Value::Num(st.t - start));
            out.insert("duration".into(), Value::Num(clip.duration));
            out.insert("clipName".into(), Value::Str(clip.name.clone()));
        }

        out.insert("done".into(), Value::Num(if done { TRIGGER } else { 0.0 }));
        out.insert("playing".into(), Value::Bool(st.playing));
        out.insert("gesturing".into(), Value::Bool(st.gesture.is_some()));
        out.insert("clips".into(), Value::array(st.motions.iter().map(|x| Value::Str(x.name.clone())).collect()));
        let status = if st.loading {
            "Loading…".to_owned()
        } else if !st.error.is_empty() {
            format!("Couldn't play it: {}", st.error)
        } else if key.is_empty() {
            "Choose a motion file or give a URL".to_owned()
        } else if let Some(i) = m {
            let c = &st.motions[i];
            let n = st.motions.len();
            let more = if n > 1 { format!(", {n} clips") } else { String::new() };
            format!("{} ({} s){more}", c.name, to_fixed(c.duration, 1))
        } else {
            String::new()
        };
        if !st.error.is_empty() {
            out.insert("_error".into(), Value::Str(status.clone()));
        }
        out.insert("status".into(), Value::Str(status));
        let three = ctx.shared::<Three>();
        let release = release_of(three, &st);
        three.avatars.releases.insert(node, release);
        self.st = Some(st);
        Ok(out)
    }

    fn dispose(&mut self, _net: &mut dyn Net) {
        // The pose goes back with the node's three.js objects (`Three::dispose_node` runs its release).
        self.st = None;
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Motion>("avatar-motion").parity(Parity::Exact).changes_input("object")];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stems_are_the_names_without_folders_or_extensions() {
        assert_eq!(stem(Some("/a/b/wave.bvh")), "wave");
        assert_eq!(stem(Some("C:\\x\\run.final.bvh")), "run.final");
        assert_eq!(stem(Some("dot.")), "dot.");
        assert_eq!(stem(Some(".bvh")), "Motion");
        assert_eq!(stem(None), "Motion");
    }

    #[test]
    fn steps_loop_and_hold_as_the_app_does() {
        assert_eq!(step(0.9, 0.2, 0.0, 1.0, true).0, 0.10000000000000009);
        assert_eq!(step(0.1, -0.2, 0.0, 1.0, true).0, 0.9);
        assert_eq!(step(0.9, 0.2, 0.0, 1.0, false), (1.0, true));
        assert_eq!(step(0.1, -0.2, 0.0, 1.0, false), (0.0, true));
        assert_eq!(step(0.5, 0.0, 0.0, 0.0, false), (0.0, true));
    }

    #[test]
    fn frames_are_found_between_times() {
        let t = [0.0, 0.5, 1.0, 1.5];
        assert_eq!(frame_at(&t, -1.0), (0, 0, 0.0));
        assert_eq!(frame_at(&t, 2.0), (3, 3, 0.0));
        assert_eq!(frame_at(&t, 0.75), (1, 2, 0.5));
    }
}
