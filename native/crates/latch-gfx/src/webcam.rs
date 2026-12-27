//! Webcam (`registry/visual/webcam/node.ts`): the camera's frames as a texture. Every Webcam node
//! of a flow shares one camera (`services/visual/WebcamCapture.ts`, a module singleton): the first
//! asks for it, the last to stop, be deleted or be switched off lets it go. A failed ask isn't
//! retried for three seconds unless the device asked for changes.

use latch_core::net::{Camera, CameraAsk, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::{Value, strict_eq};
use std::collections::BTreeSet;

pub const NODES: &[Ported] = &[Ported::new::<Webcam>("webcam")];

/// How long a failed ask holds off the next for the same device (`START_RETRY_MS`).
const START_RETRY_MS: f64 = 3000.0;

/// The flow's camera (`webcamCapture`), the Webcam nodes using it (`camerasInUse`), and the last
/// failed ask (`startFailure`: the device, as `deviceId ?? ''`, and when).
#[derive(Default)]
pub struct Cameras {
    capture: Option<Camera>,
    /// The ask still out (the browser's prompt is up), and the device it was for.
    asking: Option<(Ticket, Value)>,
    in_use: BTreeSet<String>,
    failure: Option<(Value, f64)>,
}

impl Cameras {
    /// `webcamCapture.stop()`: the stream's track stopped, or the ask for one let go.
    fn stop(&mut self, net: &mut dyn Net) {
        if let Some((ticket, _)) = self.asking.take() {
            net.camera_forget(ticket);
        }
        if let Some(c) = self.capture.take() {
            net.camera_close(c.n);
        }
    }

    /// The last node let go: the camera stops, and the back-off with it.
    fn let_go(&mut self, net: &mut dyn Net) {
        self.stop(net);
        self.failure = None;
    }

    /// `webcamUseState.delete(id)`: the node's use ended, the camera stopped if it was the last.
    fn release(&mut self, id: &str, net: &mut dyn Net) {
        if self.in_use.remove(id) && self.in_use.is_empty() {
            self.let_go(net);
        }
    }
}

impl Shared for Cameras {
    fn dispose_all(&mut self, net: &mut dyn Net) {
        if !self.in_use.is_empty() {
            self.in_use.clear();
            self.let_go(net);
        }
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let before = self.in_use.len();
        self.in_use.retain(|id| valid(id));
        if before > 0 && self.in_use.is_empty() {
            self.let_go(net);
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
        let enabled = match ctx.control("enabled") {
            Value::Undefined | Value::Null => true,
            v => v.truthy(),
        };
        let device = ctx.control("device").clone();
        let id = ctx.node_id.to_owned();

        if !enabled {
            let (cams, net, _) = ctx.shared_net::<Cameras>();
            if let Some(net) = net {
                cams.release(&id, net);
            } else {
                cams.in_use.remove(&id);
            }
            return Ok(nothing(None));
        }
        ctx.shared::<Cameras>().in_use.insert(id.clone());

        if ctx.shared::<Cameras>().capture.is_none() {
            if ctx.shared::<Cameras>().asking.is_none() {
                let asked = match &device {
                    Value::Undefined | Value::Null => Value::from(""),
                    d => d.clone(),
                };
                let now = ctx.date_now();
                if let Some((d, at)) = &ctx.shared::<Cameras>().failure
                    && strict_eq(d, &asked)
                    && now - at < START_RETRY_MS
                {
                    return Ok(nothing(Some("Webcam access denied")));
                }
                // `start(deviceId)`: 640 × 480 asked for, and the device unless it's the default.
                let chosen = device.truthy() && !strict_eq(&device, &Value::from("default"));
                let ask = CameraAsk {
                    width: Value::Num(640.0),
                    height: Value::Num(480.0),
                    device: if chosen { device.clone() } else { Value::Null },
                    exact: false,
                };
                let (cams, net, _) = ctx.shared_net::<Cameras>();
                cams.asking = net.map(|n| (n.camera_open(&ask), asked));
            }
            let (cams, net, _) = ctx.shared_net::<Cameras>();
            let (Some(net), Some((ticket, asked))) = (net, cams.asking.clone()) else {
                return Ok(nothing(Some("Webcam access denied")));
            };
            // Nothing to show while the person is asked.
            let Some(opened) = net.camera_opened(ticket) else { return Ok(nothing(None)) };
            cams.asking = None;
            match opened {
                // (`startFailure = null` here too in TypeScript, but nothing can be held off while
                // the camera runs, and letting it go clears the back-off anyway.)
                Ok(c) => cams.capture = Some(c),
                Err(_) => {
                    let at = ctx.date_now();
                    ctx.shared::<Cameras>().failure = Some((asked, at));
                    return Ok(nothing(Some("Webcam access denied")));
                }
            }
        }
        let camera = ctx.shared::<Cameras>().capture.expect("opened above");
        let camera = ctx.net().map_or(camera, |n| camera.now(n));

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
