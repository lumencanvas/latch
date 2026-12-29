//! `audio-input` (registry/inputs/audio-input/node.ts): one of the host's microphones as an audio
//! source, with its level and the beats of its bass.

use super::analyzer::{Beat, BeatSettings, FFT_SIZE};
use super::{Audio, audio_value, feed};
use latch_core::devices::{Device, Use, release, use_device};
use latch_core::net::{Net, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;

/// Microphones, each a node of the audio graph while it's open.
struct Microphone;

impl Device for Microphone {
    type Opened = String;
    fn ask(net: &mut dyn Net, device: &str) -> Ticket {
        net.mic_open(device)
    }
    fn answer(net: &mut dyn Net, ticket: Ticket) -> Option<Result<String, ()>> {
        net.mic_opened(ticket).map(|answer| answer.map_err(drop))
    }
    fn close(net: &mut dyn Net, device: &str, _opened: Result<String, Ticket>) {
        net.mic_close(device);
    }
}

fn silence(error: bool) -> Outputs {
    let mut out =
        outputs([("audio", Value::Null), ("level", Value::Num(f64::NEG_INFINITY)), ("beat", Value::Bool(false))]);
    if error {
        out.insert("_error".into(), Value::from("Microphone access denied"));
    }
    out
}

/// `audio-input`.
#[derive(Default)]
pub struct AudioInput {
    beat: Beat,
}

impl Node for AudioInput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        // Made before the microphones, which so close after the graph's nodes at Stop, as in the app.
        ctx.shared::<Audio>();
        // Read though no control declares it (`?? true`).
        if !ctx.control_or("enabled", Value::Bool(true)).truthy() {
            release::<Microphone>(ctx);
            return Ok(silence(false));
        }
        let source = ctx.control("source").clone();
        let mic = match use_device::<Microphone>(ctx, &source) {
            Use::Open(mic) => mic,
            Use::Asked => return Ok(silence(false)),
            Use::Refused => return Ok(silence(true)),
        };

        let (state, Some(net), _) = ctx.shared_net::<Audio>() else { return Ok(silence(true)) };
        let meter = state.node_or(net, format!("{id}_meter"), |net| net.audio_new("Meter", &Value::Null));
        let fft = state.node_or(net, format!("{id}_fft"), |net| net.audio_new("FFT", &Value::Num(FFT_SIZE as f64)));
        feed(state, net, &id, Some(&mic), &[&meter, &fft])?;
        let level = net.audio_read(&meter, 1).first().copied().unwrap_or(f64::NAN);
        let bins = net.audio_read(&fft, FFT_SIZE);
        let (beat, _) = self.beat.find(&bins, ctx.performance_now(), &BeatSettings::default());
        Ok(outputs([("audio", audio_value(Some(mic))), ("level", Value::Num(level)), ("beat", Value::Bool(beat))]))
    }

    fn dispose(&mut self, _net: &mut dyn Net) {
        self.beat = Beat::default();
    }
}

pub const NODES: &[Ported] = &[Ported::new::<AudioInput>("audio-input").parity(Parity::Exact)];
