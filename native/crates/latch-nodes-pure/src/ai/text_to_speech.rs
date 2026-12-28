//! `text-to-speech` (registry/ai/text-to-speech/node.ts): speaks text with the system voice, or
//! with Kokoro once agreed to. The voice is the host's ([`Net::speech_speak`]); a host with none
//! says so, as a browser without `speechSynthesis` does (the recorder has none). Kokoro is the
//! host's too ([`Net::kokoro`]), once it was agreed to.

use latch_core::net::{KokoroAsk, Net, SpeechEvent, SpeechOptions};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_trim, to_js_string, to_number};
use latch_value::{Value, jsstr};

/// A system voice that reports no word boundaries (Chrome's network voices) is estimated: about
/// this many characters a second at rate 1, once nothing has come for `BOUNDARY_GRACE_MS`.
const CHARS_PER_SECOND: f64 = 14.0;
const BOUNDARY_GRACE_MS: f64 = 700.0;

/// `hasTriggerValue`: anything but undefined, null, false, 0 and ''.
fn has_trigger_value(v: &Value) -> bool {
    !matches!(v, Value::Undefined | Value::Null | Value::Bool(false))
        && !matches!(v, Value::Num(n) if *n == 0.0)
        && !matches!(v, Value::Str(s) if s.is_empty())
}

/// `TTSState`.
#[derive(Default)]
pub struct TextToSpeech {
    last_text: String,
    last_trigger_high: bool,
    last_stop_high: bool,
    speaking: bool,
    /// The utterance whose events count: one cut off ends late, after the next has begun.
    utterance: Option<u64>,
    spoken: f64,
    spoken_text: String,
    boundaries: bool,
    started_at: Option<f64>,
    /// This node's id while it has a Kokoro voice.
    on_kokoro: Option<String>,
}

impl TextToSpeech {
    /// The current utterance's events, as its callbacks would have run since the last frame.
    fn events(&mut self, mut poll: impl FnMut(u64) -> Vec<SpeechEvent>) {
        let Some(id) = self.utterance else { return };
        for e in poll(id) {
            if self.utterance != Some(id) {
                break;
            }
            match e {
                SpeechEvent::Start(at) => self.started_at = Some(at),
                SpeechEvent::Boundary(i) => {
                    self.boundaries = true;
                    self.spoken = self.spoken.max(i as f64);
                }
                SpeechEvent::End => {
                    self.speaking = false;
                    self.spoken = jsstr::len(&self.spoken_text) as f64;
                }
                SpeechEvent::Error => self.speaking = false,
            }
        }
    }
}

impl Node for TextToSpeech {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let mut out = Outputs::new();
        out.insert("level".into(), Value::Num(0.0));
        out.insert("status".into(), Value::from(""));
        out.insert("spoken".into(), Value::Num(0.0));
        if let Some(net) = ctx.net() {
            self.events(|id| net.speech_events(id));
        }
        let text = match ctx.input("text") {
            v if !v.is_nullish() => to_js_string(v),
            _ => match ctx.control("text") {
                v if !v.is_nullish() => to_js_string(v),
                _ => String::new(),
            },
        };
        let auto_speak = ctx.control_or("autoSpeak", Value::Bool(false)).truthy();
        let rate = ctx.control_or("rate", Value::Num(1.0));
        let pitch = ctx.control_or("pitch", Value::Num(1.0));
        let volume = ctx.control_or("volume", Value::Num(1.0));
        let voice = ctx.control_or("voice", Value::from(""));
        let kokoro = matches!(ctx.control("engine"), Value::Str(e) if e == "kokoro");
        // Speak on a rising-edge trigger, or (when Auto Speak) whenever text changes. The press
        // is taken only when there's no edge (`||`).
        let trigger_high = has_trigger_value(ctx.input("trigger"));
        let rising = (trigger_high && !self.last_trigger_high) || ctx.take_press("trigger");
        self.last_trigger_high = trigger_high;
        let should_speak = !js_trim(&text).is_empty() && (rising || (auto_speak && text != self.last_text));
        // Stop (a barge-in): silence the voice now. Auto Speak doesn't start the same text again.
        let stop_high = has_trigger_value(ctx.input("stop"));
        let stopped = (stop_high && !self.last_stop_high) || ctx.take_press("stop");
        self.last_stop_high = stop_high;
        self.last_text.clone_from(&text);

        if kokoro {
            if self.speaking {
                if let Some(net) = ctx.net() {
                    net.speech_cancel(); // switched from the system voice mid-sentence
                }
                self.speaking = false;
            }
            if !ctx.net().is_some_and(|n| n.kokoro_agreed()) {
                out.insert("speaking".into(), Value::Bool(false));
                out.insert("status".into(), Value::from("Kokoro is opt in: press Allow Kokoro… to read what it loads"));
                out.insert("_error".into(), Value::from("Kokoro needs your OK first: press Allow Kokoro… on the node"));
                return Ok(out);
            }
            let voice = ctx.control("kokoroVoice");
            let voice = if voice.truthy() { to_js_string(voice) } else { "af_heart".to_owned() };
            let id = ctx.node_id.to_owned();
            let ask = KokoroAsk {
                voice: &voice,
                rate: to_number(&rate),
                volume: to_number(&volume),
                stop: stopped,
                say: (should_speak && !stopped).then_some(text.as_str()),
            };
            let Some(now) = ctx.net().and_then(|n| n.kokoro(&id, &ask)) else {
                out.insert("speaking".into(), Value::Bool(false));
                out.insert("_error".into(), Value::from("Kokoro has nothing to play through here"));
                return Ok(out);
            };
            self.on_kokoro = Some(id);
            out.insert("speaking".into(), Value::Bool(now.speaking));
            out.insert("level".into(), Value::Num(now.level));
            out.insert("status".into(), Value::Str(now.status));
            out.insert("spoken".into(), Value::Num(now.spoken));
            out.insert("_error".into(), now.error.map_or(Value::Null, Value::Str));
            return Ok(out);
        }

        if let Some(id) = self.on_kokoro.take()
            && let Some(net) = ctx.net()
        {
            net.kokoro_drop(&id);
        }
        let supported = ctx.net().is_some_and(|n| n.speech_supported());
        let Some(net) = ctx.net().filter(|_| supported) else {
            out.insert("speaking".into(), Value::Bool(false));
            out.insert("_error".into(), Value::from("Text-to-speech is not supported in this browser."));
            return Ok(out);
        };
        if stopped && self.speaking {
            self.utterance = None; // its late end event is not the end of the text: Spoken stays
            net.speech_cancel();
            self.speaking = false;
        }
        if should_speak && !stopped {
            self.utterance = None; // the one being cut off: its events no longer count
            net.speech_cancel(); // interrupt any in-progress utterance first
            let opts = SpeechOptions {
                rate: to_number(&rate),
                pitch: to_number(&pitch),
                volume: to_number(&volume),
                voice: to_js_string(&voice),
            };
            let id = net.speech_speak(&text, &opts);
            self.spoken = 0.0;
            self.spoken_text.clone_from(&text);
            self.boundaries = false;
            self.started_at = None;
            if let Some(id) = id {
                self.speaking = true;
                self.utterance = Some(id);
            }
        }
        // No word boundaries from this voice: estimate from the time since it began.
        if self.speaking
            && !self.boundaries
            && let Some(started) = self.started_at
        {
            let elapsed = ctx.performance_now() - started;
            if elapsed > BOUNDARY_GRACE_MS {
                let estimate = (elapsed / 1000.0 * CHARS_PER_SECOND * to_number(&rate)).floor();
                let last = jsstr::len(&self.spoken_text) as f64 - 1.0;
                self.spoken = self.spoken.max(last.min(estimate));
            }
        }
        out.insert("speaking".into(), Value::Bool(self.speaking));
        out.insert("spoken".into(), Value::Num(self.spoken));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        if self.speaking {
            net.speech_cancel();
        }
        if let Some(id) = self.on_kokoro.take() {
            net.kokoro_drop(&id);
        }
    }
}

pub const NODES: &[Ported] = &[Ported::new::<TextToSpeech>("text-to-speech")];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_state_follows_its_utterance_only() {
        let mut queued: Vec<(u64, SpeechEvent)> = vec![(1, SpeechEvent::Start(100.0)), (1, SpeechEvent::Boundary(6))];
        fn poll(queued: &mut Vec<(u64, SpeechEvent)>) -> impl FnMut(u64) -> Vec<SpeechEvent> + '_ {
            move |id| {
                let (mine, rest): (Vec<_>, Vec<_>) = std::mem::take(queued).into_iter().partition(|(i, _)| *i == id);
                *queued = rest;
                mine.into_iter().map(|(_, e)| e).collect()
            }
        }
        let mut tts = TextToSpeech {
            utterance: Some(1),
            speaking: true,
            spoken_text: "Hello world".into(),
            ..Default::default()
        };
        tts.events(poll(&mut queued));
        assert_eq!((tts.started_at, tts.spoken, tts.boundaries), (Some(100.0), 6.0, true));
        // a new text cut it off: the old one's late end doesn't end the new one
        tts.utterance = Some(2);
        tts.spoken_text = "Again".into();
        tts.spoken = 0.0;
        queued.push((1, SpeechEvent::End));
        tts.events(poll(&mut queued));
        assert!(tts.speaking);
        queued.push((2, SpeechEvent::End));
        tts.events(poll(&mut queued));
        assert_eq!((tts.speaking, tts.spoken), (false, 5.0));
    }

    #[test]
    fn trigger_values_as_has_trigger_value() {
        for (v, want) in [
            (Value::Undefined, false),
            (Value::Null, false),
            (Value::Bool(false), false),
            (Value::Num(0.0), false),
            (Value::Num(-0.0), false),
            (Value::from(""), false),
            (Value::Num(f64::NAN), true),
            (Value::from("0"), true),
            (Value::Bool(true), true),
        ] {
            assert_eq!(has_trigger_value(&v), want, "{v:?}");
        }
    }
}
