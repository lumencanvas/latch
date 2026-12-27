//! Screen Capture (`registry/inputs/screen-capture/node.ts`): a shared screen, window or tab as
//! live video ([`Net::display_open`], asked by the Pick screen button), drawn on the node's canvas
//! every frame as a camera is for an effect ([`video_source`]), with its sound, when that's
//! shared, as a node of the graph (`createMediaStreamSource` into a Gain).
//!
//! A share ends with Stop sharing, a newer pick, its own Stop sharing (the browser's bar, which
//! ends its tracks), the transport's Stop, or the node's deletion. Where the app is around the flow
//! (a page), its buttons start and end it, and the node follows ([`Net::display_held`]).

use std::collections::HashMap;

use latch_core::gfx::video_source;
use latch_core::net::{Display, Net};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;

pub const NODES: &[Ported] =
    &[Ported::new::<ScreenCapture>("screen-capture").faked_tests("they mock Tone and the renderer")];

/// A node's share (`ScreenShare`): its stream, and its sound once made (`MediaStreamSource` and
/// the Gain it feeds).
struct Share {
    display: Display,
    /// The app's: its tracks aren't the node's to stop.
    held: bool,
    audio: Option<(String, String)>,
}

impl Share {
    /// `screenShareState`'s dispose: the tracks stopped (nothing to do for tracks that ended by
    /// themselves), then the sound let go of.
    fn dispose(self, net: &mut dyn Net) {
        if !self.held {
            net.display_close(self.display.stream.n);
        }
        if let Some((source, gain)) = self.audio {
            net.audio_disconnect(&source, None);
            net.audio_dispose(&gain);
        }
    }
}

/// The shares, by node.
#[derive(Default)]
pub struct Shares {
    by_node: HashMap<String, Share>,
}

impl Shared for Shares {
    fn dispose_all(&mut self, net: &mut dyn Net) {
        for (_, s) in self.by_node.drain() {
            s.dispose(net);
        }
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let gone: Vec<String> = self.by_node.keys().filter(|id| !valid(id)).cloned().collect();
        for id in gone {
            if let Some(s) = self.by_node.remove(&id) {
                s.dispose(net);
            }
        }
    }
}

#[derive(Default)]
pub struct ScreenCapture;

fn nothing() -> Outputs {
    let mut out = Outputs::new();
    for port in ["texture", "video", "audio"] {
        out.insert(port.into(), Value::Null);
    }
    out.insert("width".into(), Value::Num(0.0));
    out.insert("height".into(), Value::Num(0.0));
    out.insert("sharing".into(), Value::Bool(false));
    out
}

impl Node for ScreenCapture {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let pick = ctx.take_press("pick");
        let stop = ctx.take_press("stop");
        let (shares, net, _) = ctx.shared_net::<Shares>();
        let Some(net) = net else { return Ok(nothing()) };

        let held = net.display_held(&id);
        let followed = held.is_some();
        if let Some(held) = held {
            match (held, shares.by_node.get_mut(&id)) {
                // The same one: as it is now, a window's size changes.
                (Some(display), Some(s)) if s.display.stream.n == display.stream.n => s.display = display,
                (held, _) => {
                    if let Some(old) = shares.by_node.remove(&id) {
                        old.dispose(net);
                    }
                    if let Some(display) = held {
                        shares.by_node.insert(id.clone(), Share { display, held: true, audio: None });
                    }
                }
            }
        }
        // The share's own Stop sharing, which came before the frame.
        if !followed
            && let Some(s) = shares.by_node.get(&id)
            && net.display_ended(s.display.stream.n)
        {
            shares.by_node.remove(&id).expect("there").dispose(net);
        }
        // The buttons, before the frame. A refusal (`NotAllowedError`) shares nothing, as any other
        // failure does (which shows on the button).
        if pick
            && !followed
            && let Ok(display) = net.display_open()
        {
            // `screenShareState.delete(nodeId)` ends the share it replaces.
            if let Some(old) = shares.by_node.remove(&id) {
                old.dispose(net);
            }
            shares.by_node.insert(id.clone(), Share { display, held: false, audio: None });
        }
        if stop && let Some(s) = shares.by_node.remove(&id) {
            s.dispose(net);
        }

        let Some(share) = shares.by_node.get_mut(&id) else { return Ok(nothing()) };
        let stream = share.display.stream;
        let video = stream.video();
        // Through the canvas copy: a video-backed texture samples black in the shader renderer.
        let frame =
            net.gfx().and_then(|g| video_source(g, &id, &video, f64::from(stream.width), f64::from(stream.height)));
        if share.display.audio && share.audio.is_none() {
            let source = net.audio_new("MediaStreamSource", &Value::Str(format!("display#{}", stream.n)));
            // Sound is optional: without an audio graph the video still works.
            if !source.is_empty() {
                let gain = net.audio_new("Gain", &Value::Num(1.0));
                net.audio_connect(&source, &gain, 0, 0);
                share.audio = Some((source, gain));
            }
        }
        let mut out = Outputs::new();
        let (texture, w, h) = frame.unwrap_or((Value::Null, 0.0, 0.0));
        out.insert("texture".into(), texture);
        out.insert("video".into(), video);
        out.insert("audio".into(), audio_value(share.audio.as_ref().map(|(_, g)| g.clone())));
        out.insert("width".into(), Value::Num(w));
        out.insert("height".into(), Value::Num(h));
        out.insert("sharing".into(), Value::Bool(true));
        Ok(out)
    }
}

/// An audio value for graph node `name` (`audio#<name>`), as the audio nodes hand them on.
fn audio_value(name: Option<String>) -> Value {
    name.map_or(Value::Null, |n| Value::Opaque(format!("handle:audio#{n}")))
}
