//! `audio-input` (registry/inputs/audio-input/node.ts): the host's microphone as an audio source,
//! with its level from a meter on it.

use super::{Audio, audio_value};
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

/// How long after a refused request the node waits before asking again (`MIC_RETRY_MS`), so a
/// denied permission isn't asked every frame.
const MIC_RETRY_MS: f64 = 3000.0;

/// Audio and Level with nothing to hear.
fn silent(error: bool) -> Outputs {
    let mut out = outputs([("audio", Value::Null), ("level", Value::Num(f64::NEG_INFINITY))]);
    if error {
        out.insert("_error".into(), Value::from("Microphone access denied"));
    }
    out
}

/// `audio-input`.
#[derive(Default)]
pub struct AudioInput;

impl Node for AudioInput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // Read though no control declares it (`?? true`).
        if !ctx.control_or("enabled", Value::Bool(true)).truthy() {
            return Ok(silent(false));
        }
        let id = ctx.node_id.to_owned();
        let live = ctx.shared_net::<Audio>().1.is_some_and(|net| net.mic_live());
        if !live {
            // `micFailedAt`, the page's: a request refused within the last 3 s isn't made again.
            let failed_at = ctx.shared::<Audio>().mic_failed_at;
            let throttled = ctx.shared::<Audio>().mic_asked.is_none() && ctx.date_now() - failed_at < MIC_RETRY_MS;
            let mut granted = false;
            if !throttled && let (state, Some(net), _) = ctx.shared_net::<Audio>() {
                let ticket = *state.mic_asked.get_or_insert_with(|| net.mic_request());
                // The person is still being asked.
                let Some(answer) = net.mic_opened(ticket) else { return Ok(silent(false)) };
                state.mic_asked = None;
                granted = answer.is_ok();
            }
            if !granted {
                let live = ctx.shared_net::<Audio>().1.is_some_and(|net| net.mic_live());
                if !live && ctx.date_now() - failed_at >= MIC_RETRY_MS {
                    let now = ctx.date_now();
                    ctx.shared::<Audio>().mic_failed_at = now;
                }
                return Ok(silent(true));
            }
        }
        let (state, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Ok(silent(false)) };
        let Some(mic) = net.mic_source() else { return Ok(silent(false)) };
        let meter = state.node_or(net, format!("{id}_meter"), |net| {
            let m = net.audio_new("Meter", &Value::Null);
            net.audio_connect(&mic, &m, 0, 0);
            m
        });
        let level = net.audio_read(&meter, 1).first().copied().unwrap_or(f64::NAN);
        Ok(outputs([("audio", audio_value(Some(mic))), ("level", Value::Num(level))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<AudioInput>("audio-input").parity(Parity::Exact)];
