//! What the overlay nodes share (`registry/visual/overlayCanvas.ts`): a 2D canvas per node, sized to
//! its source, the source drawn in, uploaded as the node's texture
//! (docs/agents/plans/CANVAS2D_2026-12-16.md). The browser reads a texture source back into a
//! canvas before drawing it (`drawableOf`); a native canvas draws the texture itself
//! ([`Op::DrawImage`]), which is what the recordings log.

use latch_core::NodeError;
use latch_core::canvas::{Canvas2d, Op, Prop, reflect_size};
use latch_core::gfx::{Gfx, texture_name};
use latch_value::Value;
use latch_value::number::{js_max, js_round, number_to_string};
use latch_value::object;

/// `OverlaySurface`: the node's canvas. (The browser's scratch canvas, for reading a texture back,
/// has no native counterpart: the canvas draws the texture.)
pub(crate) struct Surface {
    pub canvas: Canvas2d,
}

/// The widest a surface gets (`fitSurface`'s `maxW`).
const MAX_W: f64 = 1280.0;

impl Surface {
    /// `createSurface(owner)`: a 640 × 480 canvas; `None` from a renderer without a 2D canvas.
    pub fn new(g: &mut dyn Gfx, owner: &str) -> Option<Surface> {
        let mut canvas = Canvas2d::new(g, owner)?;
        canvas.set_width(640.0);
        canvas.set_height(480.0);
        Some(Surface { canvas })
    }

    /// `fitSurface(surface, w, h)`: the source's size, scaled down to 1280 wide; both sides set
    /// when either differs (each set clears the canvas).
    pub fn fit(&mut self, w: f64, h: f64) {
        let scale = if w > MAX_W { MAX_W / w } else { 1.0 };
        let cw = js_max(1.0, js_round(w * scale));
        let ch = js_max(1.0, js_round(h * scale));
        if f64::from(self.canvas.width()) != cw || f64::from(self.canvas.height()) != ch {
            self.canvas.set_width(cw);
            self.canvas.set_height(ch);
        }
    }

    /// The canvas's size, as the node reads it (`canvas.width`, `canvas.height`).
    pub fn size(&self) -> (f64, f64) {
        (f64::from(self.canvas.width()), f64::from(self.canvas.height()))
    }

    /// `publish(surface)`: the canvas uploaded as the node's texture.
    pub fn publish(&mut self, g: &mut dyn Gfx) -> Option<Value> {
        self.canvas.publish(g)
    }

    /// `disposeSurface(surface)`.
    pub fn free(self, g: &mut dyn Gfx) {
        self.canvas.free(g);
    }
}

/// `drawableOf(input)` with `sizeOf`, for what reaches a native node: a texture, at the size a
/// readback reads it (`threeTextureToImageData`: `image.width || image.videoWidth || 512` a side,
/// then as a canvas holds a size); anything else isn't drawable, and draws black.
///
/// A canvas-backed texture (one overlay into another) is drawn straight from its canvas in the
/// browser, at the canvas's size; that's the same size here while its node runs (a canvas is never
/// sized below 1 × 1 by `fitSurface`).
pub(crate) fn drawable(g: &dyn Gfx, input: &Value) -> Option<(Value, f64, f64)> {
    texture_name(input)?;
    let (w, h) = g.texture_size(input).unwrap_or((0.0, 0.0));
    // `x || 512`, then set as a canvas's side (the scratch canvas the pixels go through).
    let side = |s: f64, default: u32| f64::from(reflect_size(if s == 0.0 || s.is_nan() { 512.0 } else { s }, default));
    Some((input.clone(), side(w, 300), side(h, 150)))
}

/// `techLabel(ctx, text, x, y, color, size)`: a small monospace label on a dark backing.
pub(crate) fn tech_label(c: &mut Canvas2d, g: &mut dyn Gfx, text: &str, x: f64, y: f64, color: &str, size: f64) {
    c.set(Prop::Font, format!("{}px ui-monospace, SFMono-Regular, Menlo, monospace", number_to_string(size)));
    let w = c.measure_text(g, text);
    c.set(Prop::FillStyle, "rgba(0,0,0,0.55)");
    c.op(Op::FillRect(x - 2.0, y - size, w + 4.0, size + 4.0));
    c.set(Prop::FillStyle, color);
    c.op(Op::FillText(text.to_owned(), x, y));
}

/// `v[key]` as JavaScript reads it: `null` and `undefined` throw V8's `TypeError`.
pub(crate) fn field(v: &Value, key: &str) -> Result<Value, NodeError> {
    match v {
        Value::Null | Value::Undefined => {
            let what = if matches!(v, Value::Null) { "null" } else { "undefined" };
            Err(NodeError::new(format!("Cannot read properties of {what} (reading '{key}')")))
        }
        _ => Ok(object::get(v, key).into_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reading_a_field_of_nothing_throws_as_v8_does() {
        assert_eq!(field(&Value::Null, "x"), Err(NodeError::new("Cannot read properties of null (reading 'x')")));
        assert_eq!(
            field(&Value::Undefined, "y"),
            Err(NodeError::new("Cannot read properties of undefined (reading 'y')"))
        );
        assert_eq!(field(&Value::Num(3.0), "x"), Ok(Value::Undefined));
    }
}
