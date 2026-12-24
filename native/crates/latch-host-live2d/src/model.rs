//! One model as the browser's runtime sets it up and moves it (`runtime.ts`), on Mocari's runtime:
//! the files read in the browser's order, with its messages for what's missing or broken, and
//! each frame's steps in its order (motion, blinking, expression, LATCH's values, where it looks,
//! breathing, physics, lip sync, pose).
//!
//! The browser's runtime runs on Live2D's Framework; this doesn't port it. Mocari plays motions
//! and expressions, and runs physics and the pose. What the browser's runtime adds itself, and the
//! few behaviours of the Framework a model shows (blinking at random, motions that play once
//! whatever the file says, parameters a motion moved staying where it left them), are written here
//! from what they do.

use crate::settings::{self, Settings};
use latch_core::net::{Live2DDrive, Live2DInfo, ModelFiles};
use mocari::json::{Expression3, Model3, Motion3, Physics3, Pose3};
use mocari::moc3::{
    Moc3ArtMeshKeyforms, Moc3ArtMeshes, Moc3CanvasInfo, Moc3Deformers, Moc3DrawOrderGroups, Moc3Glues, Moc3Ids,
    Moc3KeyformBindings, Moc3OffscreenInfo, Moc3Parts,
};
use mocari::{ExpressionManager, ModelRuntime, MotionManager, MotionPlayer, MotionPriority};
use std::collections::HashMap;

/// The newest `.moc3` the browser's Cubism Core (5.1.0) reads: Cubism 5.0's, version 5.
const LATEST_MOC_VERSION: u32 = 5;

/// The breathing the browser's runtime gives every model, as Live2D's sample does: each
/// parameter's offset, peak, cycle in seconds and weight.
const BREATH: [(&str, f64, f64, f64, f64); 5] = [
    ("ParamAngleX", 0.0, 15.0, 6.5345, 0.5),
    ("ParamAngleY", 0.0, 8.0, 3.5345, 0.5),
    ("ParamAngleZ", 0.0, 10.0, 5.5345, 0.5),
    ("ParamBodyAngleX", 0.0, 4.0, 15.5345, 0.5),
    ("ParamBreath", 0.5, 0.5, 3.2345, 1.0),
];

/// A texture as the browser uploads it: premultiplied (`createImageBitmap`'s `'premultiply'`,
/// Skia's rounding), rows top first, with its mip chain (`generateMipmap`'s box filter): the full
/// size first, each next half the last, down to 1×1.
pub struct Texture {
    pub levels: Vec<(u32, u32, Vec<u8>)>,
}

impl Texture {
    pub fn from_straight(width: u32, height: u32, mut rgba: Vec<u8>) -> Texture {
        for px in rgba.chunks_exact_mut(4) {
            let a = u32::from(px[3]);
            for c in &mut px[..3] {
                // SkMulDiv255Round.
                let prod = u32::from(*c) * a + 128;
                *c = ((prod + (prod >> 8)) >> 8) as u8;
            }
        }
        let mut levels = vec![(width, height, rgba)];
        while let Some(&(w, h, ref above)) = levels.last() {
            if w == 1 && h == 1 {
                break;
            }
            let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
            let mut next = vec![0u8; (nw * nh * 4) as usize];
            for y in 0..nh {
                for x in 0..nw {
                    let (x0, y0) = ((2 * x).min(w - 1), (2 * y).min(h - 1));
                    let (x1, y1) = ((2 * x + 1).min(w - 1), (2 * y + 1).min(h - 1));
                    for c in 0..4 {
                        let at = |xx: u32, yy: u32| u32::from(above[((yy * w + xx) * 4 + c) as usize]);
                        let sum = at(x0, y0) + at(x1, y0) + at(x0, y1) + at(x1, y1);
                        next[((y * nw + x) * 4 + c) as usize] = ((sum + 2) / 4) as u8;
                    }
                }
            }
            levels.push((nw, nh, next));
        }
        Texture { levels }
    }
}

/// What a load sets up: the model, its textures by the settings' index (`None` where the
/// settings name none), and what it has.
pub struct Loaded {
    pub model: Model,
    pub textures: Vec<Option<Texture>>,
    pub info: Live2DInfo,
}

struct Motion {
    curves: Motion3,
    fade_in: f32,
    fade_out: f32,
}

/// A model and what moves it.
pub struct Model {
    pub runtime: ModelRuntime,
    settings: Settings,
    motions: HashMap<String, Motion>,
    expressions: HashMap<String, Expression3>,
    lip_sync: Vec<String>,
    eye_blink: Vec<String>,
    idle: Option<String>,
    manager: MotionManager,
    expression: ExpressionManager,
    /// The parameters as the last motion update left them (`saveParameters`), restored before the
    /// next (`loadParameters`): what LATCH writes after it lasts one frame.
    saved: Vec<f32>,
    blink: Option<Blink>,
    breath: f64,
    look: Follow,
    /// The model's frame in the view: its canvas in model units, the scale and offset its
    /// layout gives it (`CubismModelMatrix`).
    canvas: (f64, f64),
    matrix: Layout,
    random: Random,
}

/// `load(files)` up to the GPU: the model set up, or the message the browser's load throws.
pub fn load(files: &ModelFiles) -> Result<Loaded, String> {
    let read = |path: &str| crate::files::read(&files.source, path);
    let mut warnings = Vec::new();
    let mut optional = |what: &str, path: &str| match read(path) {
        Ok(b) => Some(b),
        Err(e) => {
            warnings.push(format!("{what} {path}: {e}"));
            None
        }
    };
    let s = settings::read(&files.settings)?;
    if s.moc.is_empty() {
        return Err("its .model3.json names no .moc3".into());
    }
    let moc = read(&s.moc)?;
    let unreadable = || format!("couldn't read {} (made with Cubism 5.3 or later, or damaged)", s.moc);
    let groups: Vec<serde_json::Value> = [("EyeBlink", &s.eye_blink), ("LipSync", &s.lip_sync)]
        .into_iter()
        .map(|(name, ids)| serde_json::json!({"Target": "Parameter", "Name": name, "Ids": ids}))
        .collect();
    let model3 = serde_json::json!({"Version": 3, "FileReferences": {"Moc": s.moc, "Textures": []}, "Groups": groups});
    let model3 = Model3::from_json_str(&model3.to_string()).map_err(|e| e.to_string())?;

    let mut expression_names = Vec::new();
    let mut expressions = HashMap::new();
    for (name, file) in &s.expressions {
        let Some(bytes) = optional("expression", file) else { continue };
        // A file that isn't JSON fails the load, as `JSON.parse` throws in the browser; one that
        // is but isn't an expression Mocari reads is left out.
        if let Ok(e) = Expression3::from_json_str(&json_text(&bytes)?) {
            expressions.insert(name.clone(), e);
            expression_names.push(name.clone());
        }
    }
    let physics = match s.physics.as_str() {
        "" => None,
        f => optional("physics", f).map(|b| json_text(&b)).transpose()?.and_then(|t| Physics3::from_json_str(&t).ok()),
    };
    let pose = match s.pose.as_str() {
        "" => None,
        f => optional("pose", f).map(|b| json_text(&b)).transpose()?.and_then(|t| Pose3::from_json_str(&t).ok()),
    };
    // Mocari's reader is new to files Core reads; a panic in it is a file it couldn't read.
    let mut runtime = std::panic::catch_unwind(|| runtime(&moc, model3, pose)).ok().flatten().ok_or_else(unreadable)?;
    if let Some(p) = physics {
        runtime.set_physics(p);
    }

    let mut motions = HashMap::new();
    let mut groups = Vec::new();
    for (group, refs) in &s.motions {
        let mut loaded = 0;
        for (i, m) in refs.iter().enumerate() {
            let Some(bytes) = optional("motion", &m.file) else { continue };
            let Ok(curves) = Motion3::from_json_str(&json_text(&bytes)?) else { continue };
            let fade = |given: f64, own: f32| if given >= 0.0 { given as f32 } else { own };
            let (fade_in, fade_out) =
                (fade(m.fade_in, curves.fade_in_time()), fade(m.fade_out, curves.fade_out_time()));
            motions.insert(format!("{group}_{i}"), Motion { curves, fade_in, fade_out });
            loaded += 1;
        }
        if loaded > 0 {
            groups.push((group.clone(), refs.len() as u32));
        }
    }

    let mut textures = Vec::new();
    for file in &s.textures {
        if file.is_empty() {
            textures.push(None);
            continue;
        }
        let bytes = read(file)?;
        let image = image::load_from_memory(&bytes).map_err(|_| "The source image could not be decoded.".to_owned())?;
        let rgba = image.to_rgba8();
        textures.push(Some(Texture::from_straight(rgba.width(), rgba.height(), rgba.into_raw())));
    }

    let parameters = runtime.parameter_ids().to_vec();
    let c = runtime.canvas();
    let ppu = f64::from(c.pixels_per_unit());
    let canvas = (f64::from(c.width()) / ppu, f64::from(c.height()) / ppu);
    let idle = groups.iter().find(|(g, n)| latch_value::jsstr::to_lower(g) == "idle" && *n > 0).map(|(g, _)| g.clone());
    let saved = runtime.parameter_values().to_vec();
    let model = Model {
        saved,
        blink: (!s.eye_blink.is_empty()).then(Blink::default),
        eye_blink: s.eye_blink.clone(),
        lip_sync: s.lip_sync.clone(),
        matrix: Layout::of(canvas, &s.layout),
        canvas,
        settings: s,
        motions,
        expressions,
        idle,
        manager: MotionManager::new(),
        expression: ExpressionManager::new(),
        breath: 0.0,
        look: Follow::default(),
        runtime,
        random: Random::seeded(),
    };
    let info = Live2DInfo { expressions: expression_names, motions: groups, parameters, warnings };
    Ok(Loaded { model, textures, info })
}

/// `CubismJson`'s reading of a file: UTF-8 (`decodeURIComponent`'s), then `JSON.parse`'s
/// verdict; the text when it's JSON, what was thrown when it isn't.
fn json_text(bytes: &[u8]) -> Result<String, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "URI malformed".to_owned())?;
    latch_value::json::parse(text)?;
    Ok(text.to_owned())
}

/// The moc read into Mocari's runtime; `None` where Core wouldn't read it.
fn runtime(moc: &[u8], model3: Model3, pose: Option<Pose3>) -> Option<ModelRuntime> {
    let version = u32::from_le_bytes(moc.get(4..8)?.try_into().ok()?);
    if version == 0 || version > LATEST_MOC_VERSION {
        return None;
    }
    ModelRuntime::new(
        model3,
        Moc3CanvasInfo::parse(moc).ok()?,
        Moc3ArtMeshes::parse(moc).ok()?,
        Moc3ArtMeshKeyforms::parse(moc).ok()?,
        Moc3Deformers::parse(moc).ok()?,
        Moc3KeyformBindings::parse(moc).ok()?,
        Moc3Ids::parse(moc).ok()?,
        Moc3OffscreenInfo::parse(moc).ok()?,
        Moc3Glues::parse(moc).ok()?,
        Moc3Parts::parse(moc).ok()?,
        Moc3DrawOrderGroups::parse(moc).ok()?,
        pose,
    )
}

impl Model {
    /// `view.play(group, index)` (forced) or the idle's own pick: one of the group's motions that
    /// loaded (that one, or any at random), started over what plays; false when none could be.
    pub fn play(&mut self, group: &str, index: Option<u32>, priority: MotionPriority) -> bool {
        let count = self.settings.motions.iter().find(|(g, _)| g == group).map_or(0, |(_, r)| r.len());
        let loaded: Vec<usize> = (0..count).filter(|i| self.motions.contains_key(&format!("{group}_{i}"))).collect();
        let pick = match index {
            Some(i) => loaded.contains(&(i as usize)).then_some(i as usize),
            None if loaded.is_empty() => None,
            None => Some(loaded[(self.random.next() * loaded.len() as f64) as usize]),
        };
        let Some(m) = pick.and_then(|i| self.motions.get(&format!("{group}_{i}"))) else { return false };
        // A motion plays once: the browser's ignores the file's `Loop`, and the idle picks again.
        let mut player = MotionPlayer::with_looping(m.curves.clone(), false);
        player.set_fade_times(m.fade_in, m.fade_out);
        self.manager.play(player, priority).is_some()
    }

    /// `view.setExpression(name)`: that one faded in over the last, or none (at once).
    pub fn set_expression(&mut self, name: Option<&str>) {
        match name.and_then(|n| self.expressions.get(n)) {
            Some(e) => self.expression.play(e.clone()),
            None => self.expression = ExpressionManager::new(),
        }
    }

    /// The model moved on by `dt` seconds (`LatchModel.step`).
    pub fn step(&mut self, dt: f64, d: &Live2DDrive<'_>) {
        let dt32 = dt as f32;
        let (look_x, look_y) = self.look.update(d.look, dt);
        let r = &mut self.runtime;
        r.reset_part_opacities();
        r.set_opacity(1.0);
        for (i, v) in self.saved.iter().enumerate() {
            r.set_parameter_by_index(i, *v);
        }
        let mut motion_updated = false;
        if self.manager.is_empty() {
            if d.idle
                && let Some(idle) = self.idle.clone()
            {
                self.play(&idle, None, MotionPriority::Idle);
            }
        } else {
            self.manager.tick(dt32);
            self.manager.apply(&mut self.runtime);
            motion_updated = true;
        }
        let r = &mut self.runtime;
        self.saved.clear();
        self.saved.extend_from_slice(r.parameter_values());
        // Blinking only when no motion moved the parameters this frame (Live2D's sample's rule).
        if !motion_updated
            && d.blink
            && let Some(b) = &mut self.blink
        {
            let open = b.update(dt, &mut self.random) as f32;
            for id in &self.eye_blink {
                r.set_parameter(id, open);
            }
        }
        self.expression.tick(dt32);
        self.expression.apply(r);
        for (id, v) in d.values {
            r.set_parameter(id, *v as f32);
        }
        let add = |r: &mut ModelRuntime, id: &str, v: f64| {
            if let Some(cur) = r.parameter_value(id) {
                r.set_parameter(id, (f64::from(cur) + v) as f32);
            }
        };
        add(r, "ParamAngleX", look_x * 30.0);
        add(r, "ParamAngleY", look_y * 30.0);
        add(r, "ParamAngleZ", look_x * look_y * -30.0);
        add(r, "ParamBodyAngleX", look_x * 10.0);
        add(r, "ParamEyeBallX", look_x);
        add(r, "ParamEyeBallY", look_y);
        if d.breath {
            self.breath += dt;
            for (id, offset, peak, cycle, weight) in BREATH {
                let wave = latch_value::math::sin(self.breath * 2.0 * std::f64::consts::PI / cycle);
                add(r, id, (offset + peak * wave) * weight);
            }
        }
        r.apply_physics(dt32);
        if d.mouth > 0.0 {
            if self.lip_sync.is_empty() {
                r.set_parameter("ParamMouthOpenY", d.mouth as f32);
            } else {
                for id in &self.lip_sync {
                    add(r, id, d.mouth);
                }
            }
        }
        r.apply_pose(dt32);
        r.update_meshes();
    }

    /// Where the model's units land in a `width` × `height` frame, as the browser frames it (Live2D's
    /// sample's projection), then zoomed about the frame's centre and moved by `x`, `y` (the
    /// frame's units at zoom 1): column-major, for the renderer.
    pub fn transform(&mut self, width: u32, height: u32, zoom: f64, x: f64, y: f64) -> [f32; 16] {
        let (w, h) = (f64::from(width), f64::from(height));
        let (px, py) = if self.canvas.0 > 1.0 && w < h {
            // `setWidth(2)`, which stays with the model.
            self.matrix.scale = 2.0 / self.canvas.0;
            (1.0, w / h)
        } else {
            (h / w, 1.0)
        };
        let m = &self.matrix;
        let mut t = [0f32; 16];
        t[0] = (zoom * px * m.scale) as f32;
        t[5] = (zoom * py * m.scale) as f32;
        t[10] = 1.0;
        t[12] = (zoom * px * m.x + x * zoom) as f32;
        t[13] = (zoom * py * m.y + y * zoom) as f32;
        t[15] = 1.0;
        t
    }
}

/// `CubismModelMatrix` as a model's `Layout` sets it: one scale (2 units tall unless it says
/// otherwise) and where its canvas's corner falls.
struct Layout {
    scale: f64,
    x: f64,
    y: f64,
}

impl Layout {
    fn of((w, h): (f64, f64), layout: &[(String, f64)]) -> Layout {
        let mut m = Layout { scale: 2.0 / h, x: 0.0, y: 0.0 };
        // The size first, then where it goes, each in the file's order.
        for (k, v) in layout {
            match k.as_str() {
                "width" => m.scale = v / w,
                "height" => m.scale = v / h,
                _ => {}
            }
        }
        for (k, v) in layout {
            match k.as_str() {
                "x" | "left" => m.x = *v,
                "y" | "top" => m.y = *v,
                "center_x" => m.x = v - w * m.scale / 2.0,
                "center_y" => m.y = v - h * m.scale / 2.0,
                "bottom" => m.y = v - h * m.scale,
                "right" => m.x = v - w * m.scale,
                _ => {}
            }
        }
        m
    }
}

/// Blinking: open for a random while (up to 7 s), then closing over 0.1 s, closed for 0.05 s and
/// opening over 0.15 s.
#[derive(Default)]
struct Blink {
    time: f64,
    phase: Phase,
    since: f64,
    next: Option<f64>,
}

#[derive(Default, PartialEq)]
enum Phase {
    #[default]
    Open,
    Closing,
    Closed,
    Opening,
}

impl Blink {
    /// How open the eyes are after `dt` more seconds, 0–1.
    fn update(&mut self, dt: f64, random: &mut Random) -> f64 {
        self.time += dt;
        let now = self.time;
        let next = *self.next.get_or_insert_with(|| now + random.next() * 7.0);
        let along = |since: f64, over: f64| ((now - since) / over).min(1.0);
        match self.phase {
            Phase::Open => {
                if next < now {
                    self.phase = Phase::Closing;
                    self.since = now;
                }
                1.0
            }
            Phase::Closing => {
                let t = along(self.since, 0.1);
                if t >= 1.0 {
                    self.phase = Phase::Closed;
                    self.since = now;
                }
                1.0 - t
            }
            Phase::Closed => {
                if along(self.since, 0.05) >= 1.0 {
                    self.phase = Phase::Opening;
                    self.since = now;
                }
                0.0
            }
            Phase::Opening => {
                let t = along(self.since, 0.15);
                if t >= 1.0 {
                    self.phase = Phase::Open;
                    self.next = Some(now + random.next() * 7.0);
                }
                t
            }
        }
    }
}

/// Where the model looks, following the asked point as a head would: up to 4 units a second,
/// reached in 0.15 s, slowing to stop on it.
#[derive(Default)]
struct Follow {
    at: [f64; 2],
    speed: [f64; 2],
}

impl Follow {
    const TOP: f64 = 4.0;
    const RAMP: f64 = 0.15;

    fn update(&mut self, to: [f64; 2], dt: f64) -> (f64, f64) {
        if dt <= 0.0 {
            return (self.at[0], self.at[1]);
        }
        let (dx, dy) = (to[0] - self.at[0], to[1] - self.at[1]);
        let dist = latch_value::number::js_hypot(&[dx, dy]);
        if dist < 0.01 {
            self.speed = [0.0; 2];
            return (self.at[0], self.at[1]);
        }
        let accel = Self::TOP / Self::RAMP;
        // As fast as it can still stop on the point.
        let want = Self::TOP.min((2.0 * accel * dist).sqrt());
        let goal = [dx / dist * want, dy / dist * want];
        let (cx, cy) = (goal[0] - self.speed[0], goal[1] - self.speed[1]);
        let change = latch_value::number::js_hypot(&[cx, cy]);
        let k = if change > accel * dt { accel * dt / change } else { 1.0 };
        self.speed = [self.speed[0] + cx * k, self.speed[1] + cy * k];
        let step = [self.speed[0] * dt, self.speed[1] * dt];
        // Not past it.
        if latch_value::number::js_hypot(&step) >= dist {
            self.at = to;
            self.speed = [0.0; 2];
        } else {
            self.at = [self.at[0] + step[0], self.at[1] + step[1]];
        }
        (self.at[0], self.at[1])
    }
}

/// `Math.random()` for the blinks and the idle's picks (xorshift64*, seeded from the clock).
struct Random(u64);

impl Random {
    fn seeded() -> Random {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |d| d.as_nanos() as u64);
        Random(t | 1)
    }

    fn next(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_texture_is_premultiplied_with_its_mips() {
        let t = Texture::from_straight(2, 2, vec![255, 0, 0, 128, 0, 255, 0, 255, 0, 0, 255, 0, 10, 20, 30, 255]);
        assert_eq!(t.levels.len(), 2);
        assert_eq!(&t.levels[0].2[..8], &[128, 0, 0, 128, 0, 255, 0, 255]);
        assert_eq!(&t.levels[0].2[8..12], &[0, 0, 0, 0]);
        assert_eq!(t.levels[1], (1, 1, vec![35, 69, 8, 160]));
    }

    #[test]
    fn a_blink_closes_and_opens() {
        let mut b = Blink::default();
        let mut r = Random(7);
        let mut seen = Vec::new();
        for _ in 0..(60 * 10) {
            seen.push(b.update(1.0 / 60.0, &mut r));
        }
        assert!(seen.contains(&0.0), "it closed in 10 s");
        assert!(seen.iter().all(|v| (0.0..=1.0).contains(v)));
        assert_eq!(seen.last().copied().map(|v| v > 0.0), Some(true));
    }

    #[test]
    fn looking_reaches_the_point_and_stops() {
        let mut f = Follow::default();
        let mut at = (0.0, 0.0);
        for _ in 0..60 {
            at = f.update([1.0, -0.5], 1.0 / 60.0);
        }
        assert_eq!(at, (1.0, -0.5));
        let first = Follow::default().update([1.0, 0.0], 1.0 / 60.0);
        assert!(first.0 > 0.0 && first.0 < 0.05, "it starts slowly: {first:?}");
    }

    #[test]
    fn a_layout_places_the_canvas() {
        let m = Layout::of((1.0, 1.75), &[]);
        assert_eq!((m.scale, m.x, m.y), (2.0 / 1.75, 0.0, 0.0));
        let m = Layout::of((2.0, 4.0), &[("center_x".into(), 0.0), ("width".into(), 2.0), ("top".into(), 1.0)]);
        assert_eq!((m.scale, m.x, m.y), (1.0, -1.0, 1.0));
    }
}
