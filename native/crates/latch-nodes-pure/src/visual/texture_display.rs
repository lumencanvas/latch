//! registry/visual/texture-display (Texture Display): the in-node preview of a texture, and no
//! outputs but that preview (`_display`). The page draws the texture into the node's own canvas at
//! most 30 times a second (`performance.now()`), so between refreshes the preview holds the texture
//! last drawn; natively the preview is that texture.

use latch_core::gfx::texture_name;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;

pub const NODES: &[Ported] = &[Ported::new::<TextureDisplay>("texture-display")
    .faked_tests("they mock the renderer that draws the preview")
    .no_outputs("it shows the texture in the node")];

/// `displayState`: when it last drew, and what (its canvas holds it). Made fresh after Stop.
pub struct TextureDisplay {
    at: f64,
    shown: Value,
}

impl Default for TextureDisplay {
    fn default() -> Self {
        TextureDisplay { at: f64::NEG_INFINITY, shown: Value::Null }
    }
}

impl Node for TextureDisplay {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let texture = ctx.input("texture").clone();
        let mut out = Outputs::new();
        // Nothing, or something that isn't a texture: no preview.
        if texture_name(&texture).is_none() {
            out.insert("_display".into(), Value::Null);
            return Ok(out);
        }
        let now = ctx.performance_now();
        if now - self.at >= 1000.0 / 30.0 {
            self.at = now;
            self.shown = texture;
        }
        out.insert("_display".into(), self.shown.clone());
        Ok(out)
    }
}
