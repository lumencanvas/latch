//! `speech-actions` (registry/characters/speech-actions/node.ts): a reply tagged with what the
//! character does (`[happy] Hello! *waves*`) becomes the text to say, and moods, gestures and
//! postures that fire as the voice reaches each tag, on `@hackbuild/act` (ported in [`super::act`]).

use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::jsstr::{from_units, units};
use latch_value::number::{js_trim, to_uint32};
use latch_value::{Map, Value};

use super::act::{Binding, Cue, Director, Kind, bind_acts, build_vocabulary, prompt_block};

/// The moods Alive (Avatar Presence) shows: the vocabulary when no Expressions are wired.
const DEFAULT_MOODS: [&str; 5] = ["happy", "sad", "angry", "relaxed", "surprised"];

/// VRM presets that aren't moods (1.0 names and 0.x ones): mouth shapes, blinks, looks and neutral.
const NOT_MOODS: &[&str] = &[
    "aa",
    "ih",
    "ou",
    "ee",
    "oh",
    "a",
    "i",
    "u",
    "e",
    "o",
    "blink",
    "blinkleft",
    "blinkright",
    "blink_l",
    "blink_r",
    "lookup",
    "lookdown",
    "lookleft",
    "lookright",
    "neutral",
];

/// A list from a wire: an array of names, or a comma-separated text.
fn names(v: &Value) -> Vec<String> {
    let list: Vec<String> = match v {
        Value::Array(a) => {
            a.iter().filter_map(|x| if let Value::Str(s) = x { Some(s.clone()) } else { None }).collect()
        }
        Value::Str(s) => s.split(',').map(str::to_owned).collect(),
        _ => Vec::new(),
    };
    list.iter().map(|x| js_trim(x).to_owned()).filter(|x| !x.is_empty()).collect()
}

struct St {
    key: String,
    binding: Option<Binding>,
    director: Director,
    prompt: String,
    /// The reply as fed so far, the text it gave to say, and the cues placed in it.
    reply: String,
    say: Vec<u16>,
    cues: Vec<Cue>,
    finished: bool,
    /// Spoken belongs to this reply (the voice started over since it began).
    armed: bool,
    last_spoken: f64,
    gesture: String,
    /// The posture held, and the clip chosen for it when it began.
    posture: String,
    posture_clip: String,
    /// Picks among the clips bound to a gesture or posture.
    seed: u32,
}

impl St {
    fn begin(&mut self, spoken: Option<f64>) {
        self.director.begin(); // and the cues it fired: `st.fired = []`
        self.reply.clear();
        self.say.clear();
        self.cues.clear();
        self.finished = false;
        self.armed = spoken.is_none_or(|s| s == 0.0);
        self.last_spoken = spoken.unwrap_or(0.0);
    }

    fn take(&mut self, (text, cues): (Vec<u16>, Vec<Cue>)) {
        self.say.extend(text);
        self.cues.extend(cues);
    }

    /// The clip to play for a gesture or posture, among those bound to it; its name without clips.
    fn clip_for(&mut self, name: &str) -> String {
        let Some(binding) = &self.binding else { return name.to_owned() };
        let Some(clips) = binding.clips(&latch_value::jsstr::to_lower(name)).or_else(|| binding.clips(name)) else {
            return name.to_owned();
        };
        // `(seed * 1103515245 + 12345) >>> 0` in doubles, as JavaScript computes it
        self.seed = to_uint32(f64::from(self.seed) * 1_103_515_245.0 + 12345.0);
        clips[self.seed as usize % clips.len()].to_owned()
    }
}

#[derive(Default)]
pub struct SpeechActions {
    st: Option<St>,
}

impl Node for SpeechActions {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let hybrid = ctx.str("mode", "tags") == "hybrid";
        let wired_moods: Vec<String> = names(ctx.input("expressions"))
            .into_iter()
            .filter(|e| !NOT_MOODS.contains(&latch_value::jsstr::to_lower(e).as_str()))
            .collect();
        let expressions: Vec<String> =
            if wired_moods.is_empty() { DEFAULT_MOODS.iter().map(|m| (*m).to_owned()).collect() } else { wired_moods };
        let clips = names(ctx.input("clips"));
        let spoken = ctx.inputs.contains_key("spoken").then(|| ctx.num("spoken", 0.0).max(0.0));
        let key = format!("{}\n{}\n{}", if hybrid { "hybrid" } else { "tags" }, expressions.join(","), clips.join(","));
        if self.st.as_ref().is_none_or(|s| s.key != key) {
            let binding = (!clips.is_empty()).then(|| bind_acts(&expressions, &clips));
            let vocab = match &binding {
                Some(b) => build_vocabulary(&b.expressions, &b.gestures, &b.postures),
                None => build_vocabulary(&expressions, &[], &[]),
            };
            let prompt = prompt_block(&vocab);
            let mut st = St {
                key,
                binding,
                director: Director::new(vocab, hybrid),
                prompt,
                reply: String::new(),
                say: Vec::new(),
                cues: Vec::new(),
                finished: false,
                armed: true,
                last_spoken: 0.0,
                gesture: String::new(),
                posture: String::new(),
                posture_clip: String::new(),
                seed: 1,
            };
            st.begin(spoken);
            self.st = Some(st);
        }
        let st = self.st.as_mut().expect("made above");
        let text = ctx.str("text", "");
        let done_wired = ctx.inputs.contains_key("done");
        let mut ready = false;
        if text != st.reply {
            if !st.finished && !st.reply.is_empty() && text.starts_with(st.reply.as_str()) {
                let chunk = units(&text[st.reply.len()..]);
                let r = st.director.feed(&chunk, &mut || ctx.date_now());
                st.take(r);
            } else {
                st.begin(spoken);
                let r = st.director.feed(&units(&text), &mut || ctx.date_now());
                st.take(r);
            }
            st.reply.clone_from(&text);
            if !done_wired && !text.is_empty() {
                let r = st.director.finish(&mut || ctx.date_now());
                st.take(r);
                st.finished = true;
                ready = true;
            }
        }
        if ctx.trig("done") {
            if st.finished && !text.is_empty() {
                st.begin(spoken);
                let r = st.director.feed(&units(&text), &mut || ctx.date_now());
                st.take(r);
                st.reply.clone_from(&text);
            }
            if !st.finished {
                let r = st.director.finish(&mut || ctx.date_now());
                st.take(r);
                st.finished = true;
                ready = true;
            }
        }
        let said_nothing = st.finished && js_trim(&from_units(&st.say)).is_empty();
        match spoken {
            Some(spoken) if !said_nothing => {
                if !st.armed && spoken < st.last_spoken {
                    st.armed = true;
                }
                st.last_spoken = spoken;
                if st.armed {
                    st.director.reached(spoken, &mut || ctx.date_now());
                }
            }
            _ => st.director.reached(st.say.len() as f64, &mut || ctx.date_now()),
        }
        let mut gesture_now = false;
        for cue in std::mem::take(&mut st.director.fired) {
            if cue.kind != Kind::Gesture {
                continue;
            }
            st.gesture = st.clip_for(&cue.name);
            gesture_now = true;
        }
        let mood = st.director.mood(&mut || ctx.date_now());
        let posture = st.director.posture().unwrap_or("").to_owned();
        if posture != st.posture {
            st.posture_clip = if posture.is_empty() { String::new() } else { st.clip_for(&posture) };
            st.posture = posture;
        }
        let cues = st
            .cues
            .iter()
            .map(|c| {
                let mut m = Map::new();
                m.insert("at".into(), Value::Num(c.at as f64));
                m.insert("kind".into(), Value::from(c.kind.name()));
                m.insert("name".into(), Value::from(c.name.as_str()));
                Value::object(m)
            })
            .collect();
        let (mood_name, amount) = match mood {
            Some((name, w)) => (name, w.clamp(0.0, 1.0)),
            None => ("neutral".to_owned(), 0.0),
        };
        Ok(outputs([
            ("say", Value::Str(from_units(&st.say))),
            ("ready", Value::Num(if ready { 1.0 } else { 0.0 })),
            ("mood", Value::Str(mood_name)),
            ("amount", Value::Num(amount)),
            ("gesture", Value::Str(st.gesture.clone())),
            ("gestureFired", Value::Num(if gesture_now { 1.0 } else { 0.0 })),
            ("posture", Value::Str(st.posture_clip.clone())),
            ("cues", Value::array(cues)),
            ("prompt", Value::Str(st.prompt.clone())),
        ]))
    }
}

// Its mood fades by `Math.exp` (V8's) against libm's here.
pub const NODES: &[Ported] = &[Ported::new::<SpeechActions>("speech-actions").parity(Parity::Relative(1e-12))];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_clip_seed_steps_as_javascript_doubles_do() {
        // Node: s = (s * 1103515245 + 12345) >>> 0, from 1; the product passes 2^53 from the second.
        let mut seed = 1u32;
        let got: Vec<u32> = (0..5)
            .map(|_| {
                seed = to_uint32(f64::from(seed) * 1_103_515_245.0 + 12345.0);
                seed
            })
            .collect();
        assert_eq!(got, [1103527590, 2524885248, 2480901120, 1524026368, 3885829120]);
    }
}
