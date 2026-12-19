//! EEG Classify (`registry/ai/eeg-classify/node.ts`): learns two of your own brain states from a few
//! labelled minutes of EEG, then says live which one you're in. Its working state is
//! [`crate::eeg::session`]; the classifier is `hackbuild-biosignal`'s, the core the app runs as wasm.
//!
//! The app loads that core on the node's first frame and shows "Loading the classifier…" until it
//! arrives. Native has it linked in, so it never waits; the recordings start with it loaded.

use crate::eeg::biosignal::{Bands, MODEL_KIND};
use crate::eeg::block::eeg_block;
use crate::eeg::session::{EegSession, Settings};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, js_round, number_to_string, to_number};
use latch_value::{Map, Value, object, strict_eq};

pub const NODES: &[Ported] = &[Ported::new::<EegClassify>("eeg-classify")];

const WINDOWS: [f64; 3] = [0.5, 1.0, 2.0];
/// Messages show this long (s).
const MESSAGE_SEC: f64 = 5.0;
/// New samples between predictions: about 8 a second at 256 Hz.
const HOP_SEC: f64 = 0.125;

/// `BAND_SETS[key]`, truthy or not. `BAND_SETS` is a plain object, so a key `Object.prototype` has
/// is that member: a function (its `length` is all Train reads before failing) or, for
/// `__proto__`, the prototype itself.
fn band_set(key: &str) -> Option<Bands> {
    let band =
        |lo: f64, hi: f64| Value::object(Map::from_iter([("lo".to_owned(), lo.into()), ("hi".to_owned(), hi.into())]));
    let fn_length = |n: f64| Some(Bands::Other(Value::Num(n)));
    match key {
        "alpha-beta" => Some(Bands::List(vec![band(8.0, 12.0), band(13.0, 30.0)])),
        "theta-alpha-beta" => Some(Bands::List(vec![band(4.0, 8.0), band(8.0, 12.0), band(13.0, 30.0)])),
        "motor" => Some(Bands::List(vec![band(8.0, 12.0), band(12.0, 16.0), band(16.0, 24.0), band(24.0, 30.0)])),
        "__proto__" => Some(Bands::Other(Value::Undefined)),
        "toString" | "valueOf" | "toLocaleString" => fn_length(0.0),
        "constructor"
        | "hasOwnProperty"
        | "isPrototypeOf"
        | "propertyIsEnumerable"
        | "__lookupGetter__"
        | "__lookupSetter__" => fn_length(1.0),
        "__defineGetter__" | "__defineSetter__" => fn_length(2.0),
        _ => None,
    }
}

/// `isSavedModel(v)`: what Train saves in the node's data.
fn is_saved_model(v: &Value) -> bool {
    let Value::Object(m) = v else { return false };
    let model_ok = match m.get("model") {
        Some(model @ Value::Object(_)) => strict_eq(&object::get(model, "kind"), &MODEL_KIND.into()),
        _ => false,
    };
    model_ok && matches!(m.get("windowSec"), Some(Value::Num(w)) if *w > 0.0)
}

/// EEG Classify's state (`EegState`).
pub struct EegClassify {
    session: EegSession,
    /// `trainedAt` of the saved model the classifier came from, so each loads once (-1: none).
    loaded: f64,
    message: String,
    /// When the message was set (`totalTime`, s).
    message_at: f64,
    /// Training happens on the frame after Train is pressed, so the status shows first.
    train_asked: bool,
}

impl Default for EegClassify {
    fn default() -> Self {
        EegClassify {
            session: EegSession::default(),
            loaded: -1.0,
            message: String::new(),
            message_at: 0.0,
            train_asked: false,
        }
    }
}

impl EegClassify {
    fn say(&mut self, m: impl Into<String>, at: f64) {
        self.message = m.into();
        self.message_at = at;
    }
}

impl Node for EegClassify {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let t = ctx.total_time;
        let name = |s: String, or: &str| if s.is_empty() { or.to_owned() } else { s };
        let names = [name(ctx.str("nameA", "Rest"), "A"), name(ctx.str("nameB", "Focus"), "B")];
        let saved = ctx.control("model");
        let saved_model = is_saved_model(saved).then_some(saved);
        let window_ctl = to_number(ctx.control("windowSec"));
        let window_sec = if WINDOWS.contains(&window_ctl) { window_ctl } else { 1.0 };
        let band_key = ctx.str("bandSet", "alpha-beta");
        let (band_key, bands) = match band_set(&band_key) {
            Some(b) => (band_key, b),
            None => ("alpha-beta".to_owned(), band_set("alpha-beta").expect("a band set")),
        };
        let notch_ctl = to_number(ctx.control("notch"));
        let notch = if [0.0, 50.0, 60.0].contains(&notch_ctl) { notch_ctl } else { 0.0 };
        let mut out = Outputs::new();

        // A model saved in the flow (by Train here, or loaded from a file): load it once.
        let saved_key = match saved_model {
            Some(m) => {
                let k = to_number(&object::get(m, "trainedAt"));
                if k == 0.0 || k.is_nan() { 0.0 } else { k }
            }
            None => -1.0,
        };
        if saved_key != self.loaded {
            self.loaded = saved_key;
            match saved_model {
                Some(m) => {
                    if let Err(e) = self.session.load(&object::get(m, "model")) {
                        self.session.use_classifier(None);
                        self.say(format!("The saved model didn't load: {e}"), t);
                    }
                }
                None => self.session.use_classifier(None),
            }
        }

        // Use the window the model was trained with, until the next Train.
        let model_window = saved_model.map_or(window_sec, |m| to_number(&object::get(m, "windowSec")));
        let input = ctx.inputs.get("eeg");
        let block = input.and_then(eeg_block);
        if let Some(b) = &block {
            let done = self.session.feed(b, js_round(model_window * b.fs)).map_err(NodeError::new)?;
            if let Some(label) = done {
                self.say(format!("Recorded a take of {}", names[label]), t);
            }
        }

        if ctx.trig("clear") {
            self.session.clear();
            self.say("Takes cleared", t);
        }
        for (port, label) in [("recordA", 0), ("recordB", 1)] {
            if !ctx.trig(port) {
                continue;
            }
            if block.is_none() || self.session.fs <= 0.0 {
                self.say("Wire an EEG reader (Muse EEG) into EEG and connect it first", t);
            } else {
                self.session.start_recording(label, js_min(60.0, js_max(3.0, ctx.num("takeSec", 10.0))));
                self.message.clear(); // the progress shows instead
            }
        }

        if self.train_asked {
            self.train_asked = false;
            match self.session.train(&Settings { window_sec, bands, notch }) {
                Ok(r) => {
                    let model = self.session.classifier.as_ref().expect("trained").to_json();
                    let accuracy = r.accuracy.map_or(Value::Null, Value::Num);
                    let trained_at = ctx.date_now();
                    let next = Value::object(Map::from_iter([
                        ("model".to_owned(), model),
                        ("windowSec".to_owned(), window_sec.into()),
                        ("bandSet".to_owned(), band_key.into()),
                        ("accuracy".to_owned(), accuracy),
                        ("trainedAt".to_owned(), trained_at.into()),
                    ]));
                    // Already in use: don't load it again when it comes back as data.
                    self.loaded = trained_at;
                    out.insert("_controlUpdates".into(), Value::object(Map::from_iter([("model".to_owned(), next)])));
                    let said = match r.accuracy {
                        None => format!(
                            "Trained on {} windows. Record a second take of each state to see its accuracy",
                            r.windows
                        ),
                        Some(a) => format!(
                            "Trained: {}% right on takes it didn't learn from",
                            number_to_string(js_round(a * 100.0))
                        ),
                    };
                    self.say(said, t);
                }
                Err(e) => self.say(e, t),
            }
        }
        if ctx.trig("train") {
            if self.session.recording_label().is_some() {
                self.say("Wait for the take to finish, then Train", t);
            } else {
                self.train_asked = true;
                self.say("Training…", t);
            }
        }

        let s = &mut self.session;
        let proba = match &block {
            Some(_) => s.predict(js_round(model_window * s.fs), js_round(HOP_SEC * s.fs)).map_err(NodeError::new)?,
            None => None,
        };
        // proba[1] > proba[0]: B when it's likelier.
        let pick =
            |p: &[f64]| usize::from(p.get(1).copied().unwrap_or(f64::NAN) > p.first().copied().unwrap_or(f64::NAN));
        let status = if !self.message.is_empty() && t - self.message_at < MESSAGE_SEC {
            self.message.clone()
        } else if let Some(label) = s.recording_label() {
            format!("Recording {}… {}%", names[label], number_to_string(js_round(s.recording_progress() * 100.0)))
        } else if block.is_none() {
            // A wired reader with no headset sends null (the input is there but empty).
            if ctx.inputs.contains_key("eeg") {
                "Waiting for EEG: connect the headset".to_owned()
            } else if saved_model.is_some() {
                "Wire Muse EEG into EEG".to_owned()
            } else {
                "Wire Muse EEG into EEG, then record each state".to_owned()
            }
        } else if s.classifier.is_none() {
            format!("Takes: {} {}, {} {}", names[0], s.take_count(0), names[1], s.take_count(1))
        } else if let (None, Some(_), Some(c)) = (&proba, saved_model, &s.classifier)
            && c.channels != s.channel_count() as f64
        {
            format!("This model is for {} channels; the reader has {}", number_to_string(c.channels), s.channel_count())
        } else {
            match &proba {
                Some(p) => {
                    let top = p.iter().fold(f64::NEG_INFINITY, |a, &b| js_max(a, b));
                    format!("{} ({}%)", names[pick(p)], number_to_string(js_round(top * 100.0)))
                }
                None => "Listening…".to_owned(),
            }
        };

        let at = |p: &[f64], i: usize| p.get(i).copied().unwrap_or(f64::NAN);
        let (state, index, confidence, prob_b) = match &proba {
            Some(p) => (names[pick(p)].clone().into(), pick(p) as f64, js_max(at(p, 0), at(p, 1)), at(p, 1)),
            None => (Value::from(""), -1.0, 0.0, 0.0),
        };
        let accuracy = match saved_model.map(|m| object::get(m, "accuracy").into_owned()) {
            Some(a) if !a.is_nullish() => a,
            _ => Value::Num(-1.0),
        };
        out.insert("state".into(), state);
        out.insert("index".into(), index.into());
        out.insert("confidence".into(), confidence.into());
        out.insert("probB".into(), prob_b.into());
        out.insert("accuracy".into(), accuracy);
        out.insert("recording".into(), s.recording_progress().into());
        out.insert("status".into(), status.into());
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_band_set_key_object_has_is_its_member() {
        assert!(matches!(band_set("motor"), Some(Bands::List(b)) if b.len() == 4));
        assert!(matches!(band_set("__proto__"), Some(Bands::Other(Value::Undefined))));
        assert!(matches!(band_set("hasOwnProperty"), Some(Bands::Other(Value::Num(1.0)))));
        assert!(band_set("length").is_none());
    }
}
