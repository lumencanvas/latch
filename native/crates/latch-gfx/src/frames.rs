//! The nodes that keep frames across frames: Feedback (the last frame, fed back under the source),
//! Frame Delay (a ring of past frames) and Pixel Sort (its last result, sorted further in
//! Accumulate mode). `registry/visual/feedback/node.ts`, `registry/visual/frame-delay/node.ts` and
//! `registry/visual/image-fx-pixel-sort/node.ts`.

use crate::fx::{UNSUPPORTED, VisualGc, fx_uniform_values};
use crate::presets::{self, Preset};
use latch_core::gfx::{Gfx, Shader, Uniform, UniformValue};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round};
use std::collections::HashMap;
use std::sync::LazyLock;

static FEEDBACK: LazyLock<&'static Preset> = LazyLock::new(|| presets::get("feedback").expect("the feedback preset"));
static COPY: LazyLock<&'static Preset> = LazyLock::new(|| presets::get("passthrough").expect("the passthrough preset"));
static SORT: LazyLock<&'static Preset> = LazyLock::new(|| presets::get("pixel-sort").expect("the pixel-sort preset"));

/// GPU memory the delay ring may use (`DELAY_MEMORY_BUDGET`).
const DELAY_MEMORY_BUDGET: f64 = 256.0 * 1024.0 * 1024.0;

fn sampler(name: &str, texture: Option<Value>) -> Uniform {
    Uniform { name: name.to_owned(), ty: "sampler2D", value: UniformValue::Texture(texture) }
}

/// `resolveEffectSource(id, renderer, input)` for what reaches a native node (a texture, a camera's
/// drawn on the node's canvas first): the texture and its size (`|| 512` a side), or `None`.
fn source(gfx: Option<&mut (dyn Gfx + '_)>, id: &str, input: &Value) -> Option<(Value, f64, f64)> {
    latch_core::gfx::effect_source(gfx?, id, input)
}

/// No source: `texture` null, then `extra`, then `_error` (the unsupported message when the input
/// is truthy, else null).
fn no_source(input: &Value, extra: &[(&str, Value)]) -> Outputs {
    let mut out = Outputs::new();
    out.insert("texture".into(), Value::Null);
    for (k, v) in extra {
        out.insert((*k).into(), v.clone());
    }
    out.insert("_error".into(), if input.truthy() { UNSUPPORTED.into() } else { Value::Null });
    out
}

/// `compileFxMaterial(key, preset.fragmentCode, preset.uniforms)`: compiled once, kept until Stop.
fn compiled(slot: &mut Option<Shader>, gfx: Option<&mut dyn Gfx>, preset: &Preset) -> Result<Shader, String> {
    if let Some(s) = *slot {
        return Ok(s);
    }
    let stage = preset.stages.last().expect("a preset has a stage");
    let s = match gfx {
        Some(g) => g.compile(&stage.code, &preset.defs)?,
        None => Shader(0),
    };
    *slot = Some(s);
    Ok(s)
}

/// `scaledSize(w, h, resolution)`, the Resolution control read as text: full, quarter, else half.
fn scaled_size(ctx: &Ctx<'_>, w: f64, h: f64) -> (f64, f64) {
    let f = match ctx.str("resolution", "half").as_str() {
        "full" => 1.0,
        "quarter" => 0.25,
        _ => 0.5,
    };
    (js_max(1.0, js_round(w * f)), js_max(1.0, js_round(h * f)))
}

/// `inputs.get(name) ?? controls.get(name)`, what an fx node's uniforms read.
fn wired_or_control(ctx: &Ctx<'_>) -> impl Fn(&str) -> Value {
    let (inputs, controls) = (ctx.inputs, ctx.controls);
    move |name| match inputs.get(name) {
        Some(v) if !v.is_nullish() => v.clone(),
        _ => controls.get(name).cloned().unwrap_or(Value::Undefined),
    }
}

fn failed(error: String) -> Outputs {
    let mut out = Outputs::new();
    out.insert("texture".into(), Value::Null);
    out.insert("_error".into(), error.into());
    out
}

/// Feedback's trail (`feedbackState`): which of the two targets is next, the last frame, and the
/// size it was drawn at. Stop drops it.
struct Trail {
    flip: bool,
    prev: Option<Value>,
    w: f64,
    h: f64,
}

#[derive(Default)]
pub struct Feedback {
    shader: Option<Shader>,
    trail: Option<Trail>,
}

impl Node for Feedback {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let input = ctx.inputs.get("source").cloned().unwrap_or(Value::Undefined);
        let id = ctx.node_id.to_owned();
        let (input, w, h) = {
            let mut gfx = ctx.net().and_then(|n| n.gfx());
            let Some(src) = source(gfx.as_deref_mut(), &id, &input) else { return Ok(no_source(&input, &[])) };
            if let Err(e) = compiled(&mut self.shader, gfx, &FEEDBACK) {
                return Ok(failed(e));
            }
            src
        };
        let shader = self.shader.expect("compiled above");
        let trail = self.trail.get_or_insert(Trail { flip: false, prev: None, w: 0.0, h: 0.0 });
        // A resize reallocates the targets, so the old previous frame is gone.
        if ctx.trig("reset") || trail.w != w || trail.h != h {
            trail.prev = None;
        }
        trail.w = w;
        trail.h = h;

        let (total_time, node_id) = (ctx.total_time, ctx.node_id);
        let mut uniforms = fx_uniform_values(&FEEDBACK.uniforms, wired_or_control(ctx));
        uniforms.push(sampler("iChannel0", Some(input)));
        uniforms.push(sampler("iChannel1", trail.prev.clone()));
        let id = format!("{node_id}_{}", if trail.flip { "b" } else { "a" });
        let texture = ctx.net().and_then(|n| n.gfx()).and_then(|g| {
            g.set_time(total_time);
            g.render(shader, &uniforms, &id, Some(w), Some(h))
        });
        trail.prev = texture.clone();
        trail.flip = !trail.flip;
        let mut out = Outputs::new();
        out.insert("texture".into(), texture.unwrap_or(Value::Null));
        out.insert("_error".into(), Value::Null);
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.trail = None;
        if let (Some(s), Some(g)) = (self.shader.take(), net.gfx()) {
            g.free(s);
        }
    }
}

/// Frame Delay's ring (`frameDelayState`): frames written since it last started over, its slots'
/// textures by index (a slot not held is null; kept sparse, since the length can reach 2^26), and
/// the size it holds. Stop drops it; its targets stay until the node goes, as every visual node's.
struct Ring {
    written: u64,
    len: u64,
    slots: HashMap<u64, Value>,
    w: f64,
    h: f64,
}

#[derive(Default)]
pub struct FrameDelay {
    shader: Option<Shader>,
    ring: Option<Ring>,
}

impl Node for FrameDelay {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let input = ctx.inputs.get("source").cloned().unwrap_or(Value::Undefined);
        let id = ctx.node_id.to_owned();
        let (input, sw, sh) = {
            let mut gfx = ctx.net().and_then(|n| n.gfx());
            let Some(src) = source(gfx.as_deref_mut(), &id, &input) else {
                return Ok(no_source(&input, &[("delay", Value::Num(0.0))]));
            };
            if let Err(e) = compiled(&mut self.shader, gfx, &COPY) {
                return Ok(failed(e));
            }
            src
        };
        let shader = self.shader.expect("compiled above");

        // `scaledSize`, `maxDelayFrames`, then the delay clamped to what fits.
        let (w, h) = scaled_size(ctx, sw, sh);
        let max_frames = js_max(1.0, (DELAY_MEMORY_BUDGET / js_max(1.0, w * h * 4.0)).floor() - 1.0);
        // `num` is finite, so this is a whole number from 1 to 2^26 - 1.
        let frames = js_max(1.0, js_min(js_round(ctx.num("frames", 30.0)), max_frames)) as u64;
        let len = frames + 1;

        let node_id = ctx.node_id;
        let mut gfx = ctx.net().and_then(|n| n.gfx());
        let ring = self.ring.get_or_insert(Ring { written: 0, len: 0, slots: HashMap::new(), w: 0.0, h: 0.0 });
        // A new size or delay length starts the ring over; slots it no longer needs are freed now.
        if ring.w != w || ring.h != h || ring.len != len {
            if ring.len > len
                && let Some(g) = gfx.as_deref_mut()
            {
                for k in len..ring.len {
                    g.delete_render_target(&format!("{node_id}_r{k}"));
                }
            }
            *ring = Ring { written: 0, len, slots: HashMap::new(), w, h };
        }

        // `ringStep(written, frames)`.
        let delay = frames.min(ring.written);
        let write = ring.written % len;
        let read = (ring.written - delay) % len;
        let texture = gfx.and_then(|g| {
            g.render(shader, &[sampler("iChannel0", Some(input))], &format!("{node_id}_r{write}"), Some(w), Some(h))
        });
        match texture {
            Some(t) => ring.slots.insert(write, t),
            None => ring.slots.remove(&write),
        };
        ring.written += 1;
        let shown = ring.slots.get(&read).or_else(|| ring.slots.get(&write)).cloned();
        let mut out = Outputs::new();
        out.insert("texture".into(), shown.unwrap_or(Value::Null));
        out.insert("delay".into(), Value::Num(delay as f64));
        out.insert("_error".into(), Value::Null);
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.ring = None;
        if let (Some(s), Some(g)) = (self.shader.take(), net.gfx()) {
            g.free(s);
        }
    }
}

/// Pixel Sort's last result (`pixelSortState`), the size it was sorted at, and which of its two
/// targets is next. Stop drops it.
struct Sorted {
    prev: Option<Value>,
    w: f64,
    h: f64,
    flip: bool,
}

#[derive(Default)]
pub struct PixelSort {
    shader: Option<Shader>,
    state: Option<Sorted>,
}

impl Node for PixelSort {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let input = ctx.inputs.get("source").cloned().unwrap_or(Value::Undefined);
        let id = ctx.node_id.to_owned();
        let (input, sw, sh) = {
            let mut gfx = ctx.net().and_then(|n| n.gfx());
            let Some(src) = source(gfx.as_deref_mut(), &id, &input) else { return Ok(no_source(&input, &[])) };
            if let Err(e) = compiled(&mut self.shader, gfx, &SORT) {
                return Ok(failed(e));
            }
            src
        };
        let shader = self.shader.expect("compiled above");

        let (w, h) = scaled_size(ctx, sw, sh);
        let steps = js_max(1.0, js_min(96.0, js_round(ctx.num("steps", 24.0)))) as u32;
        let state = self.state.get_or_insert(Sorted { prev: None, w: 0.0, h: 0.0, flip: false });
        if ctx.trig("reset") || state.w != w || state.h != h {
            state.prev = None;
        }
        state.w = w;
        state.h = h;

        let (total_time, node_id) = (ctx.total_time, ctx.node_id);
        let values = fx_uniform_values(&SORT.uniforms, wired_or_control(ctx));
        let accumulate = ctx.str("mode", "live") == "accumulate";
        let mut current = match &state.prev {
            Some(prev) if accumulate => Some(prev.clone()),
            _ => Some(input),
        };
        let mut gfx = ctx.net().and_then(|n| n.gfx());
        if let Some(g) = gfx.as_deref_mut() {
            g.set_time(total_time);
        }
        for i in 0..steps {
            let mut uniforms = values.clone();
            uniforms.push(Uniform { name: "u_parity".into(), ty: "float", value: UniformValue::Num(f64::from(i % 2)) });
            uniforms.push(sampler("iChannel0", current.take()));
            let id = format!("{node_id}_{}", if state.flip { "b" } else { "a" });
            current = gfx.as_deref_mut().and_then(|g| g.render(shader, &uniforms, &id, Some(w), Some(h)));
            state.flip = !state.flip;
        }
        state.prev = current.clone();
        let mut out = Outputs::new();
        out.insert("texture".into(), current.unwrap_or(Value::Null));
        out.insert("_error".into(), Value::Null);
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.state = None;
        if let (Some(s), Some(g)) = (self.shader.take(), net.gfx()) {
            g.free(s);
        }
    }
}

pub const NODES: &[Ported] = &[
    Ported::new::<Feedback>("feedback"),
    Ported::new::<FrameDelay>("frame-delay"),
    Ported::new::<PixelSort>("image-fx-pixel-sort"),
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_presets_load() {
        assert_eq!(FEEDBACK.stages.len(), 1);
        assert!(COPY.uniforms.is_empty());
    }
}
