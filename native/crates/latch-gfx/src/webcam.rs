//! Webcam (`registry/visual/webcam/node.ts`): a camera's frames as a texture. The nodes on one camera
//! share it (`latch_core::devices`).

use latch_core::devices::{DEFAULT_DEVICE, Device, Use, release, use_device};
use latch_core::net::{Camera, CameraAsk, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;

pub const NODES: &[Ported] = &[Ported::new::<Webcam>("webcam")];

/// `services/visual/cameras.ts`'s cameras: 640 × 480, and the device unless it's the default.
struct Webcams;

impl Device for Webcams {
    type Opened = Camera;
    fn ask(net: &mut dyn Net, device: &str) -> Ticket {
        net.camera_open(&CameraAsk {
            width: Value::Num(640.0),
            height: Value::Num(480.0),
            device: if device == DEFAULT_DEVICE { Value::Null } else { device.into() },
            exact: false,
        })
    }
    fn answer(net: &mut dyn Net, ticket: Ticket) -> Option<Result<Camera, ()>> {
        net.camera_opened(ticket).map(|answer| answer.map_err(drop))
    }
    fn close(net: &mut dyn Net, _device: &str, opened: Result<Camera, Ticket>) {
        match opened {
            Ok(camera) => net.camera_close(camera.n),
            Err(ticket) => net.camera_forget(ticket),
        }
    }
}

/// Webcam: its texture of the camera's frames (`nodeTextures`), made at its first upload.
#[derive(Default)]
pub struct Webcam {
    texture: Option<Value>,
}

fn nothing(error: Option<&str>) -> Outputs {
    let mut out = Outputs::new();
    out.insert("texture".into(), Value::Null);
    out.insert("video".into(), Value::Null);
    if let Some(e) = error {
        out.insert("_error".into(), e.into());
    }
    out
}

impl Node for Webcam {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `(enabled as boolean) ?? true`, then `!enabled`: any falsy value switches it off.
        if !ctx.control_or("enabled", Value::Bool(true)).truthy() {
            release::<Webcams>(ctx);
            return Ok(nothing(None));
        }
        let picked = ctx.control("device").clone();
        let camera = match use_device::<Webcams>(ctx, &picked) {
            Use::Open(camera) => camera,
            Use::Asked => return Ok(nothing(None)),
            Use::Refused => return Ok(nothing(Some("Webcam access denied"))),
        };
        let camera = ctx.net().map_or(camera, |n| camera.now(n));

        let id = ctx.node_id.to_owned();
        let texture = match ctx.net().and_then(|n| n.gfx()) {
            Some(g) => g.video_texture(&id, self.texture.as_ref(), &camera),
            None => None,
        };
        if texture.is_some() {
            self.texture.clone_from(&texture);
        }
        let mut out = Outputs::new();
        out.insert("texture".into(), texture.unwrap_or(Value::Null));
        out.insert("video".into(), camera.video());
        out.insert("width".into(), Value::Num(camera.width.into()));
        out.insert("height".into(), Value::Num(camera.height.into()));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if let (Some(t), Some(g)) = (self.texture.take(), net.gfx()) {
            g.video_texture_free(&t);
        }
    }
}
