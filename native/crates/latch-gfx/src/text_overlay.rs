//! Text Overlay (`registry/visual/text-overlay/node.ts`): words and live numbers drawn over a
//! texture (or black), on the node's canvas ([`crate::overlay`]).

use crate::overlay::{Surface, drawable};
use latch_core::canvas::{Op, Prop};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_round, number_to_string, to_fixed_js, to_js_string};
use latch_value::object::inherited;
use latch_value::regexp::RegExp;
use std::sync::LazyLock;

pub const NODES: &[Ported] = &[Ported::new::<TextOverlay>("text-overlay")];

static VALUE2: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"\{value2\}", "g").expect("valid"));
static VALUE: LazyLock<RegExp> = LazyLock::new(|| RegExp::new(r"\{value\}", "g").expect("valid"));

/// `FONTS[key] ?? FONTS.mono`, as a template literal prints it: a key `Object.prototype` has gives
/// that member (a function's source, or the prototype itself through `__proto__`).
fn font_family(key: &str) -> String {
    match key {
        "mono" => "ui-monospace, SFMono-Regular, Menlo, monospace".to_owned(),
        "sans" => "system-ui, -apple-system, Helvetica, Arial, sans-serif".to_owned(),
        "serif" => "Georgia, \"Times New Roman\", serif".to_owned(),
        "__proto__" => "[object Object]".to_owned(),
        _ => inherited(key).map_or_else(|| font_family("mono"), str::to_owned),
    }
}

/// `fillText`'s `fmt`: a finite number to `decimals` places, nothing for `null` and `undefined`,
/// anything else as `String()` prints it.
fn fmt(x: &Value, decimals: f64) -> Result<String, NodeError> {
    match x {
        Value::Num(n) if n.is_finite() => to_fixed_js(*n, decimals).map_err(NodeError::new),
        Value::Undefined | Value::Null => Ok(String::new()),
        other => Ok(to_js_string(other)),
    }
}

/// `fillText(t, v, v2, decimals)`: {value2}, then {value}, replaced (a replacement's `$&` and the
/// like apply). Both are formatted whether or not `t` has them.
pub fn fill_text(t: &str, v: &Value, v2: &Value, decimals: f64) -> Result<String, NodeError> {
    let t = VALUE2.replace(t, &fmt(v2, decimals)?);
    Ok(VALUE.replace(&t, &fmt(v, decimals)?))
}

/// Text Overlay: its canvas, made on its first frame with a renderer.
#[derive(Default)]
pub struct TextOverlay {
    surface: Option<Surface>,
}

impl Node for TextOverlay {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = |ctx: &Ctx<'_>, id: &str| ctx.inputs.get(id).cloned().unwrap_or(Value::Undefined);
        // Everything the frame reads, read first: the renderer borrows the context.
        let source = input(ctx, "source");
        let (value, value2) = (input(ctx, "value"), input(ctx, "value2"));
        let template = match ctx.inputs.get("text") {
            Some(Value::Str(s)) => s.to_string(),
            _ => ctx.str("text", "SCORE {value}"),
        };
        let sub_template = match ctx.inputs.get("subtitle") {
            Some(Value::Str(s)) => s.to_string(),
            _ => ctx.str("subtitle", ""),
        };
        let decimals = js_max(0.0, js_round(ctx.num("decimals", 0.0)));
        let line = fill_text(&template, &value, &value2, decimals);
        let subtitle = line.is_ok().then(|| fill_text(&sub_template, &value, &value2, decimals));
        let size_control = ctx.num("size", 36.0);
        let family = font_family(&ctx.str("font", "mono"));
        let pos = ctx.str("position", "top-left");
        let boxed = ctx.bool("box", false);
        let glow = ctx.num("glowAmount", 0.6);
        let glow_color = ctx.str("glow", "#00e5ff");
        let color = ctx.str("color", "#ffffff");
        let node_id = ctx.node_id.to_owned();

        let mut out = Outputs::new();
        out.insert("texture".into(), Value::Null);
        let Some(g) = ctx.net().and_then(|n| n.gfx()) else { return Ok(out) };
        if self.surface.is_none() {
            self.surface = Surface::new(g, &node_id);
        }
        let Some(surface) = self.surface.as_mut() else { return Ok(out) };

        let src = drawable(g, &source);
        match &src {
            Some((_, w, h)) => surface.fit(*w, *h),
            None if surface.canvas.width() != 1280 => surface.fit(1280.0, 720.0),
            None => {}
        }
        let (cw, ch) = surface.size();
        let c = &mut surface.canvas;
        match src {
            Some((texture, _, _)) => c.op(Op::DrawImage(texture, 0.0, 0.0, cw, ch)),
            None => {
                c.set(Prop::FillStyle, "#000");
                c.op(Op::FillRect(0.0, 0.0, cw, ch));
            }
        }

        // The text: what failed to format fails the frame here, the picture drawn so far kept.
        let line = line?;
        let subtitle = subtitle.expect("formatted when the line was")?;
        // Size is in pixels at 720p, scaled with the texture so it looks the same at any resolution.
        let size = size_control * (ch / 720.0);
        let pad = js_max(12.0, size * 0.6);
        if !line.is_empty() || !subtitle.is_empty() {
            let bold = format!("bold {}px {family}", number_to_string(size));
            let small = format!("{}px {family}", number_to_string(size * 0.5));
            c.op(Op::Save);
            c.set(Prop::Font, bold.clone());
            let w1 = c.measure_text(g, &line);
            c.set(Prop::Font, small.clone());
            let w2 = if subtitle.is_empty() { 0.0 } else { c.measure_text(g, &subtitle) };
            let bw = js_max(w1, w2);
            let bh = size + if subtitle.is_empty() { 0.0 } else { size * 0.65 };
            let align = if pos.ends_with("left") {
                "left"
            } else if pos.ends_with("right") {
                "right"
            } else {
                "center"
            };
            let x = match align {
                "left" => pad,
                "right" => cw - pad,
                _ => cw / 2.0,
            };
            let top = if pos.starts_with("top") {
                pad
            } else if pos.starts_with("bottom") {
                ch - pad - bh
            } else {
                (ch - bh) / 2.0
            };
            if boxed {
                let bx = match align {
                    "left" => x - pad / 2.0,
                    "right" => x - bw - pad / 2.0,
                    _ => x - bw / 2.0 - pad / 2.0,
                };
                c.set(Prop::FillStyle, "rgba(0,0,0,0.55)");
                c.op(Op::FillRect(bx, top - pad / 3.0, bw + pad, bh + pad * 0.66));
            }
            c.set(Prop::TextAlign, align);
            c.set(Prop::TextBaseline, "top");
            if glow > 0.0 {
                c.set(Prop::ShadowColor, glow_color);
                c.set(Prop::ShadowBlur, size * 0.6 * glow);
            }
            c.set(Prop::FillStyle, color);
            c.set(Prop::Font, bold);
            c.op(Op::FillText(line, x, top));
            if !subtitle.is_empty() {
                c.set(Prop::Font, small);
                c.op(Op::FillText(subtitle, x, top + size * 1.1));
            }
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
    fn values_fill_in_as_javascript_replaces() {
        let n = Value::Num;
        assert_eq!(fill_text("SCORE {value}", &n(7.0), &Value::Undefined, 0.0), Ok("SCORE 7".into()));
        assert_eq!(fill_text("{value}/{value2}", &n(2.5), &Value::Null, 0.0), Ok("3/".into()));
        assert_eq!(fill_text("x{value}y", &"$&".into(), &Value::Undefined, 0.0), Ok("x{value}y".into()));
        assert_eq!(
            fill_text("none", &n(1.5), &Value::Undefined, 101.0).map_err(|e| e.0).unwrap_err(),
            "toFixed() digits argument must be between 0 and 100"
        );
    }

    #[test]
    fn a_font_key_object_has_is_its_member() {
        assert_eq!(font_family("serif"), "Georgia, \"Times New Roman\", serif");
        assert_eq!(font_family("comic"), font_family("mono"));
        assert_eq!(font_family("toString"), "function toString() { [native code] }");
        assert_eq!(font_family("__proto__"), "[object Object]");
    }
}
