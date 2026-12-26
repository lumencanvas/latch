//! `mediapipe-segmentation` (registry/ai/mediapipe-segmentation/node.ts): Segmentation
//! (MediaPipe). The host's MediaPipe selfie segmenter looks at the `<video>` on its input
//! ([`Net::mp_segment`], which loads the model in the frame that first looks), and the node hands
//! on its category mask (a picture the host holds), the last one held while it's off. What it last
//! made is the AI module's (`nodeCache`).
//!
//! [`Net::mp_segment`]: latch_core::net::Net::mp_segment

use super::mediapipe::look;
use super::mediapipe_audio::AiModule;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;

fn outputs(mask: Value, detected: bool, loading: bool) -> Outputs {
    let mut out = Outputs::new();
    out.insert("mask".into(), mask);
    out.insert("detected".into(), Value::Bool(detected));
    out.insert("loading".into(), Value::Bool(loading));
    out
}

#[derive(Default)]
pub struct MediapipeSegmentation;

impl Node for MediapipeSegmentation {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let video = ctx.input("video").clone();
        let enabled = ctx.control_or("enabled", Value::Bool(true));
        let id = ctx.node_id.to_owned();
        let total = ctx.total_time;
        let key = format!("{id}:mask");
        let held = |ai: &AiModule| ai.cached(&key).cloned().unwrap_or(Value::Null);

        if !enabled.truthy() || !video.truthy() {
            let loading = ctx.net().is_some_and(|n| n.mp_loading("segmentation"));
            return Ok(outputs(held(ctx.shared::<AiModule>()), false, loading));
        }
        let looked = match ctx.net() {
            None => Some(Err("MediaPipe isn't in this build".into())),
            Some(net) => look(net, "segmentation", total * 1000.0, |n, t| n.mp_segment(&video, t)),
        };
        let ai = ctx.shared::<AiModule>();
        let Some(looked) = looked else {
            return Ok(outputs(held(ai), false, true));
        };
        match looked {
            Ok(Some(mask)) if !mask.is_nullish() => {
                ai.set_cached(key.clone(), mask.clone());
                ai.set_cached(format!("{id}:detected"), Value::Bool(true));
                Ok(outputs(mask, true, false))
            }
            Ok(_) => {
                ai.set_cached(format!("{id}:detected"), Value::Bool(false));
                ai.clear_cached(&id, &["mask"]);
                Ok(outputs(Value::Null, false, false))
            }
            Err(message) => {
                let mut out = outputs(held(ai), false, false);
                out.insert("_error".into(), Value::from(message));
                Ok(out)
            }
        }
    }
}

pub const NODES: &[Ported] =
    &[Ported::new::<MediapipeSegmentation>("mediapipe-segmentation").faked_tests("they mock the MediaPipe service")];
