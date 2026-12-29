//! Snapshot (`snapshotExecutor`, `registry/visual/shared.ts`): a texture's picture held at a
//! trigger's rising edge (or every frame, `continuous`), optionally mirrored, on the node's canvas.
//! The browser reads the texture back into a scratch canvas and draws that; a native canvas draws
//! the texture itself, which is what the recordings log ([`Op::DrawImageAt`]).

use latch_core::canvas::{Canvas2d, ImageData, Op};
use latch_core::gfx::texture_name;
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::to_number;
use latch_value::object;

pub const NODES: &[Ported] = &[Ported::new::<Snapshot>("snapshot")];

/// The held frame (`SnapshotState`): the node's canvas and its texture, the last read of it, its
/// size, and the trigger's last level.
pub struct Snapshot {
    canvas: Option<Canvas2d>,
    texture: Option<Value>,
    image: Option<ImageData>,
    width: Value,
    height: Value,
    prev_trigger: bool,
}

impl Default for Snapshot {
    fn default() -> Self {
        Snapshot {
            canvas: None,
            texture: None,
            image: None,
            width: Value::Num(0.0),
            height: Value::Num(0.0),
            prev_trigger: false,
        }
    }
}

/// What three throws drawing something that isn't a texture.
pub(crate) const NOT_A_TEXTURE: &str = "Cannot read properties of undefined (reading 'elements')";

/// `trigger === true || trigger === 1 || (number && > 0) || (string && length > 0)`.
pub(crate) fn active(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Num(n) => *n > 0.0,
        Value::Str(s) => !s.is_empty(),
        _ => false,
    }
}

/// `a || b`, as JavaScript picks.
pub(crate) fn or(a: Value, b: impl FnOnce() -> Value) -> Value {
    if a.truthy() { a } else { b() }
}

impl Node for Snapshot {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let source = ctx.inputs.get("source").cloned().unwrap_or(Value::Undefined);
        let trigger = ctx.inputs.get("trigger").cloned().unwrap_or(Value::Undefined);
        // `(v as boolean) ?? false`, then as a condition: its truthiness.
        let continuous = ctx.control("continuous").truthy();
        let mirror = ctx.control("mirror").truthy();
        let owner = ctx.node_id.to_owned();

        let on = active(&trigger);
        let rising = on && !self.prev_trigger;
        self.prev_trigger = on;

        let mut captured = false;
        if source.truthy()
            && (continuous || rising)
            && let Some(g) = ctx.net().and_then(|n| n.gfx())
        {
            // `renderToCanvas` gives anything but a texture to three as a material's map, which
            // reads `map.matrix.elements` and throws (measured in Chrome).
            if texture_name(&source).is_none() {
                return Err(NodeError::new(NOT_A_TEXTURE));
            }
            // `source.image`: a texture's size (none known: no image).
            let image = g.texture_size(&source).map(|(w, h)| {
                Value::object(
                    [("width".to_owned(), Value::Num(w)), ("height".to_owned(), Value::Num(h))].into_iter().collect(),
                )
            });
            let side = |key: &str, video: &str| {
                let field = |k: &str| match &image {
                    Some(i @ Value::Object(_)) => object::get(i, k).into_owned(),
                    _ => Value::Undefined,
                };
                or(or(field(key), || field(video)), || Value::Num(512.0))
            };
            let (width, height) = (side("width", "videoWidth"), side("height", "videoHeight"));
            let (w, h) = (to_number(&width), to_number(&height));

            if self.canvas.is_none() {
                self.canvas = Canvas2d::new(g, &owner);
            }
            if let Some(c) = self.canvas.as_mut() {
                c.set_width(w);
                c.set_height(h);
                if mirror {
                    c.op(Op::Save);
                    c.op(Op::Scale(-1.0, 1.0));
                    c.op(Op::DrawImageAt(source.clone(), -w, 0.0));
                    c.op(Op::Restore);
                } else {
                    c.op(Op::DrawImageAt(source.clone(), 0.0, 0.0));
                }
                self.image = Some(c.get_image_data(g, 0.0, 0.0, w, h).map_err(NodeError::new)?);
                self.width = width;
                self.height = height;
                self.texture = c.publish(g);
                captured = true;
            }
        }

        let mut out = Outputs::new();
        out.insert("texture".into(), self.texture.clone().unwrap_or(Value::Null));
        let image = self.image.as_ref().map_or(Value::Null, |d| Value::Opaque(format!("handle:image-data#{}", d.id)));
        out.insert("imageData".into(), image);
        out.insert("width".into(), self.width.clone());
        out.insert("height".into(), self.height.clone());
        out.insert("captured".into(), Value::Bool(captured));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let (Some(c), Some(g)) = (self.canvas.take(), net.gfx()) {
            c.free(g);
        }
    }
}
