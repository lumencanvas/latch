//! Projection mapping: Corner Pin and Mesh Warp (`registry/projection/corner-pin/node.ts`,
//! `registry/projection/mesh-warp/node.ts`) warp their source in a shader, from four corners or a
//! grid of points; `services/output/warp.ts` has the maths.
//!
//! Both are edited by dragging handles on the output (`services/output/handleDrag.ts`), through
//! the shared output pointer ([`Net::pointer`]): a window host's, or none (never pressed).

use crate::fx::{UNSUPPORTED, VisualGc};
use crate::presets::{self, Preset};
use latch_core::gfx::{Shader, Uniform, UniformValue};
use latch_core::input::PointerState;
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_hypot, js_max, js_min, js_round, to_number};
use latch_value::{Map, Value};
use std::sync::LazyLock;

static CORNER_PIN: LazyLock<&'static Preset> =
    LazyLock::new(|| presets::node_shader("corner-pin").expect("corner-pin's shader"));
static MESH_WARP: LazyLock<&'static Preset> =
    LazyLock::new(|| presets::node_shader("mesh-warp").expect("mesh-warp's shader"));

pub type Pt = [f64; 2];

/// `CORNERS` and `CORNER_HOME`: bottom left, bottom right, top right, top left.
pub const CORNERS: [(&str, Pt); 4] = [("bl", [0.0, 0.0]), ("br", [1.0, 0.0]), ("tr", [1.0, 1.0]), ("tl", [0.0, 1.0])];

/// `squareToQuad(q)`: the homography taking the unit square onto the quad, row major.
pub fn square_to_quad(q: &[Pt; 4]) -> [f64; 9] {
    let [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = *q;
    let sx = x0 - x1 + x2 - x3;
    let sy = y0 - y1 + y2 - y3;
    if sx.abs() < 1e-12 && sy.abs() < 1e-12 {
        return [x1 - x0, x3 - x0, x0, y1 - y0, y3 - y0, y0, 0.0, 0.0, 1.0];
    }
    let (dx1, dx2, dy1, dy2) = (x1 - x2, x3 - x2, y1 - y2, y3 - y2);
    let den = dx1 * dy2 - dx2 * dy1;
    let g = if den == 0.0 { 0.0 } else { (sx * dy2 - dx2 * sy) / den };
    let h = if den == 0.0 { 0.0 } else { (dx1 * sy - sx * dy1) / den };
    [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1.0]
}

/// `invert3(m)`: `None` when it can't be inverted (three corners in a line).
pub fn invert3(m: &[f64; 9]) -> Option<[f64; 9]> {
    let [a, b, c, d, e, f, g, h, i] = *m;
    let big_a = e * i - f * h;
    let big_b = -(d * i - f * g);
    let big_c = d * h - e * g;
    let det = a * big_a + b * big_b + c * big_c;
    if !det.is_finite() || det.abs() < 1e-12 {
        return None;
    }
    let k = 1.0 / det;
    Some([
        big_a * k,
        -(b * i - c * h) * k,
        (b * f - c * e) * k,
        big_b * k,
        (a * i - c * g) * k,
        -(a * f - c * d) * k,
        big_c * k,
        -(a * h - b * g) * k,
        (a * e - b * d) * k,
    ])
}

/// A handle's pick radius, as a share of the output's height (`GRAB`).
pub const GRAB: f64 = 0.06;

/// `nearestHandle(points, p, radius, aspect)`: the index of the handle nearest `p` within
/// `radius` (the last of equals), or -1. Distances are in an output `aspect` wide by 1 high.
pub fn nearest_handle(points: &[Pt], p: Pt, radius: f64, aspect: f64) -> i64 {
    let (mut best, mut best_d) = (-1, radius);
    for (i, [x, y]) in points.iter().enumerate() {
        let d = js_hypot(&[(x - p[0]) * aspect, y - p[1]]);
        if d <= best_d {
            (best, best_d) = (i as i64, d);
        }
    }
    best
}

/// `gridPoints(g)`: a grid's points.
pub fn grid_points(g: &[f64]) -> Vec<Pt> {
    g.chunks_exact(2).map(|c| [c[0], c[1]]).collect()
}

/// `HandleDrag`: a node's drag, made on its first frame with a source.
#[derive(Debug, Clone)]
pub struct HandleDrag {
    /// The pointer's press count when last seen: a change is a new press.
    presses: f64,
    /// The handle being dragged, or -1.
    index: i64,
    /// Handle minus pointer at the grab.
    offset: Pt,
    /// Where the handle was last moved to.
    last: Pt,
}

/// `let claimed = -1` (handleDrag.ts): the press a node has already taken, so two nodes in Edit
/// never pick up handles on the same press. Never reset while the module lives.
struct Claimed(f64);

impl Default for Claimed {
    fn default() -> Self {
        Claimed(-1.0)
    }
}

impl Shared for Claimed {}

/// `DragStep`.
#[derive(Debug, Clone, PartialEq)]
pub enum DragStep {
    Idle,
    Move(usize, Pt),
    Release(usize, Pt),
}

fn pointer(ctx: &mut Ctx<'_>) -> PointerState {
    ctx.net().map(|n| n.pointer()).unwrap_or_default()
}

/// `newHandleDrag()`.
fn new_drag(ctx: &mut Ctx<'_>) -> HandleDrag {
    HandleDrag { presses: pointer(ctx).presses, index: -1, offset: [0.0, 0.0], last: [0.0, 0.0] }
}

/// `stepHandleDrag(drag, handles, edit, aspect)`: a new press near a handle (with Edit on) picks
/// it up; while the pointer is down it moves, clamped to the output; letting go, or Edit going
/// off, releases it.
fn step_drag(ctx: &mut Ctx<'_>, drag: &mut HandleDrag, handles: &[Pt], edit: bool, aspect: f64) -> DragStep {
    let p = pointer(ctx);
    if p.presses != drag.presses {
        drag.presses = p.presses;
        let claimed = ctx.shared::<Claimed>();
        if edit && p.down && claimed.0 != p.presses {
            drag.index = nearest_handle(handles, [p.click_x, p.click_y], GRAB, aspect);
            if drag.index >= 0 {
                claimed.0 = p.presses;
                let h = handles[drag.index as usize];
                drag.offset = [h[0] - p.click_x, h[1] - p.click_y];
                drag.last = h;
            }
        }
    }
    if drag.index < 0 {
        return DragStep::Idle;
    }
    let index = drag.index as usize;
    if edit && p.down {
        let x = p.drag_x + drag.offset[0];
        let y = p.drag_y + drag.offset[1];
        drag.last = [js_min(1.0, js_max(0.0, x)), js_min(1.0, js_max(0.0, y))];
        return DragStep::Move(index, drag.last);
    }
    drag.index = -1;
    DragStep::Release(index, drag.last)
}

/// The node's drag (made now if it has none) stepped once, and the handle it holds after.
fn drag_step(
    slot: &mut Option<HandleDrag>,
    ctx: &mut Ctx<'_>,
    handles: &[Pt],
    edit: bool,
    aspect: f64,
) -> (DragStep, f64) {
    if slot.is_none() {
        *slot = Some(new_drag(ctx));
    }
    let drag = slot.as_mut().expect("made above");
    let step = step_drag(ctx, drag, handles, edit, aspect);
    (step, drag.index as f64)
}

fn uniform(name: &str, ty: &'static str, value: UniformValue) -> Uniform {
    Uniform { name: name.to_owned(), ty, value }
}

/// `resolveEffectSource(id, …)`: the source (a camera's drawn on the node's canvas first) and its
/// size (`|| 512` a side), or `None` for no texture.
fn source(ctx: &mut Ctx<'_>, input: &Value) -> Option<(Value, f64, f64)> {
    let id = ctx.node_id.to_owned();
    latch_core::gfx::effect_source(ctx.net()?.gfx()?, &id, input)
}

fn no_source(input: &Value) -> Outputs {
    let mut out = Outputs::new();
    out.insert("texture".into(), Value::Null);
    out.insert("_error".into(), if input.truthy() { UNSUPPORTED.into() } else { Value::Null });
    out
}

/// `compileFxMaterial(ctx.nodeId, FRAGMENT, UNIFORMS)`: kept once compiled, a failure tried again.
/// Only reached with a source, so with a renderer.
fn compiled(slot: &mut Option<Shader>, ctx: &mut Ctx<'_>, preset: &Preset) -> Result<Shader, String> {
    if let Some(s) = *slot {
        return Ok(s);
    }
    let stage = preset.stages.last().expect("a node shader has a stage");
    let g = ctx.net().and_then(|n| n.gfx()).expect("a source means a renderer");
    Ok(*slot.insert(g.compile(&stage.code, &preset.defs)?))
}

/// Render under the node's id at the source's size, the time set first; `None` when the context
/// is lost.
fn render(ctx: &mut Ctx<'_>, shader: Shader, uniforms: &[Uniform], w: f64, h: f64) -> Option<Value> {
    let (total_time, id) = (ctx.total_time, ctx.node_id);
    let g = ctx.net().and_then(|n| n.gfx())?;
    g.set_time(total_time);
    g.render(shader, uniforms, id, Some(w), Some(h))
}

fn free(shader: &mut Option<Shader>, net: &mut dyn Net) {
    if let (Some(s), Some(g)) = (shader.take(), net.gfx()) {
        g.free(s);
    }
}

/// Corner Pin.
#[derive(Default)]
pub struct CornerPin {
    shader: Option<Shader>,
    drag: Option<HandleDrag>,
}

impl Node for CornerPin {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let input = ctx.inputs.get("source").cloned().unwrap_or(Value::Undefined);
        let Some((input, w, h)) = source(ctx, &input) else { return Ok(no_source(&input)) };

        let mut pts: [Pt; 4] =
            CORNERS.map(|(c, home)| [ctx.num(&format!("{c}X"), home[0]), ctx.num(&format!("{c}Y"), home[1])]);
        let edit = ctx.bool("edit", false);
        let mut out = Outputs::new();
        let (step, active) = drag_step(&mut self.drag, ctx, &pts, edit, w / h);
        match step {
            DragStep::Idle => {}
            DragStep::Move(i, to) => {
                pts[i] = to;
                let c = CORNERS[i].0;
                ctx.set_override(&format!("{c}X"), Value::Num(to[0]));
                ctx.set_override(&format!("{c}Y"), Value::Num(to[1]));
            }
            DragStep::Release(i, to) => {
                pts[i] = to;
                let c = CORNERS[i].0;
                let values =
                    Map::from_iter([(format!("{c}X"), Value::Num(to[0])), (format!("{c}Y"), Value::Num(to[1]))]);
                finish_drag(ctx, values, &mut out);
            }
        }

        let inv = invert3(&square_to_quad(&pts));
        out.insert(
            "_error".into(),
            if inv.is_some() { Value::Null } else { "Three corners are in a line: move one out".into() },
        );
        let m = inv.unwrap_or([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]);
        let shader = match compiled(&mut self.shader, ctx, &CORNER_PIN) {
            Ok(s) => s,
            Err(e) => {
                out.insert("texture".into(), Value::Null);
                out.insert("_error".into(), e.into());
                return Ok(out);
            }
        };
        let mut uniforms = vec![
            uniform("u_h0", "vec3", UniformValue::Nums(m[0..3].to_vec())),
            uniform("u_h1", "vec3", UniformValue::Nums(m[3..6].to_vec())),
            uniform("u_h2", "vec3", UniformValue::Nums(m[6..9].to_vec())),
        ];
        for (i, p) in pts.iter().enumerate() {
            uniforms.push(uniform(&format!("u_c{i}"), "vec2", UniformValue::Nums(p.to_vec())));
        }
        uniforms.push(uniform("u_edit", "float", UniformValue::Num(if edit { 1.0 } else { 0.0 })));
        uniforms.push(uniform("u_active", "float", UniformValue::Num(active)));
        uniforms.push(uniform("iChannel0", "sampler2D", UniformValue::Texture(Some(input))));
        let texture = render(ctx, shader, &uniforms, w, h);
        out.insert("texture".into(), texture.unwrap_or(Value::Null));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        free(&mut self.shader, net);
        self.drag = None;
    }
}

/// Mesh Warp's largest grid (`MAX`): the shader always holds MAX × MAX points.
const MAX: usize = 5;

/// `Grid`: x, y of each point, row by row from the bottom.
pub type Grid = Vec<f64>;

/// `homeGrid(cols, rows)`.
pub fn home_grid(cols: usize, rows: usize) -> Grid {
    let mut g = Vec::with_capacity(cols * rows * 2);
    for j in 0..rows {
        for i in 0..cols {
            g.push(i as f64 / (cols - 1) as f64);
            g.push(j as f64 / (rows - 1) as f64);
        }
    }
    g
}

fn at(g: &[f64], cols: usize, i: usize, j: usize) -> Pt {
    [g[(j * cols + i) * 2], g[(j * cols + i) * 2 + 1]]
}

/// `warpForward(g, cols, rows, s)`: where the grid takes a point of the unit square.
pub fn warp_forward(g: &[f64], cols: usize, rows: usize, s: Pt) -> Pt {
    let (cm, rm) = ((cols - 1) as f64, (rows - 1) as f64);
    let fx = js_min(cm, js_max(0.0, s[0] * cm));
    let fy = js_min(rm, js_max(0.0, s[1] * rm));
    let i = js_min((cols - 2) as f64, fx.floor());
    let j = js_min((rows - 2) as f64, fy.floor());
    let (u, v) = (fx - i, fy - j);
    let (i, j) = (i as usize, j as usize);
    let (a, b, c, d) = (at(g, cols, i, j), at(g, cols, i + 1, j), at(g, cols, i + 1, j + 1), at(g, cols, i, j + 1));
    let mix = |k: usize| (1.0 - u) * (1.0 - v) * a[k] + u * (1.0 - v) * b[k] + u * v * c[k] + (1.0 - u) * v * d[k];
    [mix(0), mix(1)]
}

/// `resampleGrid(g, cols, rows, toCols, toRows)`: the same shape on another grid.
pub fn resample_grid(g: &[f64], cols: usize, rows: usize, to_cols: usize, to_rows: usize) -> Grid {
    let mut out = Vec::with_capacity(to_cols * to_rows * 2);
    for j in 0..to_rows {
        for i in 0..to_cols {
            let s = [i as f64 / (to_cols - 1) as f64, j as f64 / (to_rows - 1) as f64];
            out.extend(warp_forward(g, cols, rows, s));
        }
    }
    out
}

/// `gridSizeOf(g)`: the side of a saved grid of finite numbers, 2 to MAX, else 0.
///
/// An `undefined` in the list is a hole (the only kind a grid gets: a move past the end of a grid
/// that shrank under a held point, below), which `every` skips.
pub fn grid_size_of(g: &Value) -> usize {
    let Value::Array(items) = g else { return 0 };
    if !items.iter().all(|v| matches!(v, Value::Undefined) || matches!(v, Value::Num(n) if n.is_finite())) {
        return 0;
    }
    let n = js_round((items.len() as f64 / 2.0).sqrt());
    if (2.0..=MAX as f64).contains(&n) && (n * n * 2.0) as usize == items.len() { n as usize } else { 0 }
}

/// `sizeOf(raw)`: `Math.min(MAX, Math.max(2, Math.round(Number(raw)) || 3))`.
fn size_of(raw: &str) -> usize {
    let r = js_round(to_number(&Value::Str(raw.to_owned())));
    let r = if r == 0.0 || r.is_nan() { 3.0 } else { r };
    js_min(MAX as f64, js_max(2.0, r)) as usize
}

fn numbers(g: &[f64]) -> Value {
    Value::array(g.iter().map(|v| Value::Num(*v)).collect())
}

/// `finishDrag(nodeId, values, out)`: a node in the flow commits its overrides once, after the
/// frame; one in a subflow (its id `instance/inner`) hands them to the engine as `_controlUpdates`
/// and drops its overrides now.
fn finish_drag(ctx: &mut Ctx<'_>, values: Map, out: &mut Outputs) {
    let keys: Vec<String> = values.keys().cloned().collect();
    if ctx.node_id.contains('/') {
        out.insert("_controlUpdates".into(), Value::Object(values.into()));
        for k in &keys {
            ctx.clear_override(k);
        }
        return;
    }
    ctx.commit_controls(&keys);
}

/// Mesh Warp.
#[derive(Default)]
pub struct MeshWarp {
    shader: Option<Shader>,
    drag: Option<HandleDrag>,
}

impl Node for MeshWarp {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let input = ctx.inputs.get("source").cloned().unwrap_or(Value::Undefined);
        let Some((input, w, h)) = source(ctx, &input) else { return Ok(no_source(&input)) };

        let mut out = Outputs::new();
        let n = size_of(&ctx.str("grid", "3"));
        // `getOverrides(ctx.nodeId)?.get('points') ?? ctx.controls.get('points')`.
        let saved = match ctx.overrides.and_then(|o| o.get("points")) {
            Some(v) if !v.is_nullish() => v.clone(),
            _ => ctx.control("points").clone(),
        };
        let saved_n = grid_size_of(&saved);
        // The grid as the JS array holds it (holes and all, as `undefined`), and as numbers for
        // the maths (a hole reads as NaN, as `undefined` does in arithmetic).
        let mut held: Vec<Value> = if saved_n == 0 {
            home_grid(n, n).into_iter().map(Value::Num).collect()
        } else {
            let Value::Array(items) = &saved else { unreachable!("a grid is a list") };
            if saved_n == n {
                items.to_vec()
            } else {
                // The grid size changed: the same shape on the new grid, saved once.
                let saved: Grid = items.iter().map(to_number).collect();
                let g = resample_grid(&saved, saved_n, saved_n, n, n);
                ctx.set_override("points", numbers(&g));
                finish_drag(ctx, Map::from_iter([("points".to_owned(), numbers(&g))]), &mut out);
                g.into_iter().map(Value::Num).collect()
            }
        };
        let mut g: Grid = held.iter().map(to_number).collect();

        let edit = ctx.bool("edit", false);
        let (step, active) = drag_step(&mut self.drag, ctx, &grid_points(&g), edit, w / h);
        match step {
            DragStep::Idle => {}
            DragStep::Move(i, to) => {
                // `g[i * 2] = …`: past the end when the grid shrank under the held point, which
                // grows the array with holes between, as JS does.
                if held.len() < i * 2 + 2 {
                    held.resize(i * 2 + 2, Value::Undefined);
                    g.resize(i * 2 + 2, f64::NAN);
                }
                (held[i * 2], held[i * 2 + 1]) = (Value::Num(to[0]), Value::Num(to[1]));
                (g[i * 2], g[i * 2 + 1]) = (to[0], to[1]);
                ctx.set_override("points", Value::array(held.clone()));
            }
            DragStep::Release(..) => {
                finish_drag(ctx, Map::from_iter([("points".to_owned(), Value::array(held))]), &mut out);
            }
        }

        let mut packed = vec![0.0; MAX * MAX * 3];
        for j in 0..n {
            for i in 0..n {
                packed[(j * MAX + i) * 3] = g[(j * n + i) * 2];
                packed[(j * MAX + i) * 3 + 1] = g[(j * n + i) * 2 + 1];
            }
        }
        let shader = match compiled(&mut self.shader, ctx, &MESH_WARP) {
            Ok(s) => s,
            Err(e) => {
                out.insert("texture".into(), Value::Null);
                out.insert("_error".into(), e.into());
                return Ok(out);
            }
        };
        let uniforms = [
            uniform("u_pts", "vec3[]", UniformValue::Nums(packed)),
            uniform("u_cols", "float", UniformValue::Num(n as f64)),
            uniform("u_rows", "float", UniformValue::Num(n as f64)),
            uniform("u_edit", "float", UniformValue::Num(if edit { 1.0 } else { 0.0 })),
            uniform("u_active", "float", UniformValue::Num(active)),
            uniform("iChannel0", "sampler2D", UniformValue::Texture(Some(input))),
        ];
        let texture = render(ctx, shader, &uniforms, w, h);
        out.insert("texture".into(), texture.unwrap_or(Value::Null));
        out.insert("_error".into(), Value::Null);
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        free(&mut self.shader, net);
        self.drag = None;
    }
}

pub const NODES: &[Ported] = &[Ported::new::<CornerPin>("corner-pin"), Ported::new::<MeshWarp>("mesh-warp")];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_home_corners_map_the_square_onto_itself() {
        let home = CORNERS.map(|(_, p)| p);
        assert_eq!(invert3(&square_to_quad(&home)), Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]));
        assert_eq!(invert3(&square_to_quad(&[[0.0, 0.0], [0.5, 0.5], [1.0, 1.0], [0.2, 0.2]])), None);
    }

    #[test]
    fn grids_resample_and_size() {
        let g = home_grid(3, 3);
        // As the app's `resampleGrid(homeGrid(3, 3), 3, 3, 4, 4)`: not quite a flat 4 × 4 grid.
        let r = resample_grid(&g, 3, 3, 4, 4);
        assert_eq!(r[18..22], [0.3333333333333333, 0.6666666666666667, 0.6666666666666667, 0.6666666666666666]);
        assert_eq!(r.len(), home_grid(4, 4).len());
        assert_eq!(grid_size_of(&numbers(&g)), 3);
        assert_eq!(grid_size_of(&numbers(&g[..16])), 0);
        assert_eq!((size_of(""), size_of("0x4"), size_of("9"), size_of("1"), size_of("4.5")), (3, 4, 5, 2, 5));
    }
}
