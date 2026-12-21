//! Mouth Voice's reading of a face (registry/audio/bellows-mouth-voice/mouthFeatures.ts, and the
//! vowel chart, sounds and calibrated pick of its node.ts): blendshapes, and the inner lips from the
//! face landmarks, folded into open / round / spread, or matched against the person's own recorded
//! vowels.
//!
//! The tongue reading (`readTongue`): the open mouth drawn from the video onto the module's small
//! probe canvas and read back, its pink pixels inside the inner lips counted (a `Path2D` of the
//! ring, tested as Chrome tests one: latch-core's `path2d`).

use super::{Audio, audio_value, bellows, singer};
use latch_core::canvas::Op;
use latch_core::net::Net;
use latch_core::path2d::{FillRule, Path2d};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_hypot, js_max, js_min, js_pow, js_round, to_number};
use latch_value::{Value, object, strict_eq};

/// `FEATURE_KEYS`, in order.
pub const FEATURE_KEYS: [&str; 13] = [
    "jaw",
    "lipGap",
    "width",
    "pucker",
    "funnel",
    "smile",
    "stretch",
    "upperUp",
    "lowerDown",
    "press",
    "puff",
    "rollLower",
    "tongueUp",
];
const JAW: usize = 0;
const LIP_GAP: usize = 1;
const WIDTH: usize = 2;
const PUCKER: usize = 3;
const FUNNEL: usize = 4;
const SMILE: usize = 5;
const STRETCH: usize = 6;
const UPPER_UP: usize = 7;
const LOWER_DOWN: usize = 8;
const PRESS: usize = 9;
const PUFF: usize = 10;
const ROLL_LOWER: usize = 11;
const TONGUE_UP: usize = 12;

/// `Features`: a missing feature (no landmarks, no tongue reading) is absent, never zero.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Features(pub [Option<f64>; 13]);

impl Features {
    /// A recorded frame as the calibration holds it: every key it has, as JavaScript's arithmetic
    /// reads it (`ToNumber`).
    fn of(v: &Value) -> Features {
        let mut f = Features::default();
        for (i, k) in FEATURE_KEYS.iter().enumerate() {
            let x = object::get(v, k);
            if !matches!(*x, Value::Undefined) {
                f.0[i] = Some(to_number(&x));
            }
        }
        f
    }
}

/// mouthFeatures' `clamp01`: `v < 0 ? 0 : v > 1 ? 1 : v`, which `f64::clamp` is (NaN and -0
/// through).
fn clamp01(v: f64) -> f64 {
    v.clamp(0.0, 1.0)
}

/// `bs(b, k)`: a blendshape, 0 unless a finite number.
fn bs(b: &Value, k: &str) -> f64 {
    match *object::get(b, k) {
        Value::Num(n) if n.is_finite() => n,
        _ => 0.0,
    }
}

fn avg2(b: &Value, k: &str) -> f64 {
    (bs(b, &format!("{k}Left")) + bs(b, &format!("{k}Right"))) / 2.0
}

// MediaPipe face mesh indices: inner lips (13 top, 14 bottom), mouth corners (61, 291), cheeks (234, 454).
const UPPER_INNER: usize = 13;
const LOWER_INNER: usize = 14;
const CORNER_L: usize = 61;
const CORNER_R: usize = 291;
const CHEEK_L: usize = 234;
const CHEEK_R: usize = 454;

/// `INNER_LIP_RING`: the inner lips, from the left corner over the top lip and back under.
const INNER_LIP_RING: [usize; 20] =
    [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
/// The probe canvas's size (`PW`, `PH`).
const PW: f64 = 40.0;
const PH: f64 = 24.0;

/// What the tongue is read from (`drawableOf` and `sizeOf`): a camera's `<video>` at its size (none
/// before it has one), or a texture as a readback reads it.
fn tongue_source(net: &mut dyn Net, v: &Value) -> Option<(Value, f64, f64)> {
    if let Some((w, h)) = net.video_size(v) {
        return (w > 0.0).then(|| (v.clone(), w, h));
    }
    latch_core::gfx::drawable(net.gfx()?, v)
}

/// `readTongue(src, lm, srcW, srcH)`: of the probe's pixels in the upper half of the open mouth
/// (the inner lips' box drawn onto the 40 × 24 probe), the share that shows tongue (pink, lit)
/// rather than the dark cavity; `None` when it can't tell (lips nearly shut, a mouth too small in
/// the picture, fewer than six pixels inside).
fn read_tongue(net: &mut dyn Net, src: &Value, lm: &Value, w: f64, h: f64) -> Result<Option<f64>, NodeError> {
    let Some(p) = face_mesh(lm) else { return Ok(None) };
    if w <= 0.0 || h <= 0.0 {
        return Ok(None);
    }
    // `!g || g.lipGap < 0.035`: a gap that isn't a number goes on.
    match lip_geometry(lm)? {
        Some((gap, _)) if gap < 0.035 => return Ok(None),
        None => return Ok(None),
        Some(_) => {}
    }
    let ring: Vec<&Value> = INNER_LIP_RING.iter().map(|&i| &p[i]).collect();
    let (mut x0, mut y0, mut x1, mut y1) = (1.0, 1.0, 0.0, 0.0);
    for q in &ring {
        x0 = js_min(x0, coord(q, "x")?);
        y0 = js_min(y0, coord(q, "y")?);
        x1 = js_max(x1, coord(q, "x")?);
        y1 = js_max(y1, coord(q, "y")?);
    }
    let (sx, sy, sw, sh) = (x0 * w, y0 * h, (x1 - x0) * w, (y1 - y0) * h);
    if sw < 6.0 || sh < 4.0 {
        return Ok(None);
    }
    let Some(g) = net.gfx() else { return Ok(None) };
    let Some(probe) = g.canvas_module("mouthFeatures:probe", PW, PH) else { return Ok(None) };
    g.canvas_draw(
        probe,
        &[Op::ClearRect(0.0, 0.0, PW, PH), Op::DrawImageCrop(src.clone(), [sx, sy, sw, sh], [0.0, 0.0, PW, PH])],
    );
    let data = g.canvas_read(probe, Ok([0, 0, PW as i64, PH as i64])).map(|d| d.rgba).unwrap_or_default();
    let mut path = Path2d::new();
    for (i, q) in ring.iter().enumerate() {
        let x = ((coord(q, "x")? - x0) / (x1 - x0)) * PW;
        let y = ((coord(q, "y")? - y0) / (y1 - y0)) * PH;
        if i == 0 { path.move_to(x, y) } else { path.line_to(x, y) }
    }
    path.close_path();
    let (mut inside, mut tongue) = (0u32, 0u32);
    for y in 0..(PH as usize / 2) {
        for x in 0..PW as usize {
            if !path.contains(x as f64 + 0.5, y as f64 + 0.5, FillRule::NonZero) {
                continue;
            }
            let o = (y * PW as usize + x) * 4;
            let px = |k: usize| f64::from(data.get(o + k).copied().unwrap_or(0));
            let (r, gg, bb) = (px(0), px(1), px(2));
            let luma = 0.299 * r + 0.587 * gg + 0.114 * bb;
            inside += 1;
            if luma > 45.0 && r > gg * 1.2 && r > bb * 1.05 && luma < 200.0 {
                tongue += 1;
            }
        }
    }
    Ok((inside >= 6).then(|| f64::from(tongue) / f64::from(inside)))
}

/// The tongue reading a node asks for (Read Tongue on, a face seen, a video wired), or none.
fn tongue_of(net: &mut dyn Net, on: bool, video: &Value, lm: &Value) -> Result<Option<f64>, NodeError> {
    if !on || !video.truthy() {
        return Ok(None);
    }
    match tongue_source(net, video) {
        Some((src, w, h)) => read_tongue(net, &src, lm, w, h),
        None => Ok(None),
    }
}

/// `isFaceMesh(v)`: 468 points or more, the first with a numeric `x`.
fn face_mesh(v: &Value) -> Option<&[Value]> {
    let Value::Array(items) = v else { return None };
    (items.len() >= 468 && matches!(*object::get(&items[0], "x"), Value::Num(_))).then_some(&items[..])
}

/// `p.x` as JavaScript reads it: a point that's null or undefined throws V8's `TypeError`.
fn coord(p: &Value, key: &str) -> Result<f64, NodeError> {
    match p {
        Value::Null | Value::Undefined => {
            let what = if matches!(p, Value::Null) { "null" } else { "undefined" };
            Err(NodeError::new(format!("Cannot read properties of {what} (reading '{key}')")))
        }
        _ => Ok(to_number(&object::get(p, key))),
    }
}

/// `dist(a, b)`: `Math.hypot` of the x and y differences.
fn dist(a: &Value, b: &Value) -> Result<f64, NodeError> {
    let dx = coord(a, "x")? - coord(b, "x")?;
    let dy = coord(a, "y")? - coord(b, "y")?;
    Ok(js_hypot(&[dx, dy]))
}

/// `lipGeometry(lm)`: the inner-lip gap and the mouth's width as fractions of the face's width.
pub fn lip_geometry(lm: &Value) -> Result<Option<(f64, f64)>, NodeError> {
    let Some(p) = face_mesh(lm) else { return Ok(None) };
    let face_w = dist(&p[CHEEK_L], &p[CHEEK_R])?;
    if face_w.is_nan() || face_w <= 1e-4 {
        return Ok(None);
    }
    Ok(Some((dist(&p[UPPER_INNER], &p[LOWER_INNER])? / face_w, dist(&p[CORNER_L], &p[CORNER_R])? / face_w)))
}

/// `mouthFeatures(b, lm, tongueUp)`.
pub fn mouth_features(b: Option<&Value>, lm: &Value, tongue_up: Option<f64>) -> Result<Features, NodeError> {
    let mut f = Features::default();
    if let Some(b) = b {
        f.0[JAW] = Some(bs(b, "jawOpen"));
        f.0[PUCKER] = Some(bs(b, "mouthPucker"));
        f.0[FUNNEL] = Some(bs(b, "mouthFunnel"));
        f.0[SMILE] = Some(avg2(b, "mouthSmile"));
        f.0[STRETCH] = Some(avg2(b, "mouthStretch"));
        f.0[UPPER_UP] = Some(avg2(b, "mouthUpperUp"));
        f.0[LOWER_DOWN] = Some(avg2(b, "mouthLowerDown"));
        f.0[PRESS] = Some(js_max(bs(b, "mouthClose"), avg2(b, "mouthPress")));
        f.0[PUFF] = Some(bs(b, "cheekPuff"));
        f.0[ROLL_LOWER] = Some(bs(b, "mouthRollLower"));
    }
    if let Some((gap, width)) = lip_geometry(lm)? {
        f.0[LIP_GAP] = Some(gap);
        f.0[WIDTH] = Some(width);
    }
    if let Some(t) = tongue_up.filter(|t| t.is_finite()) {
        f.0[TONGUE_UP] = Some(t);
    }
    Ok(f)
}

/// `MouthReading`.
#[derive(Clone, Copy, Debug)]
pub struct MouthReading {
    pub open: f64,
    pub round: f64,
    pub spread: f64,
    pub closed: f64,
    pub lip_teeth: f64,
    pub tongue: f64,
    pub puff: f64,
    pub teeth_show: f64,
}

/// `readMouth(b, sensitivity, lm, rest)`: `rest` the resting mouth's width, learned as it goes.
pub fn read_mouth(b: &Value, k: f64, lm: &Value, rest: &mut Option<f64>) -> Result<MouthReading, NodeError> {
    let mut open = (bs(b, "jawOpen") * 1.3 + (bs(b, "mouthLowerDownLeft") + bs(b, "mouthLowerDownRight")) * 0.15) * k;
    let mut round = js_max(bs(b, "mouthPucker"), bs(b, "mouthFunnel") * 1.2) * k;
    let mut spread = (avg2(b, "mouthSmile") + avg2(b, "mouthStretch") / 2.0) * k;
    if let Some((gap, width)) = lip_geometry(lm)? {
        open = js_max(open, (gap / 0.11) * 0.75 * k);
        match rest {
            None => *rest = Some(width),
            Some(w) => {
                if open < 0.08 && round < 0.2 && spread < 0.2 {
                    *w += (width - *w) * 0.02;
                }
            }
        }
        let w = rest.expect("set");
        let dev = (width - w) / js_max(1e-3, w);
        if dev > 0.0 {
            spread = js_max(spread, dev * 4.0 * k);
        } else {
            round = js_max(round, -dev * 4.0 * k * if open < 0.45 { 1.0 } else { 0.5 });
        }
    }
    Ok(MouthReading {
        open: clamp01(open),
        round: clamp01(round),
        spread: clamp01(spread),
        closed: clamp01(js_max(bs(b, "mouthClose"), avg2(b, "mouthPress"))),
        lip_teeth: clamp01(bs(b, "mouthRollLower")),
        tongue: clamp01(bs(b, "tongueOut")),
        puff: clamp01(bs(b, "cheekPuff")),
        teeth_show: clamp01(avg2(b, "mouthUpperUp")),
    })
}

// ── Calibration ─────────────────────────────────────────────────────────────

/// `Calibration`: the vowels in the order recorded.
#[derive(Clone, Debug, PartialEq)]
pub struct Calibration {
    pub rest: Features,
    pub vowels: Vec<(String, Features)>,
    pub scale: Features,
}

impl Calibration {
    pub fn vowel(&self, ipa: &str) -> Option<&Features> {
        self.vowels.iter().find(|(k, _)| k == ipa).map(|(_, f)| f)
    }
}

/// `WORDS`.
const WORDS: [(&str, &str); 12] = [
    ("i", "ee (see)"),
    ("ɪ", "ih (sit)"),
    ("e", "ay (say)"),
    ("ɛ", "eh (bed)"),
    ("æ", "a (cat)"),
    ("ɑ", "ah (father)"),
    ("ʌ", "uh (cup)"),
    ("ə", "schwa (about)"),
    ("ɔ", "aw (thought)"),
    ("o", "oh (go)"),
    ("ʊ", "oo (book)"),
    ("u", "oo (blue)"),
];

/// `vowelWord(ipa)`.
pub fn vowel_word(ipa: &str) -> String {
    WORDS.iter().find(|(k, _)| *k == ipa).map_or(ipa, |(_, w)| w).to_owned()
}

/// `mix(parts)`: each feature the weighted mean of the parts that have it.
fn mix(parts: &[(&Features, f64)]) -> Features {
    let mut out = Features::default();
    for i in 0..FEATURE_KEYS.len() {
        let (mut s, mut w) = (0.0, 0.0);
        for (f, k) in parts {
            if let Some(x) = f.0[i] {
                s += x * k;
                w += k;
            }
        }
        if w > 0.0 {
            out.0[i] = Some(s / w);
        }
    }
    out
}

/// `typeof v === 'object'` (null and arrays included).
fn is_object_type(v: &Value) -> bool {
    matches!(v, Value::Null | Value::Object(_) | Value::Array(_) | Value::Bytes(_) | Value::F32(_))
        || matches!(v, Value::Opaque(name) if name != "Function")
}

/// `parseCalibration(v)`: the calibration (parsed, if it's JSON) as the app keeps it, or `None`.
pub fn calibration_value(v: &Value) -> Option<Value> {
    let c = match v {
        Value::Str(s) => {
            if latch_voice::js::trim(s).is_empty() {
                return None;
            }
            latch_value::json::parse(s).ok()?
        }
        _ => v.clone(),
    };
    if !c.truthy() || !matches!(*object::get(&c, "version"), Value::Num(n) if n == 1.0) {
        return None;
    }
    ["rest", "vowels", "scale"].iter().all(|k| is_object_type(&object::get(&c, k))).then_some(c)
}

/// [`calibration_value`] read for matching. One whose `rest`, `vowels` or `scale` is `null`
/// passes the app's check and throws later, where it's first read; here it's no calibration.
pub fn parse_calibration(v: &Value) -> Option<Calibration> {
    let c = calibration_value(v)?;
    let (rest, vowels, scale) = (object::get(&c, "rest"), object::get(&c, "vowels"), object::get(&c, "scale"));
    if [&*rest, &*vowels, &*scale].iter().any(|x| matches!(x, Value::Null)) {
        return None;
    }
    let vowels = match &*vowels {
        Value::Object(m) => m.iter().map(|(k, f)| (k.clone(), Features::of(f))).collect(),
        Value::Array(items) => items.iter().enumerate().map(|(i, f)| (i.to_string(), Features::of(f))).collect(),
        _ => Vec::new(),
    };
    Some(Calibration { rest: Features::of(&rest), vowels, scale: Features::of(&scale) })
}

/// `featureDistance(a, b, scale)`: the mean squared distance, scaled, over the features all three
/// have (Infinity over none).
pub fn feature_distance(a: &Features, b: &Features, scale: &Features) -> f64 {
    let (mut d, mut n) = (0.0, 0u32);
    for i in 0..FEATURE_KEYS.len() {
        let (Some(s), Some(x), Some(y)) = (scale.0[i], a.0[i], b.0[i]) else { continue };
        d += js_pow((x - y) / s, 2.0);
        n += 1;
    }
    if n > 0 { d / f64::from(n) } else { f64::INFINITY }
}

/// `calibratedPrototypes(c)`: the recorded vowels, then the in-between ones blended from them.
pub fn calibrated_prototypes(c: &Calibration) -> Vec<(String, Features)> {
    let mut out = c.vowels.clone();
    let r = &c.rest;
    let v = |k: &str| c.vowel(k);
    let mut add = |ipa: &str, parts: &[(Option<&Features>, f64)]| {
        if parts.iter().all(|(f, _)| f.is_some()) {
            let parts: Vec<(&Features, f64)> = parts.iter().map(|(f, k)| (f.expect("checked"), *k)).collect();
            out.push((ipa.to_owned(), mix(&parts)));
        }
    };
    add("e", &[(v("i"), 1.0), (v("ɛ"), 1.0)]);
    add("ɪ", &[(v("i"), 0.5), (v("ɛ"), 0.3), (Some(r), 0.2)]);
    add("æ", &[(v("ɛ"), 1.0), (v("ɑ"), 1.0)]);
    add("ʌ", &[(v("ɑ"), 0.55), (Some(r), 0.45)]);
    add("ə", &[(v("ɑ"), 0.3), (Some(r), 0.7)]);
    add("ɔ", &[(v("ɑ"), 1.0), (v("o"), 1.0)]);
    add("ʊ", &[(v("u"), 0.5), (v("o"), 0.2), (Some(r), 0.3)]);
    out
}

/// `activityFrom(c, f)`: how far a frame is from rest, over the recorded vowels' median distance.
pub fn activity_from(c: &Calibration, f: &Features) -> f64 {
    let mut r: Vec<f64> = c.vowels.iter().map(|(_, v)| feature_distance(v, &c.rest, &c.scale).sqrt()).collect();
    latch_value::sort::sort_by(&mut r, |a, b| a - b);
    let median = r.get(r.len() / 2).copied().filter(|m| *m != 0.0 && !m.is_nan()).unwrap_or(1.0);
    feature_distance(f, &c.rest, &c.scale).sqrt() / median
}

/// `towards(c, f, target)`: 0..1 along rest → target.
pub fn towards(c: &Calibration, f: &Features, target: Option<&Features>) -> f64 {
    let Some(t) = target else { return 0.0 };
    let (mut dot, mut len) = (0.0, 0.0);
    for i in 0..FEATURE_KEYS.len() {
        let (Some(s), Some(x), Some(tx), Some(r)) = (c.scale.0[i], f.0[i], t.0[i], c.rest.0[i]) else { continue };
        let d = (tx - r) / s;
        dot += ((x - r) / s) * d;
        len += d * d;
    }
    if len > 0.0 { clamp01(dot / len) } else { 0.0 }
}

// ── The vowel chart (node.ts) ───────────────────────────────────────────────

/// A vowel prototype on the mouth chart: IPA, word, open, round, spread.
pub struct VowelShape {
    pub ipa: &'static str,
    pub word: &'static str,
    pub open: f64,
    pub round: f64,
    pub spread: f64,
}

const fn shape(ipa: &'static str, word: &'static str, open: f64, round: f64, spread: f64) -> VowelShape {
    VowelShape { ipa, word, open, round, spread }
}

/// `VOWEL_SHAPES`.
pub const VOWEL_SHAPES: [VowelShape; 12] = [
    shape("i", "ee (see)", 0.08, 0.0, 0.75),
    shape("ɪ", "ih (sit)", 0.18, 0.0, 0.4),
    shape("e", "ay (say)", 0.25, 0.0, 0.55),
    shape("ɛ", "eh (bed)", 0.38, 0.0, 0.35),
    shape("æ", "a (cat)", 0.55, 0.0, 0.5),
    shape("ɑ", "ah (father)", 0.75, 0.0, 0.0),
    shape("ʌ", "uh (cup)", 0.4, 0.0, 0.05),
    shape("ə", "schwa (about)", 0.2, 0.05, 0.05),
    shape("ɔ", "aw (thought)", 0.55, 0.5, 0.0),
    shape("o", "oh (go)", 0.3, 0.75, 0.0),
    shape("ʊ", "oo (book)", 0.18, 0.55, 0.0),
    shape("u", "oo (blue)", 0.08, 0.95, 0.0),
];

/// The chart's distance from a reading to a vowel (open weighted most, then rounding).
pub fn chart_distance(r: &MouthReading, v: &VowelShape) -> f64 {
    js_pow((r.open - v.open) * 1.6, 2.0) + js_pow((r.round - v.round) * 1.2, 2.0) + js_pow(r.spread - v.spread, 2.0)
}

/// `nearestShape(r)`.
pub fn nearest_shape(r: &MouthReading) -> (&'static VowelShape, f64) {
    let mut best = &VOWEL_SHAPES[0];
    let mut best_d = f64::INFINITY;
    for v in &VOWEL_SHAPES {
        let d = chart_distance(r, v);
        if d < best_d {
            best_d = d;
            best = v;
        }
    }
    (best, best_d)
}

/// `mouthSound(r)`: a consonant the lips show clearly, else the nearest vowel.
pub fn mouth_sound(r: &MouthReading) -> (&'static str, &'static str) {
    if r.tongue > 0.4 {
        return ("ð", "th (this)");
    }
    if r.lip_teeth > 0.45 && r.open < 0.25 {
        return ("v", "v (van)");
    }
    if r.closed > 0.35 && r.open < 0.12 {
        return ("m", "mm (hum)");
    }
    if r.round > 0.4 && r.teeth_show > 0.2 && r.open > 0.05 && r.open < 0.3 {
        return ("ʃ", "sh (shoe)");
    }
    let (v, _) = nearest_shape(r);
    (v.ipa, v.word)
}

/// `CONSONANTS`.
pub fn is_consonant(ipa: &str) -> bool {
    matches!(ipa, "m" | "v" | "ð" | "ʃ")
}

/// The node's `lim`: an articulator offset within ±0.45.
pub fn lim(v: f64) -> f64 {
    js_max(-0.45, js_min(0.45, v))
}

// ── The node ────────────────────────────────────────────────────────────────

/// `ONSET_WINDOW_MS`: a vowel this soon after sealed lips opens on b (or p, puffed).
const ONSET_WINDOW_MS: f64 = 450.0;

/// `bellows-mouth-voice` (registry/audio/bellows-mouth-voice/node.ts): the mouth's shape, read from
/// face blendshapes (sharper with landmarks, the person's own with a calibration), sung by a
/// bellows-voice singer as a held note whose vowel and articulators follow it.
pub struct BellowsMouthVoice {
    ipa: String,
    word: String,
    note: f64,
    /// `rest.width`: the resting mouth's width, learned as it goes.
    rest: Option<f64>,
    cal_key: Value,
    cal: Option<Calibration>,
    protos: Vec<(String, Features)>,
    prev: String,
    sealed_at: f64,
    puffed: bool,
    round_at: f64,
    onset_shown: String,
    onset_until: f64,
    /// `st.tongue`: this frame's tongue reading.
    tongue: Option<f64>,
}

impl Default for BellowsMouthVoice {
    fn default() -> Self {
        BellowsMouthVoice {
            ipa: String::new(),
            word: String::new(),
            note: -1.0,
            rest: None,
            cal_key: Value::Undefined,
            cal: None,
            protos: Vec::new(),
            prev: String::new(),
            sealed_at: -1e9,
            puffed: false,
            round_at: -1e9,
            onset_shown: String::new(),
            onset_until: 0.0,
            tongue: None,
        }
    }
}

/// What a frame reads from the node's inputs and controls.
struct MouthFrame {
    raw: Value,
    lm: Value,
    video: Value,
    read_tongue: bool,
    cal_in: Value,
    sens: f64,
    note: f64,
    mode: String,
    thr: f64,
    consonants: bool,
    gate: bool,
    gate_given: bool,
    follow: f64,
    glide: f64,
    now: f64,
}

/// `!!raw && typeof raw === 'object' && Object.keys(raw).length > 0`.
fn has_keys(v: &Value) -> bool {
    match v {
        Value::Object(m) => !m.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Bytes(b) => !b.is_empty(),
        Value::F32(f) => !f.is_empty(),
        _ => false,
    }
}

impl BellowsMouthVoice {
    /// `calibratedPick(st, f)`: the nearest of the person's shapes, the current vowel kept on a
    /// close call.
    fn calibrated_pick(&self, f: &Features) -> String {
        let c = self.cal.as_ref().expect("calibrated");
        let mut best = &self.protos[0];
        let (mut best_d, mut cur_d) = (f64::INFINITY, f64::INFINITY);
        for p in &self.protos {
            let d = feature_distance(f, &p.1, &c.scale);
            if d < best_d {
                best_d = d;
                best = p;
            }
            if p.0 == self.ipa {
                cur_d = d;
            }
        }
        if cur_d < best_d * 1.3 { self.ipa.clone() } else { best.0.clone() }
    }

    /// The frame's reading, sound and onset, on the node's state (the executor up to `vocalIndex`).
    fn read(&mut self, fr: &MouthFrame) -> Result<(Option<MouthReading>, bool, Option<&'static str>), NodeError> {
        let b = has_keys(&fr.raw).then_some(&fr.raw);
        if !strict_eq(&fr.cal_in, &self.cal_key) {
            self.cal_key = fr.cal_in.clone();
            self.cal = parse_calibration(&fr.cal_in);
            self.protos = self.cal.as_ref().map(calibrated_prototypes).unwrap_or_default();
        }
        let tongue = self.tongue;
        let mut r = match b {
            Some(b) => Some(read_mouth(b, fr.sens, &fr.lm, &mut self.rest)?),
            None => None,
        };
        let f = match b {
            Some(b) => Some(mouth_features(Some(b), &fr.lm, tongue)?),
            None => None,
        };
        let calibrated = self.cal.is_some() && !self.protos.is_empty();
        if let (Some(r), Some(f), true) = (r.as_mut(), &f, calibrated) {
            let c = self.cal.as_ref().expect("calibrated");
            r.open = 0.75 * towards(c, f, c.vowel("ɑ"));
            r.round = js_max(r.round * 0.3, 0.95 * towards(c, f, c.vowel("u")));
            r.spread = js_max(r.spread * 0.3, 0.75 * towards(c, f, c.vowel("i")));
        }
        let mut on = if fr.mode == "gate" || fr.gate_given {
            fr.gate
        } else if let Some(r) = &r {
            if fr.mode == "face" {
                true
            } else if let (true, Some(f)) = (calibrated, &f) {
                activity_from(self.cal.as_ref().expect("calibrated"), f) > js_max(0.25, fr.thr * 3.0) || r.closed > 0.35
            } else {
                r.open > fr.thr || r.round > 0.35 || r.spread > 0.35 || r.closed > 0.35
            }
        } else {
            false
        };
        let mut onset = None;
        if let (Some(r), Some(f)) = (&r, &f) {
            let now = fr.now;
            let sealed = r.closed > 0.35 && r.open < 0.12;
            if fr.consonants && sealed && r.puff > 0.25 {
                // Cheeks puffed behind closed lips: air building for a "p". Silent until the lips open.
                self.puffed = true;
                self.sealed_at = now;
                on = false;
            } else {
                let (cons_ipa, cons_word) = mouth_sound(r);
                let (ipa, word) = if is_consonant(cons_ipa) && (fr.consonants || cons_ipa == "m") {
                    (cons_ipa.to_owned(), cons_word.to_owned())
                } else if calibrated {
                    let ipa = self.calibrated_pick(f);
                    let word = vowel_word(&ipa);
                    (ipa, word)
                } else {
                    let (near, near_d) = nearest_shape(r);
                    let mut pick = (near.ipa, near.word);
                    // hysteresis: keep the current vowel unless the new one is clearly closer
                    if let Some(cur) = VOWEL_SHAPES.iter().find(|v| v.ipa == self.ipa)
                        && pick.0 != self.ipa
                        && chart_distance(r, cur) < near_d * 1.35
                    {
                        pick = (cur.ipa, cur.word);
                    }
                    (pick.0.to_owned(), pick.1.to_owned())
                };
                if sealed {
                    self.sealed_at = now;
                }
                if fr.consonants && !is_consonant(&ipa) && on {
                    if (self.prev == "m" || self.puffed) && now - self.sealed_at < ONSET_WINDOW_MS {
                        onset = Some(if self.puffed { "p" } else { "b" });
                    } else if (self.prev == "u" || self.prev == "ʊ")
                        && !matches!(ipa.as_str(), "u" | "ʊ" | "o")
                        && now - self.round_at < 300.0
                        && r.open > 0.25
                    {
                        onset = Some("w");
                    }
                }
                if ipa == "u" || ipa == "ʊ" {
                    self.round_at = now;
                }
                if !sealed {
                    self.puffed = false;
                }
                if let Some(o) = onset {
                    o.clone_into(&mut self.onset_shown);
                    self.onset_until = now + 350.0;
                } else if ipa != self.ipa || now > self.onset_until {
                    self.onset_shown.clear();
                }
                self.word = if self.onset_shown.is_empty() { word } else { format!("{}{word}", self.onset_shown) };
                self.ipa = ipa;
            }
            self.prev = if self.puffed { "p".to_owned() } else { self.ipa.clone() };
        }
        Ok((r, on, onset))
    }

    /// The rest of the frame, on the voice: the held note, its bend and live shape, or its release.
    #[allow(clippy::too_many_arguments)]
    fn sing(
        &mut self,
        fr: &MouthFrame,
        r: Option<MouthReading>,
        on: bool,
        onset: Option<&str>,
        m: &mut bellows::Manager,
        singers: &mut singer::Singers,
        net: &mut dyn Net,
        id: &str,
    ) {
        let idx = if self.ipa.is_empty() { -1.0 } else { singers.vocal_index(m, &self.ipa) };
        // Articulator offsets follow how far the mouth is from the chosen vowel's own shape.
        let (follow, glide) = (fr.follow, fr.glide);
        let shape = match (&r, VOWEL_SHAPES.iter().find(|v| v.ipa == self.ipa)) {
            (Some(r), Some(p)) => [
                ("jawSet", lim((r.open - p.open) * 1.4 * follow)),
                ("lipOpen", lim((r.open - p.open) * follow)),
                ("lipRound", lim(((r.round - p.round) - (r.spread - p.spread) * 0.6) * follow)),
                ("tongueFront", lim(((r.spread - p.spread) - (r.round - p.round)) * 0.6 * follow)),
                ("tongueHigh", lim(((p.open - r.open) * 0.8 + self.tongue.map_or(0.0, |t| (t - 0.4) * 0.8)) * follow)),
                ("glide", glide),
            ],
            _ => [
                ("jawSet", 0.0),
                ("lipOpen", 0.0),
                ("lipRound", 0.0),
                ("tongueFront", 0.0),
                ("tongueHigh", 0.0),
                ("glide", glide),
            ],
        };
        if on && idx >= 0.0 {
            let held = singers.held(id);
            let onset_idx = onset.map_or(-1.0, |o| singers.vocal_index(m, o));
            if !held || onset_idx >= 0.0 {
                // A fresh note, or a consonant onset into the next vowel (legato keeps the pitch).
                let phones = singer::VocalPhones {
                    text: self.word.clone(),
                    ipa: self.ipa.clone(),
                    onset: if onset_idx >= 0.0 { vec![onset_idx] } else { Vec::new() },
                    nucleus: vec![idx],
                    coda: Vec::new(),
                };
                singers.key_down(m, net, id, &phones, fr.note, 0.85, held);
                self.note = fr.note;
            } else if fr.note != self.note {
                singers.key_bend(m, net, id, fr.note);
                self.note = fr.note;
            }
            singers.vocal_shape(m, net, id, Some(idx), &shape);
        } else if !on && singers.held(id) {
            singers.key_up(m, net, id);
        }
    }
}

impl BellowsMouthVoice {
    /// The node's outputs, in the app's order (the tongue 0 when unread).
    fn outputs(&self, r: Option<MouthReading>, sounding: bool, audio: Value) -> Outputs {
        outputs([
            ("open", Value::Num(r.map_or(0.0, |r| r.open))),
            ("round", Value::Num(r.map_or(0.0, |r| r.round))),
            ("spread", Value::Num(r.map_or(0.0, |r| r.spread))),
            ("tongue", Value::Num(self.tongue.unwrap_or(0.0))),
            ("calibrated", Value::Bool(self.cal.is_some() && !self.protos.is_empty())),
            ("ipa", Value::from(self.ipa.as_str())),
            ("word", Value::from(self.word.as_str())),
            ("sounding", Value::Bool(sounding)),
            ("audio", audio),
        ])
    }
}

impl Node for BellowsMouthVoice {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let wired = ctx.output_wired("audio");
        let mut cfg = singer::resolve_singer_config(&|id| ctx.control(id).clone(), "pop-female");
        cfg.send = 0.0;
        let fr = MouthFrame {
            raw: ctx.input("blendshapes").clone(),
            lm: ctx.input("landmarks").clone(),
            video: ctx.input("video").clone(),
            read_tongue: ctx.bool("readTongue", false),
            cal_in: ctx.input("calibration").clone(),
            sens: ctx.num("sensitivity", 1.2),
            note: {
                let base = ctx.num("baseNote", 57.0);
                js_max(0.0, js_min(127.0, js_round(ctx.num("note", base))))
            },
            mode: ctx.str("voicing", "open"),
            thr: ctx.num("threshold", 0.1),
            consonants: ctx.bool("consonants", true),
            gate: ctx.level("gate"),
            gate_given: !matches!(ctx.input("gate"), Value::Undefined),
            follow: ctx.num("follow", 0.6),
            glide: ctx.num("glide", 0.08),
            now: ctx.performance_now(),
        };
        let (id, now) = (ctx.node_id.to_owned(), ctx.total_time);
        let (audio, net, _) = ctx.shared_net::<Audio>();
        self.tongue = None;
        let Some(net) = net else {
            let (r, _, _) = self.read(&fr)?;
            return Ok(self.outputs(r, false, Value::Null));
        };
        let (m, singers) = (&mut audio.bellows, &mut audio.singers);
        m.fire_timers(net, now);
        singers.configure(m, net, &id, cfg);
        let face = has_keys(&fr.raw);
        let frame = tongue_of(net, face && fr.read_tongue, &fr.video, &fr.lm)
            .and_then(|t| {
                self.tongue = t;
                self.read(&fr)
            })
            .map(|(r, on, onset)| {
                self.sing(&fr, r, on, onset, m, singers, net, &id);
                r
            });
        let out = frame.map(|r| {
            let ch = singers.channel(&id);
            let audio_out = m.route_channel(net, &id, ch, wired);
            self.outputs(r, singers.held(&id), audio_value(audio_out))
        });
        // What the frame set off lands as it ends, a throw or not.
        m.land_boot(net);
        singers.land(m, net);
        out
    }
}

// ── Mouth Calibrate ─────────────────────────────────────────────────────────

/// `CALIBRATION_STEPS`: each shape's id and its short prompt.
const CALIBRATION_STEPS: [(&str, &str); 6] = [
    ("rest", "RELAX, LIPS CLOSED"),
    ("ɑ", "AH (father)"),
    ("i", "EE (see)"),
    ("u", "OO (blue)"),
    ("o", "OH (go)"),
    ("ɛ", "EH (bed)"),
];

/// `READY_S`: seconds to get ready for each shape.
const READY_S: f64 = 1.2;

/// `averageFeatures(frames)`.
fn average_features(frames: &[Features]) -> Features {
    mix(&frames.iter().map(|f| (f, 1.0)).collect::<Vec<_>>())
}

/// `buildCalibration(shapes)`: the resting mouth and the vowels recorded (three at least), with
/// each feature's spread across them (at least 0.02).
fn build_calibration(shapes: &[(String, Features)]) -> Option<Calibration> {
    let get = |id: &str| shapes.iter().find(|(k, _)| k == id).map(|(_, f)| f);
    let rest = get("rest")?.clone();
    let vowels: Vec<(String, Features)> = CALIBRATION_STEPS
        .iter()
        .filter(|(id, _)| *id != "rest")
        .filter_map(|(id, _)| get(id).map(|f| ((*id).to_owned(), f.clone())))
        .collect();
    if vowels.len() < 3 {
        return None;
    }
    let mut scale = Features::default();
    for i in 0..FEATURE_KEYS.len() {
        let vals: Vec<f64> =
            std::iter::once(&rest).chain(vowels.iter().map(|(_, f)| f)).filter_map(|f| f.0[i]).collect();
        if vals.len() < 2 {
            continue;
        }
        let n = vals.len() as f64;
        let m = vals.iter().fold(0.0, |a, v| a + v) / n;
        let sd = (vals.iter().fold(0.0, |a, v| a + js_pow(v - m, 2.0)) / n).sqrt();
        scale.0[i] = Some(js_max(sd, 0.02));
    }
    Some(Calibration { rest, vowels, scale })
}

/// `round4(f)` as an object: each feature it has, to four places.
fn round4(f: &Features) -> Value {
    let mut m = latch_value::Map::new();
    for (i, k) in FEATURE_KEYS.iter().enumerate() {
        if let Some(v) = f.0[i] {
            m.insert((*k).to_owned(), Value::Num(js_round(v * 1e4) / 1e4));
        }
    }
    Value::object(m)
}

/// `mouth-calibrate` (registry/audio/mouth-calibrate/node.ts): a guided run recording the mouth at
/// rest and on five vowels, for Mouth Voice (with Record Tongue, the tongue reading too).
pub struct MouthCalibrate {
    running: bool,
    step: usize,
    holding: bool,
    phase_at: f64,
    frames: Vec<Features>,
    shapes: Vec<(String, Features)>,
    last_toggle: bool,
    saved_key: String,
    saved: Value,
}

impl Default for MouthCalibrate {
    fn default() -> Self {
        MouthCalibrate {
            running: false,
            step: 0,
            holding: false,
            phase_at: 0.0,
            frames: Vec::new(),
            shapes: Vec::new(),
            last_toggle: false,
            saved_key: "\u{0}".to_owned(),
            saved: Value::Null,
        }
    }
}

impl Node for MouthCalibrate {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let now = ctx.performance_now() / 1000.0;
        let mut out = outputs([("done", Value::Num(0.0))]);
        let saved_raw = ctx.str("saved", "");
        if saved_raw != self.saved_key {
            self.saved = calibration_value(&Value::from(saved_raw.as_str())).unwrap_or(Value::Null);
            self.saved_key = saved_raw;
        }
        let toggle = ctx.bool("calibrate", false);
        let rising = toggle && !self.last_toggle;
        if self.running && self.last_toggle && !toggle {
            // switched off mid-run: cancel
            self.running = false;
        }
        self.last_toggle = toggle;
        if !self.running && (rising || ctx.trig("start")) {
            self.running = true;
            self.step = 0;
            self.holding = false;
            self.phase_at = now;
            self.frames.clear();
            self.shapes.clear();
        }
        let raw = ctx.input("blendshapes").clone();
        let b = has_keys(&raw).then_some(&raw);
        let saved = self.saved.truthy();
        let mut prompt = if saved { String::new() } else { "NOT CALIBRATED: turn on Calibrate Now".to_owned() };
        let mut progress = if saved { 1.0 } else { 0.0 };
        if self.running {
            let (id, short) = CALIBRATION_STEPS[self.step];
            let steps = CALIBRATION_STEPS.len();
            let hold = ctx.num("holdSeconds", 1.5);
            let t = now - self.phase_at;
            progress = (self.step as f64 + if self.holding { js_min(1.0, t / hold) } else { 0.0 }) / steps as f64;
            if !self.holding {
                prompt = format!("{}/{steps} get ready: {short}", self.step + 1);
                if t >= READY_S {
                    self.holding = true;
                    self.phase_at = now;
                    self.frames.clear();
                }
            } else {
                if let Some(b) = b {
                    let (lm, video) = (ctx.input("landmarks").clone(), ctx.input("video").clone());
                    let on = ctx.bool("readTongue", false);
                    let tongue = match ctx.net() {
                        Some(net) => tongue_of(net, on, &video, &lm)?,
                        None => None,
                    };
                    self.frames.push(mouth_features(Some(b), &lm, tongue)?);
                }
                prompt = if b.is_some() {
                    format!("{}/{steps} hold {short} ●", self.step + 1)
                } else {
                    "LOOK AT THE CAMERA".to_owned()
                };
                if t >= hold {
                    if self.frames.len() < 5 {
                        // not enough of the face seen: hold this shape again
                        self.phase_at = now;
                    } else {
                        let f = average_features(&self.frames);
                        match self.shapes.iter_mut().find(|(k, _)| k == id) {
                            Some(slot) => slot.1 = f,
                            None => self.shapes.push((id.to_owned(), f)),
                        }
                        self.step += 1;
                        self.holding = false;
                        self.phase_at = now;
                        if self.step >= steps {
                            self.running = false;
                            let mut updates = latch_value::Map::new();
                            if let Some(cal) = build_calibration(&self.shapes) {
                                let vowels: latch_value::Map =
                                    cal.vowels.iter().map(|(k, f)| (k.clone(), round4(f))).collect();
                                let tidy = Value::object(latch_value::Map::from_iter([
                                    ("version".to_owned(), Value::Num(1.0)),
                                    ("rest".to_owned(), round4(&cal.rest)),
                                    ("vowels".to_owned(), Value::object(vowels)),
                                    ("scale".to_owned(), round4(&cal.scale)),
                                ]));
                                let json = latch_value::json::stringify(&tidy).expect("a calibration is JSON");
                                self.saved = tidy;
                                self.saved_key.clone_from(&json);
                                updates.insert("saved".to_owned(), Value::from(json.as_str()));
                                updates.insert("calibrate".to_owned(), Value::Bool(false));
                                out.insert("_controlUpdates".to_owned(), Value::object(updates));
                                out.insert("done".to_owned(), Value::Num(1.0));
                                prompt.clear();
                                progress = 1.0;
                            } else {
                                updates.insert("calibrate".to_owned(), Value::Bool(false));
                                out.insert("_controlUpdates".to_owned(), Value::object(updates));
                                prompt = "FAILED: face not seen, try again".to_owned();
                            }
                        }
                    }
                }
            }
        }
        out.insert("calibration".to_owned(), self.saved.clone());
        out.insert("prompt".to_owned(), Value::from(prompt.as_str()));
        out.insert("progress".to_owned(), Value::Num(progress));
        out.insert("calibrated".to_owned(), Value::Bool(self.saved.truthy()));
        Ok(out)
    }
}

pub const NODES: &[Ported] =
    &[Ported::new::<BellowsMouthVoice>("bellows-mouth-voice"), Ported::new::<MouthCalibrate>("mouth-calibrate")];
