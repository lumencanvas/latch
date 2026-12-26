//! Texture to Data (`textureToDataExecutor`, `registry/visual/shared.ts`): a texture read back at a
//! trigger's rising edge (or every frame, `continuous`), as `ImageData` or a PNG's data URL
//! (`base64`, and `blob`, which is a data URL too).
//!
//! The browser reads the texture into one canvas the module shares (`renderToCanvas`, which scales
//! it to the canvas), then copies its pixels out. Natively the `ImageData` is a handle naming its
//! texture and which of the module canvas's captures it is (`image-data-<k>-of#texture#<name>`,
//! counted across the module's nodes until Stop, as the recordings tag a texture read back), so
//! nothing is read for it, and each capture is a new value, as each of Chrome's `ImageData`s is.
//! A data URL is a read of the texture drawn over a canvas of the node's own. The two canvases
//! differ only in what a recording logs when two Texture to Data nodes run: the module's canvas
//! logs every node's sizes since its last read with the next read.

use crate::snapshot::{NOT_A_TEXTURE, active, or};
use latch_core::canvas::{Canvas2d, Op, read_rect};
use latch_core::gfx::texture_name;
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::to_number;
use latch_value::{Value, object, strict_eq};

pub const NODES: &[Ported] = &[Ported::new::<TextureToData>("texture-to-data")];

/// The last capture (`textureDataCache`'s entry) and the trigger's level, which is remembered
/// only once there has been a capture.
struct Capture {
    data: Value,
    width: Value,
    height: Value,
    prev_trigger: bool,
}

/// How many `ImageData`s the module's canvas has given (each capture takes one, whatever the
/// format), counted from 1 again after Stop, which drops that canvas.
#[derive(Default)]
pub struct Captures(u64);

impl Shared for Captures {
    fn dispose_all(&mut self, _net: &mut dyn Net) {
        self.0 = 0;
    }
}

#[derive(Default)]
pub struct TextureToData {
    canvas: Option<Canvas2d>,
    capture: Option<Capture>,
}

fn outputs(data: Value, width: Value, height: Value) -> Outputs {
    let mut out = Outputs::new();
    out.insert("data".into(), data);
    out.insert("width".into(), width);
    out.insert("height".into(), height);
    out
}

impl Node for TextureToData {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let texture = ctx.inputs.get("texture").cloned().unwrap_or(Value::Undefined);
        let trigger = ctx.inputs.get("trigger").cloned().unwrap_or(Value::Undefined);
        // `(v as string) ?? 'imageData'`, compared with `===`.
        let image_data = match ctx.control("format") {
            Value::Undefined | Value::Null => true,
            f => strict_eq(f, &Value::from("imageData")),
        };
        let continuous = ctx.control("continuous").truthy();
        let owner = ctx.node_id.to_owned();

        if !texture.truthy() {
            return Ok(outputs(Value::Null, Value::Num(0.0), Value::Num(0.0)));
        }

        let on = active(&trigger);
        let prev = self.capture.as_ref().is_some_and(|c| c.prev_trigger);
        if let Some(c) = self.capture.as_mut() {
            c.prev_trigger = on;
        }
        let g = match ctx.net().and_then(|n| n.gfx()) {
            Some(g) if continuous || (on && !prev) => g,
            _ => {
                return Ok(match &self.capture {
                    Some(c) => outputs(c.data.clone(), c.width.clone(), c.height.clone()),
                    None => outputs(Value::Null, Value::Num(0.0), Value::Num(0.0)),
                });
            }
        };

        // `texture.image`: a texture's size; anything else's own `image`, if it has one.
        let image = match g.texture_size(&texture) {
            Some((w, h)) => Value::object(
                [("width".to_owned(), Value::Num(w)), ("height".to_owned(), Value::Num(h))].into_iter().collect(),
            ),
            None if matches!(texture, Value::Object(_)) => object::get(&texture, "image").into_owned(),
            None => Value::Undefined,
        };
        // `image?.width || image?.videoWidth || 512`.
        let side = |key: &str, video: &str| {
            let field = |k: &str| match &image {
                i @ Value::Object(_) => object::get(i, k).into_owned(),
                _ => Value::Undefined,
            };
            or(or(field(key), || field(video)), || Value::Num(512.0))
        };
        let (width, height) = (side("width", "videoWidth"), side("height", "videoHeight"));

        if self.canvas.is_none() {
            self.canvas = Canvas2d::new(g, &owner);
        }
        let Some(canvas) = self.canvas.as_mut() else {
            return Ok(outputs(Value::Null, Value::Num(0.0), Value::Num(0.0)));
        };
        canvas.set_width(to_number(&width));
        canvas.set_height(to_number(&height));
        // Handed over now: a node capturing every frame would otherwise pile its sizes up.
        canvas.flush(g);
        // `renderToCanvas` gives anything but a texture to three as a material's map, which throws.
        let Some(name) = texture_name(&texture) else {
            return Err(NodeError::new(NOT_A_TEXTURE));
        };
        // `getImageData(0, 0, width, height)`: refused as Chrome refuses, else the texture's pixels.
        read_rect(0.0, 0.0, to_number(&width), to_number(&height)).map_err(NodeError::new)?;
        let k = {
            let captures = ctx.shared::<Captures>();
            captures.0 += 1;
            captures.0
        };
        let data = if image_data {
            let (w, h) = (to_number(&width), to_number(&height));
            ctx.net()
                .and_then(|n| n.gfx())
                .and_then(|g| g.texture_data(&texture, w, h))
                .unwrap_or_else(|| Value::Opaque(format!("handle:image-data-{k}-of#texture#{name}")))
        } else {
            // `toDataURL`: the texture drawn over the canvas, as `renderToCanvas` scales it.
            let (cw, ch) = (f64::from(canvas.width()), f64::from(canvas.height()));
            canvas.op(Op::DrawImage(texture.clone(), 0.0, 0.0, cw, ch));
            match ctx.net().and_then(|n| n.gfx()) {
                Some(g) => Value::from(canvas.to_data_url(g)),
                None => Value::from("data:,"),
            }
        };
        self.capture =
            Some(Capture { data: data.clone(), width: width.clone(), height: height.clone(), prev_trigger: on });
        Ok(outputs(data, width, height))
    }

    /// Stop: the captures forgotten and the canvas let go (`disposeAll`).
    fn dispose(&mut self, net: &mut dyn Net) {
        self.capture = None;
        if let (Some(c), Some(g)) = (self.canvas.take(), net.gfx()) {
            c.free(g);
        }
    }
}
