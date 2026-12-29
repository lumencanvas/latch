//! Syphon / Spout Out and In (`registry/outputs/syphon-spout-out`, `registry/inputs/syphon-spout-in`):
//! a texture shared with the other programs on this computer, and one of theirs
//! ([`Net::share_picture`], [`Net::shared_picture`]). Both let go on Stop.

use latch_core::gfx::texture_name;
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_trim, to_js_string};

pub const NODES: &[Ported] = &[Ported::new::<Out>("syphon-spout-out"), Ported::new::<In>("syphon-spout-in")];

/// `String(value ?? '').trim()`.
fn text(v: &Value) -> String {
    match v {
        Value::Undefined | Value::Null => String::new(),
        v => js_trim(&to_js_string(v)).to_owned(),
    }
}

#[derive(Default)]
pub struct Out {
    /// The node's id while it shares.
    on: Option<String>,
}

impl Node for Out {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut out = Outputs::new();
        out.insert("sharing".into(), Value::Bool(false));
        if !ctx.control_or("enabled", Value::Bool(true)).truthy() {
            if let Some(net) = ctx.net() {
                self.dispose(net);
            }
            return Ok(out);
        }
        let name = match text(ctx.control("name")) {
            n if n.is_empty() => "LATCH".to_owned(),
            n => n,
        };
        let flip = ctx.control("flip").truthy();
        let input = ctx.input("texture").clone();
        let texture = texture_name(&input).is_some().then_some(input);
        let id = ctx.node_id.to_owned();
        self.on = Some(id.clone());
        match ctx.net().map(|n| n.share_picture(&id, Some((&name, flip)), texture.as_ref())) {
            Some(Ok(())) => {
                out.insert("sharing".into(), Value::Bool(true));
            }
            Some(Err(e)) => {
                out.insert("_error".into(), e.into());
            }
            None => {}
        }
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(id) = self.on.take() {
            let _ = net.share_picture(&id, None, None);
        }
    }
}

#[derive(Default)]
pub struct In {
    /// The node's id while it receives.
    on: Option<String>,
    texture: Option<Value>,
}

fn nothing(error: Option<String>) -> Outputs {
    let mut out = Outputs::new();
    out.insert("texture".into(), Value::Null);
    out.insert("width".into(), Value::Num(0.0));
    out.insert("height".into(), Value::Num(0.0));
    out.insert("connected".into(), Value::Bool(false));
    if let Some(e) = error {
        out.insert("_error".into(), e.into());
    }
    out
}

impl Node for In {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if !ctx.control_or("enabled", Value::Bool(true)).truthy() {
            if let Some(net) = ctx.net() {
                self.dispose(net);
            }
            return Ok(nothing(None));
        }
        let source = text(ctx.control("source"));
        let flip = ctx.control("flip").truthy();
        let id = ctx.node_id.to_owned();
        self.on = Some(id.clone());
        let Some(net) = ctx.net() else { return Ok(nothing(None)) };
        let picture = match net.shared_picture(&id, Some((&source, flip))) {
            Ok(Some(picture)) => picture,
            Ok(None) => return Ok(nothing(None)),
            Err(e) => return Ok(nothing(Some(e))),
        };
        let texture = net.gfx().and_then(|g| g.video_texture(&id, self.texture.as_ref(), &picture));
        if texture.is_some() {
            self.texture.clone_from(&texture);
        }
        let mut out = Outputs::new();
        out.insert("texture".into(), texture.unwrap_or(Value::Null));
        out.insert("width".into(), Value::Num(picture.width.into()));
        out.insert("height".into(), Value::Num(picture.height.into()));
        out.insert("connected".into(), Value::Bool(true));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(id) = self.on.take() {
            let _ = net.shared_picture(&id, None);
        }
        if let (Some(t), Some(g)) = (self.texture.take(), net.gfx()) {
            g.video_texture_free(&t);
        }
    }
}
