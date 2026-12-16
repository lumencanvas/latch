//! Tracking Overlay (`registry/visual/tracking-overlay/node.ts`): hand, pose and face landmarks drawn
//! over the video in a tech, neon or dots style, on the node's canvas ([`crate::overlay`]).
//!
//! Landmarks are whatever arrived, read as JavaScript reads them: only a list's first point is
//! checked to be one (`isPt`), so the rest go through property reads and arithmetic as they are
//! (`'0.5' * W` is a number, `null.x` throws).

use crate::overlay::{Surface, drawable, field, tech_label};
use latch_core::canvas::{Canvas2d, Op, Prop};
use latch_core::gfx::Gfx;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min, js_round, number_to_string, to_fixed_js, to_number};
use latch_value::object;
use serde_json::Value as J;
use std::f64::consts::PI;
use std::sync::LazyLock;

pub const NODES: &[Ported] = &[Ported::new::<TrackingOverlay>("tracking-overlay")];

/// `HAND_CONNECTIONS`, `POSE_CONNECTIONS` and `Object.values(FACE_CONTOURS)`
/// (`registry/ai/utils/mediapipe-drawing.ts`, as `native/defs/landmarks.json`).
struct Skeletons {
    hand: Vec<(usize, usize)>,
    pose: Vec<(usize, usize)>,
    face: Vec<Vec<usize>>,
}

static SKELETONS: LazyLock<Skeletons> = LazyLock::new(|| {
    let j: J = serde_json::from_str(include_str!("../../../defs/landmarks.json")).expect("landmarks.json");
    let index = |v: &J| v.as_u64().expect("an index") as usize;
    let pairs = |k: &str| j[k].as_array().expect("pairs").iter().map(|p| (index(&p[0]), index(&p[1]))).collect();
    let face = j["face"]
        .as_array()
        .expect("contours")
        .iter()
        .map(|c| c[1].as_array().expect("a contour").iter().map(index).collect());
    Skeletons { hand: pairs("hand"), pose: pairs("pose"), face: face.collect() }
});

const FINGERTIPS: [usize; 5] = [4, 8, 12, 16, 20];
const NOTE_NAMES: [&str; 12] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MONO: &str = "ui-monospace, SFMono-Regular, Menlo, monospace";

/// `noteName(m)`: a MIDI note as C4 and the like.
pub fn note_name(m: f64) -> String {
    let r = js_round(m);
    let i = ((r % 12.0) + 12.0) % 12.0;
    format!("{}{}", NOTE_NAMES[i as usize], number_to_string((r / 12.0).floor() - 1.0))
}

/// `isPt(v)`: an object whose `x` and `y` are numbers.
fn is_pt(v: &Value) -> bool {
    matches!(v, Value::Object(_))
        && matches!(object::get(v, "x").as_ref(), Value::Num(_))
        && matches!(object::get(v, "y").as_ref(), Value::Num(_))
}

/// `landmarkSets(v)`: one list of points, a list of lists, or MediaPipe Hand's All Hands objects.
fn landmark_sets(v: Option<&Value>) -> Vec<Vec<Value>> {
    let Some(Value::Array(items)) = v else { return Vec::new() };
    let Some(first) = items.first() else { return Vec::new() };
    if is_pt(first) {
        return vec![items.to_vec()];
    }
    let mut out = Vec::new();
    for item in items.iter() {
        match item {
            Value::Array(a) if a.first().is_some_and(is_pt) => out.push(a.to_vec()),
            Value::Array(_) => {}
            _ if item.truthy() => {
                if let Value::Array(lm) = object::get(item, "landmarks").as_ref()
                    && lm.first().is_some_and(is_pt)
                {
                    out.push(lm.to_vec());
                }
            }
            _ => {}
        }
    }
    out
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Hand,
    Pose,
    Face,
    Points,
}

impl Kind {
    /// `kindOf(set)`: by how many points.
    fn of(set: &[Value]) -> Kind {
        match set.len() {
            21 => Kind::Hand,
            33 => Kind::Pose,
            n if n >= 468 => Kind::Face,
            _ => Kind::Points,
        }
    }

    fn upper(self) -> &'static str {
        match self {
            Kind::Hand => "HAND",
            Kind::Pose => "POSE",
            Kind::Face => "FACE",
            Kind::Points => "POINTS",
        }
    }
}

/// `set[i]`, `undefined` past the end.
fn at(set: &[Value], i: usize) -> &Value {
    set.get(i).unwrap_or(&Value::Undefined)
}

/// `p.x * W` (or `.y`): the property read, then multiplied as JavaScript does.
fn scaled(p: &Value, key: &str, by: f64) -> Result<f64, NodeError> {
    Ok(to_number(&field(p, key)?) * by)
}

/// `[set[i].x * W, set[i].y * H]`.
fn point(set: &[Value], i: usize, w: f64, h: f64) -> Result<(f64, f64), NodeError> {
    let p = at(set, i);
    Ok((scaled(p, "x", w)?, scaled(p, "y", h)?))
}

/// `${set[i].x.toFixed(2)}` and so on: a number's two places; `toFixed` of anything else throws
/// as V8 says, naming the expression the source reads it through.
fn two_places(v: &Value, expr: &str) -> Result<String, NodeError> {
    match v {
        Value::Num(n) => to_fixed_js(*n, 2.0).map_err(NodeError::new),
        Value::Null | Value::Undefined => field(v, "toFixed").map(|_| String::new()),
        _ => Err(NodeError::new(format!("{expr}.toFixed is not a function"))),
    }
}

/// The drawing options (`o`).
struct Style {
    style: String,
    color: String,
    accent: String,
    lw: f64,
    show_box: bool,
    coords: bool,
}

/// A box drawn around a set (`{ x, y, w, h }`; the label beside it reads the rest).
#[derive(Clone, Copy)]
struct Boxed {
    x: f64,
    y: f64,
    w: f64,
}

/// `drawSet(g, set, idx, W, H, o)`: the skeleton, the joints, the fingertip read-outs and the box.
fn draw_set(
    c: &mut Canvas2d,
    g: &mut dyn Gfx,
    set: &[Value],
    idx: usize,
    w: f64,
    h: f64,
    o: &Style,
) -> Result<Option<Boxed>, NodeError> {
    let kind = Kind::of(set);
    let neon = o.style == "neon";
    let sk = &*SKELETONS;
    c.op(Op::Save);
    c.set(Prop::LineWidth, o.lw);
    c.set(Prop::StrokeStyle, (if neon { &o.accent } else { &o.color }).as_str());
    if neon {
        c.set(Prop::ShadowColor, o.accent.as_str());
        c.set(Prop::ShadowBlur, 14.0);
    }
    if o.style != "dots" {
        c.op(Op::BeginPath);
        match kind {
            Kind::Hand | Kind::Pose => {
                let conns = if kind == Kind::Hand { &sk.hand } else { &sk.pose };
                for &(a, b) in conns {
                    if !at(set, a).truthy() || !at(set, b).truthy() {
                        continue;
                    }
                    let (ax, ay) = point(set, a, w, h)?;
                    let (bx, by) = point(set, b, w, h)?;
                    c.op(Op::MoveTo(ax, ay));
                    c.op(Op::LineTo(bx, by));
                }
            }
            Kind::Face => {
                for path in &sk.face {
                    for (k, &i) in path.iter().enumerate() {
                        if !at(set, i).truthy() {
                            continue;
                        }
                        let (x, y) = point(set, i, w, h)?;
                        c.op(if k == 0 { Op::MoveTo(x, y) } else { Op::LineTo(x, y) });
                    }
                }
            }
            Kind::Points => {}
        }
        c.op(Op::Stroke);
    }

    // Joints: hollow squares (tech), glowing dots (neon, dots); a face mesh only every sixth.
    let step = if kind == Kind::Face { 6 } else { 1 };
    for i in (0..set.len()).step_by(step) {
        let (x, y) = point(set, i, w, h)?;
        let tip = kind == Kind::Hand && FINGERTIPS.contains(&i);
        if o.style == "tech" {
            let s = if tip { 8.0 } else { 5.0 };
            c.set(Prop::StrokeStyle, (if tip { &o.accent } else { &o.color }).as_str());
            c.op(Op::StrokeRect(x - s / 2.0, y - s / 2.0, s, s));
        } else {
            c.set(Prop::FillStyle, (if tip || neon { &o.accent } else { &o.color }).as_str());
            c.op(Op::BeginPath);
            c.op(Op::Arc(x, y, if tip { 4.0 } else { 2.5 }, 0.0, PI * 2.0));
            c.op(Op::Fill);
        }
    }
    c.op(Op::Restore);

    if o.coords && kind == Kind::Hand {
        for i in FINGERTIPS {
            let (x, y) = point(set, i, w, h)?;
            let p = at(set, i);
            let text =
                format!("{} {}", two_places(&field(p, "x")?, "set[i].x")?, two_places(&field(p, "y")?, "set[i].y")?);
            tech_label(c, g, &text, x + 7.0, y - 6.0, &o.accent, 9.0);
        }
    }
    if !o.show_box {
        return Ok(None);
    }
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (1.0, 1.0, 0.0, 0.0);
    for p in set {
        min_x = js_min(min_x, to_number(&field(p, "x")?));
        min_y = js_min(min_y, to_number(&field(p, "y")?));
        max_x = js_max(max_x, to_number(&field(p, "x")?));
        max_y = js_max(max_y, to_number(&field(p, "y")?));
    }
    let pad = 12.0;
    let x = min_x * w - pad;
    let y = min_y * h - pad;
    let bw = (max_x - min_x) * w + pad * 2.0;
    let bh = (max_y - min_y) * h + pad * 2.0;
    let cn = js_min(bw, bh) * 0.18;
    c.op(Op::Save);
    c.set(Prop::StrokeStyle, o.color.as_str());
    c.set(Prop::LineWidth, js_max(1.0, o.lw));
    c.op(Op::BeginPath);
    for (m, l1, l2) in [
        ((x, y + cn), (x, y), (x + cn, y)),
        ((x + bw - cn, y), (x + bw, y), (x + bw, y + cn)),
        ((x + bw, y + bh - cn), (x + bw, y + bh), (x + bw - cn, y + bh)),
        ((x + cn, y + bh), (x, y + bh), (x, y + bh - cn)),
    ] {
        c.op(Op::MoveTo(m.0, m.1));
        c.op(Op::LineTo(l1.0, l1.1));
        c.op(Op::LineTo(l2.0, l2.1));
    }
    c.op(Op::Stroke);
    c.op(Op::Restore);
    let center = |a: f64, b: f64| to_fixed_js((a + b) / 2.0, 2.0).map_err(NodeError::new);
    let tag = format!(
        "{}_{:0>2}  {},{}",
        kind.upper(),
        number_to_string((idx + 1) as f64),
        center(min_x, max_x)?,
        center(min_y, max_y)?
    );
    tech_label(c, g, &tag, x, js_max(12.0, y - 4.0), &o.color, 11.0);
    Ok(Some(Boxed { x, y, w: bw }))
}

/// Tracking Overlay: its canvas, made on its first frame with a renderer.
#[derive(Default)]
pub struct TrackingOverlay {
    surface: Option<Surface>,
}

impl Node for TrackingOverlay {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // Everything the frame reads, read first: the renderer borrows the context.
        let source = ctx.inputs.get("source").cloned().unwrap_or(Value::Undefined);
        let dim = js_max(0.0, js_min(1.0, ctx.num("dim", 0.25)));
        let mut sets = landmark_sets(ctx.inputs.get("landmarks"));
        sets.extend(landmark_sets(ctx.inputs.get("landmarks2")));
        let n_strings = js_max(0.0, js_min(48.0, js_round(ctx.num("strings", 0.0))));
        let (strings_top, strings_bottom) = (ctx.num("stringsTop", 0.15), ctx.num("stringsBottom", 0.85));
        let o = Style {
            style: ctx.str("style", "tech"),
            color: ctx.str("color", "#ffffff"),
            accent: ctx.str("accent", "#00ffcc"),
            lw: ctx.num("lineWidth", 1.5),
            show_box: ctx.bool("showBox", true),
            coords: ctx.bool("showCoords", true),
        };
        let web = ctx.bool("web", true);
        let note = ctx.inputs.get("note").cloned();
        let label = ctx.str("label", "");
        let node_id = ctx.node_id.to_owned();

        let mut out = Outputs::new();
        out.insert("texture".into(), Value::Null);
        let Some(g) = ctx.net().and_then(|n| n.gfx()) else { return Ok(out) };
        if self.surface.is_none() {
            self.surface = Surface::new(g, &node_id);
        }
        let Some(surface) = self.surface.as_mut() else { return Ok(out) };
        let src = drawable(g, &source);
        if let Some((_, w, h)) = &src {
            surface.fit(*w, *h);
        }
        let (w, h) = surface.size();
        let c = &mut surface.canvas;
        match src {
            Some((texture, _, _)) => c.op(Op::DrawImage(texture, 0.0, 0.0, w, h)),
            None => {
                c.set(Prop::FillStyle, "#000");
                c.op(Op::FillRect(0.0, 0.0, w, h));
            }
        }
        if dim > 0.0 {
            c.set(Prop::FillStyle, format!("rgba(0,0,0,{})", number_to_string(dim)));
            c.op(Op::FillRect(0.0, 0.0, w, h));
        }

        // Guide strings: evenly spaced lines; the one nearest the first hand's index tip lights up.
        if n_strings > 0.0 {
            let tip_y = match sets.iter().find(|s| s.len() == 21) {
                Some(hand) => field(at(hand, 8), "y")?,
                None => Value::Null,
            };
            c.op(Op::Save);
            for i in 0..n_strings as usize {
                let i = i as f64;
                let y_n = if n_strings == 1.0 {
                    (strings_top + strings_bottom) / 2.0
                } else {
                    strings_top + ((strings_bottom - strings_top) * i) / (n_strings - 1.0)
                };
                let near = !matches!(tip_y, Value::Null)
                    && (to_number(&tip_y) - y_n).abs()
                        < (strings_bottom - strings_top).abs() / js_max(1.0, n_strings - 1.0) / 2.0;
                c.set(Prop::StrokeStyle, if near { o.accent.as_str() } else { "rgba(255,255,255,0.18)" });
                c.set(Prop::LineWidth, if near { 2.5 } else { 1.0 });
                if near {
                    c.set(Prop::ShadowColor, o.accent.as_str());
                    c.set(Prop::ShadowBlur, 12.0);
                } else {
                    c.set(Prop::ShadowBlur, 0.0);
                }
                c.op(Op::BeginPath);
                c.op(Op::MoveTo(w * 0.04, y_n * h));
                c.op(Op::LineTo(w * 0.96, y_n * h));
                c.op(Op::Stroke);
            }
            c.op(Op::Restore);
        }

        // A web between every fingertip of every hand (and across hands).
        if web {
            let tips: Vec<&Value> =
                sets.iter().filter(|s| s.len() == 21).flat_map(|s| FINGERTIPS.map(|i| at(s, i))).collect();
            if tips.len() > 1 {
                c.op(Op::Save);
                c.set(Prop::StrokeStyle, o.accent.as_str());
                c.set(Prop::GlobalAlpha, 0.35);
                c.set(Prop::LineWidth, 1.0);
                c.op(Op::BeginPath);
                for i in 0..tips.len() {
                    for j in i + 1..tips.len() {
                        c.op(Op::MoveTo(scaled(tips[i], "x", w)?, scaled(tips[i], "y", h)?));
                        c.op(Op::LineTo(scaled(tips[j], "x", w)?, scaled(tips[j], "y", h)?));
                    }
                }
                c.op(Op::Stroke);
                c.op(Op::Restore);
            }
        }

        let mut first_box = None;
        for (i, set) in sets.iter().enumerate() {
            let b = draw_set(c, g, set, i, w, h, &o)?;
            if first_box.is_none() {
                first_box = b;
            }
        }

        let mut parts = vec![label];
        if let Some(Value::Num(m)) = note
            && m.is_finite()
            && !sets.is_empty()
        {
            parts.push(note_name(m));
        }
        let big = parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join("  ");
        if !big.is_empty() {
            let (x, y) = first_box.map_or((16.0, 40.0), |b| (b.x + b.w + 10.0, b.y + 28.0));
            c.op(Op::Save);
            c.set(Prop::Font, format!("bold 28px {MONO}"));
            if o.style == "neon" {
                c.set(Prop::ShadowColor, o.accent.as_str());
                c.set(Prop::ShadowBlur, 16.0);
            }
            c.set(Prop::FillStyle, o.accent.as_str());
            let measured = c.measure_text(g, &big);
            c.op(Op::FillText(big, js_min(x, w - measured - 8.0), y));
            c.op(Op::Restore);
        }

        out.insert("texture".into(), surface.publish(g).unwrap_or(Value::Null));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn latch_core::net::Net) {
        if let (Some(s), Some(g)) = (self.surface.take(), net.gfx()) {
            s.free(g);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_are_named_from_c_minus_one() {
        assert_eq!(note_name(60.0), "C4");
        assert_eq!(note_name(61.6), "D4");
        assert_eq!(note_name(-13.0), "B-3");
        assert_eq!(note_name(0.0), "C-1");
    }

    #[test]
    fn the_skeletons_are_the_apps() {
        assert_eq!(SKELETONS.hand.len(), 23);
        assert_eq!(SKELETONS.pose.len(), 35);
        assert_eq!(SKELETONS.face.len(), 8);
    }
}
