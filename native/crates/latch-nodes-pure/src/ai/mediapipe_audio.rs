//! `mediapipe-audio` (registry/ai/mediapipe-audio/node.ts): the Audio Classifier. It listens to an
//! audio node through AudioBufferService ([`AudioBufferService`]) and has the host's MediaPipe
//! classify the last second every interval ([`Net::mp_classify_audio`]); it keeps the top few
//! classes above a score, and every class's score by name.
//!
//! Its state is the AI module's (registry/ai/shared.ts: `nodeCache`, `pendingOperations`,
//! `audioClassifierState`), cleared on Stop, and a classification asked for before a Stop still
//! lands after it, into the cleared cache, as the executor's promise does.

use super::audio_buffer::AudioBufferService;
use crate::audio::audio_node;
use latch_core::net::{AudioCategory, Net, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_round, to_number};
use latch_value::{Map, Value, js_ge, js_lt, jsstr, object};
use std::collections::{HashMap, HashSet};

/// `SPEECH_CATEGORIES` and `MUSIC_CATEGORIES` (registry/ai/shared.ts): YAMNet classes, lower case, as given.
const SPEECH_CATEGORIES: &[&str] = &[
    "speech",
    "narration",
    "conversation",
    "monologue",
    "babbling",
    "speech synthesizer",
    "shout",
    "bellow",
    "whoop",
    "yell",
    "screaming",
    "children shouting",
    "male speech",
    "female speech",
    "child speech",
    "whispering",
    "laughter",
    "baby laughter",
    "giggle",
    "snicker",
    "belly laugh",
    "chuckle, chortle",
    "crying, sobbing",
    "baby cry",
    "whimper",
    "sigh",
    "singing",
    "choir",
    "yodeling",
    "chant",
    "mantra",
];

const MUSIC_CATEGORIES: &[&str] = &[
    "music",
    "musical instrument",
    "plucked string instrument",
    "guitar",
    "electric guitar",
    "bass guitar",
    "acoustic guitar",
    "steel guitar",
    "tapping (guitar technique)",
    "strum",
    "banjo",
    "sitar",
    "mandolin",
    "zither",
    "ukulele",
    "keyboard (musical)",
    "piano",
    "electric piano",
    "organ",
    "electronic organ",
    "hammond organ",
    "synthesizer",
    "sampler",
    "harpsichord",
    "percussion",
    "drum kit",
    "drum machine",
    "drum",
    "snare drum",
    "rimshot",
    "drum roll",
    "bass drum",
    "timpani",
    "tabla",
    "cymbal",
    "hi-hat",
    "wood block",
    "tambourine",
    "rattle",
    "maraca",
    "gong",
    "tubular bells",
    "mallet percussion",
    "marimba",
    "xylophone",
    "glockenspiel",
    "vibraphone",
    "steelpan",
    "orchestra",
    "brass instrument",
    "french horn",
    "trumpet",
    "trombone",
    "bowed string instrument",
    "string section",
    "violin, fiddle",
    "pizzicato",
    "cello",
    "double bass",
    "wind instrument",
    "flute",
    "saxophone",
    "clarinet",
    "harp",
    "bell",
    "church bell",
    "jingle bell",
    "bicycle bell",
    "tuning fork",
    "chime",
    "wind chime",
    "change ringing (campanology)",
    "harmonica",
    "accordion",
    "bagpipes",
    "didgeridoo",
    "shofar",
    "theremin",
    "singing bowl",
    "scratching",
    "pop music",
    "hip hop music",
    "beatboxing",
    "rock music",
    "heavy metal",
    "punk rock",
    "grunge",
    "progressive rock",
    "rock and roll",
    "psychedelic rock",
    "rhythm and blues",
    "soul music",
    "reggae",
    "country",
    "swing music",
    "bluegrass",
    "funk",
    "folk music",
    "middle eastern music",
    "jazz",
    "disco",
    "classical music",
    "opera",
    "electronic music",
    "house music",
    "techno",
    "dubstep",
    "drum and bass",
    "electronica",
    "electronic dance music",
    "ambient music",
    "trance music",
    "music of latin america",
    "salsa music",
    "flamenco",
    "blues",
    "music for children",
    "new-age music",
    "vocal music",
    "a capella",
    "music of africa",
    "afrobeat",
    "christian music",
    "gospel music",
    "music of asia",
    "carnatic music",
    "music of bollywood",
    "ska",
    "traditional music",
    "independent music",
    "song",
    "background music",
    "theme music",
    "jingle",
    "soundtrack music",
    "lullaby",
    "video game music",
    "christmas music",
    "dance music",
    "wedding music",
    "happy music",
    "sad music",
    "tender music",
    "exciting music",
    "angry music",
    "scary music",
];

/// Seconds of audio the capture keeps, the rate YAMNet wants, and the audio each ask classifies.
const BUFFER_SECONDS: f64 = 2.0;
const MODEL_RATE: f64 = 16000.0;
const CLASSIFY_MS: f64 = 1000.0;

/// `AudioSummary`: one classification as the node's outputs. `Default` is `EMPTY`.
#[derive(Clone, Default)]
struct Summary {
    category: String,
    confidence: f64,
    categories: Vec<AudioCategory>,
    scores: Map,
    is_speech: bool,
    is_music: bool,
    detected: bool,
}

/// `summarizeAudio(all, maxResults, scoreThreshold)`: the top `maxResults` (at least one) at or
/// above the threshold, highest first; every class's score by name.
fn summarize(all: &[AudioCategory], max_results: &Value, threshold: &Value) -> Summary {
    let mut scores = Map::new();
    for c in all {
        // `c.categoryName in scores`: an own key, or one every object inherits.
        if !scores.contains_key(&c.name) && object::inherited(&c.name).is_none() {
            object::set(&mut scores, c.name.clone(), Value::Num(c.score));
        }
    }
    let mut kept: Vec<&AudioCategory> = all.iter().collect();
    kept.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    kept.retain(|c| js_ge(&Value::Num(c.score), threshold));
    // `slice(0, n)`: none for NaN.
    let n = js_max(1.0, js_round(to_number(max_results)));
    kept.truncate(if n.is_nan() { 0 } else { n.min(kept.len() as f64) as usize });
    let Some(top) = kept.first() else {
        return Summary { scores, ..Summary::default() };
    };
    let names: Vec<String> = kept.iter().map(|c| jsstr::to_lower(&c.name)).collect();
    let any = |list: &[&str]| names.iter().any(|name| list.iter().any(|k| name.contains(k)));
    Summary {
        category: top.name.clone(),
        confidence: top.score,
        categories: kept.iter().map(|c| (*c).clone()).collect(),
        scores,
        is_speech: any(SPEECH_CATEGORIES),
        is_music: any(MUSIC_CATEGORIES),
        detected: true,
    }
}

/// `AudioClassifierNodeState`.
#[derive(Default)]
struct Classifier {
    service: AudioBufferService,
    connected_node: Option<String>,
    connecting: bool,
    last_classify_time: f64,
}

/// A classification asked for (the operation's promise): what it was asked with.
struct Asked {
    node: String,
    ticket: Ticket,
    max_results: Value,
    threshold: Value,
}

/// The AI module's state (registry/ai/shared.ts) as the ported AI nodes keep it, the Audio
/// Classifier's and the rest of `nodeCache`; cleared on Stop, and a node's part when it's deleted.
#[derive(Default)]
pub struct AiModule {
    /// `nodeCache`, the rest: what a node last found, by `id:name` (Pose's `:landmarks`…).
    values: HashMap<String, Value>,
    /// `nodeCache`: each Audio Classifier's `:summary`, `:error` (set) and `:connectFailed` (the
    /// source).
    summaries: HashMap<String, Summary>,
    errors: HashMap<String, String>,
    failed: HashMap<String, String>,
    /// `pendingOperations`' keys.
    pending: HashSet<String>,
    /// `audioClassifierState`, in the order made.
    classifiers: Vec<(String, Classifier)>,
    /// Connections made this frame, whose promise settles after it: the node, the source and how
    /// it went.
    connects: Vec<(String, String, Result<(), String>)>,
    /// Classifications not answered yet. They aren't the cache's: one asked before a Stop lands
    /// after it.
    asked: Vec<Asked>,
    /// `disposedNodes`: nodes stopped or deleted, whose answers still landing are dropped (until
    /// Play clears it).
    disposed: HashSet<String>,
}

impl AiModule {
    /// `getCached(key, …)`: what's kept under `key`, if anything.
    pub fn cached(&self, key: &str) -> Option<&Value> {
        self.values.get(key)
    }

    /// `setCached(key, value)`.
    pub fn set_cached(&mut self, key: String, value: Value) {
        self.values.insert(key, value);
    }

    /// `clearCached(id, ...names)`: those of the node's results forgotten.
    pub fn clear_cached(&mut self, id: &str, names: &[&str]) {
        for name in names {
            self.values.remove(&format!("{id}:{name}"));
        }
    }

    /// `getAudioClassifierState(id)`: made on first use.
    fn classifier(&mut self, id: &str) -> &mut Classifier {
        let i = match self.classifiers.iter().position(|(k, _)| k == id) {
            Some(i) => i,
            None => {
                self.classifiers.push((id.to_owned(), Classifier::default()));
                self.classifiers.len() - 1
            }
        };
        &mut self.classifiers[i].1
    }

    /// The promises that settled since: connections (after their frame), then classifications
    /// (after their frame, or once the model they waited on loaded), in the order asked.
    fn settle(&mut self, net: &mut dyn Net) {
        for (id, source, result) in std::mem::take(&mut self.connects) {
            let state = self.classifier(&id);
            state.connecting = false;
            match result {
                Ok(()) => {
                    self.errors.remove(&id);
                }
                Err(message) => {
                    state.connected_node = None;
                    self.failed.insert(id.clone(), source);
                    self.errors.insert(id, format!("Couldn't listen to the audio: {message}"));
                }
            }
        }
        let mut waiting = Vec::new();
        for asked in std::mem::take(&mut self.asked) {
            let Some(answer) = net.mp_audio_answer(asked.ticket) else {
                waiting.push(asked);
                continue;
            };
            let id = asked.node;
            // `isNodeDisposed`: stopped while the model loaded or classified, the cache was
            // cleared; keep it that way (the pending operation still ends).
            if self.disposed.contains(&id) {
                self.pending.remove(&id);
                continue;
            }
            match answer {
                Ok(Some(all)) if !all.is_empty() => {
                    self.errors.remove(&id);
                    self.summaries.insert(id.clone(), summarize(&all, &asked.max_results, &asked.threshold));
                }
                Ok(_) => {
                    self.errors.remove(&id);
                    let mut last = self.summaries.get(&id).cloned().unwrap_or_default();
                    last.detected = false;
                    self.summaries.insert(id.clone(), last);
                }
                Err(message) => {
                    self.errors.insert(id.clone(), message);
                }
            }
            self.pending.remove(&id);
        }
        self.asked = waiting;
    }

    /// `last(loading, keepDetected)`: the last classification's outputs.
    fn last(&self, id: &str, loading: bool, keep_detected: bool) -> Outputs {
        let empty = Summary::default();
        let s = self.summaries.get(id).unwrap_or(&empty);
        let categories = s
            .categories
            .iter()
            .map(|c| {
                let mut m = Map::new();
                m.insert("categoryName".into(), Value::from(c.name.as_str()));
                m.insert("score".into(), Value::Num(c.score));
                Value::object(m)
            })
            .collect();
        let mut out = Outputs::new();
        out.insert("category".into(), Value::from(s.category.as_str()));
        out.insert("confidence".into(), Value::Num(s.confidence));
        out.insert("categories".into(), Value::array(categories));
        out.insert("scores".into(), Value::object(s.scores.clone()));
        out.insert("isSpeech".into(), Value::Bool(s.is_speech));
        out.insert("isMusic".into(), Value::Bool(s.is_music));
        out.insert("detected".into(), Value::Bool(keep_detected && s.detected));
        out.insert("loading".into(), Value::Bool(loading));
        out.insert("_error".into(), self.errors.get(id).map_or(Value::Null, |e| Value::from(e.as_str())));
        out
    }
}

impl Shared for AiModule {
    fn frame_start(&mut self, net: &mut dyn Net, _now_ms: f64) {
        net.mp_frame_start();
    }

    fn after_frame(&mut self, net: &mut dyn Net) {
        self.settle(net);
    }

    /// `resetAINodeDisposal`: the nodes work again after Play.
    fn on_start(&mut self) {
        self.disposed.clear();
    }

    /// `disposeAllAINodes`: every node that kept something marked disposed, every capture let go
    /// of, the cache and pending operations cleared.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        let node = |key: &String| key.split(':').next().unwrap_or(key).to_owned();
        let marked: Vec<String> = (self.values.keys().map(node))
            .chain(self.summaries.keys().cloned())
            .chain(self.errors.keys().cloned())
            .chain(self.failed.keys().cloned())
            .chain(self.pending.iter().cloned())
            .chain(self.classifiers.iter().map(|(id, _)| id.clone()))
            .collect();
        self.disposed.extend(marked);
        for (_, state) in &mut self.classifiers {
            state.service.disconnect(net);
        }
        self.classifiers.clear();
        self.values.clear();
        self.summaries.clear();
        self.errors.clear();
        self.failed.clear();
        self.pending.clear();
    }

    /// `gcAIState`: what removed nodes kept. A cache key's node is the key up to its first colon.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let keyed = |id: &String| valid(id.split(':').next().unwrap_or(id));
        // `gcAIState` marks what a removed node kept in the cache, its pending operation and its
        // capture.
        let node = |key: &String| key.split(':').next().unwrap_or(key).to_owned();
        let gone: Vec<String> = (self.values.keys().map(node))
            .chain(self.summaries.keys().cloned())
            .chain(self.errors.keys().cloned())
            .chain(self.failed.keys().cloned())
            .chain(self.pending.iter().cloned())
            .chain(self.classifiers.iter().map(|(id, _)| id.clone()))
            .filter(|id| !valid(id))
            .collect();
        self.disposed.extend(gone);
        self.disposed.retain(|id| !valid(id));
        self.values.retain(|key, _| keyed(key));
        self.summaries.retain(|id, _| keyed(id));
        self.errors.retain(|id, _| keyed(id));
        self.failed.retain(|id, _| keyed(id));
        self.pending.retain(|id| valid(id));
        self.classifiers.retain_mut(|(id, state)| {
            let keep = valid(id);
            if !keep {
                state.service.disconnect(net);
            }
            keep
        });
    }
}

#[derive(Default)]
pub struct MediapipeAudio;

impl Node for MediapipeAudio {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let audio = ctx.input("audio").clone();
        let enabled = ctx.control_or("enabled", Value::Bool(true));
        let interval = ctx.control_or("classifyInterval", Value::Num(500.0));
        let max_results = ctx.control_or("maxResults", Value::Num(5.0));
        let threshold = ctx.control_or("scoreThreshold", Value::Num(0.3));
        let id = ctx.node_id.to_owned();
        let now = ctx.date_now();
        let (ai, net, _) = ctx.shared_net::<AiModule>();
        ai.classifier(&id);
        let Some(net) = net else {
            return Ok(ai.last(&id, false, false));
        };
        // What landed before this frame.
        ai.settle(net);

        if !enabled.truthy() || !audio.truthy() {
            return Ok(ai.last(&id, net.mp_loading("audio"), false));
        }
        if net.mp_loading("audio") {
            return Ok(ai.last(&id, true, false));
        }
        if let Some(node) = audio_node(&audio) {
            let failed = ai.failed.get(&id).map(String::as_str) == Some(node);
            let state = ai.classifier(&id);
            if state.connected_node.as_deref() != Some(node) && !state.connecting && !failed {
                state.connecting = true;
                state.connected_node = Some(node.to_owned());
                let result = state.service.connect_source(net, node, BUFFER_SECONDS, MODEL_RATE);
                ai.connects.push((id.clone(), node.to_owned(), result));
            }
        }
        let state = ai.classifier(&id);
        if state.connecting || !state.service.connected() {
            let connecting = state.connecting;
            let mut out = ai.last(&id, connecting, false);
            if connecting {
                out.insert("_error".into(), Value::from("Connecting to audio source..."));
            }
            return Ok(out);
        }
        // Rate limited, and one at a time.
        if js_lt(&Value::Num(now - state.last_classify_time), &interval) {
            return Ok(ai.last(&id, false, true));
        }
        if ai.pending.contains(&id) {
            return Ok(ai.last(&id, true, true));
        }
        let state = ai.classifier(&id);
        let buffer = state.service.get_buffer(net, CLASSIFY_MS);
        if buffer.is_empty() {
            return Ok(ai.last(&id, false, false));
        }
        state.last_classify_time = now;
        let ticket = net.mp_classify_audio(&buffer, MODEL_RATE);
        ai.asked.push(Asked { node: id.clone(), ticket, max_results, threshold });
        ai.pending.insert(id.clone());
        Ok(ai.last(&id, true, true))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<MediapipeAudio>("mediapipe-audio")
    .faked_tests("they mock the MediaPipe service and AudioBufferService")];

#[cfg(test)]
mod tests {
    use super::*;

    fn cats(list: &[(&str, f64)]) -> Vec<AudioCategory> {
        list.iter().map(|(n, s)| AudioCategory { name: (*n).into(), score: *s }).collect()
    }

    /// The audio service's answers, by ticket; nothing else.
    #[derive(Default)]
    struct Answers(HashMap<Ticket, Result<Option<Vec<AudioCategory>>, String>>);

    impl Net for Answers {
        fn connection(&mut self, _: &str) -> Option<&mut dyn latch_core::net::Connection> {
            None
        }
        fn listener_connection(
            &mut self,
            _: latch_core::net::Listener,
        ) -> Option<&mut dyn latch_core::net::Connection> {
            None
        }
        fn take(&mut self, _: latch_core::net::Listener) -> Vec<latch_core::net::Message> {
            Vec::new()
        }
        fn unlisten(&mut self, _: latch_core::net::Listener) {}
        fn settled(&mut self, _: Ticket) -> Option<latch_core::net::Settled> {
            None
        }
        fn fetch(&mut self, _: latch_core::net::Request) -> Ticket {
            0
        }
        fn fetched(&mut self, _: Ticket) -> Option<latch_core::net::Fetched> {
            None
        }
        fn cancel(&mut self, _: Ticket) {}
        fn answered(&mut self, _: Ticket) -> Option<Result<Value, String>> {
            None
        }
        fn socket_open(&mut self, _: &str, _: Option<&str>) -> Ticket {
            0
        }
        fn socket_events(&mut self, _: Ticket) -> Vec<latch_core::net::SocketEvent> {
            Vec::new()
        }
        fn socket_send(&mut self, _: Ticket, _: &[u8]) {}
        fn socket_close(&mut self, _: Ticket) {}
        fn store_get(&mut self, _: &str) -> Ticket {
            0
        }
        fn store_got(&mut self, _: Ticket) -> Option<latch_core::net::StoreRead> {
            None
        }
        fn store_put(&mut self, _: &str, _: &Value) {}
        fn store_delete(&mut self, _: &str) {}
        fn mp_audio_answer(&mut self, ticket: Ticket) -> Option<Result<Option<Vec<AudioCategory>>, String>> {
            self.0.remove(&ticket)
        }
    }

    fn ask(ai: &mut AiModule, node: &str, ticket: Ticket) {
        ai.pending.insert(node.into());
        ai.asked.push(Asked { node: node.into(), ticket, max_results: Value::Num(3.0), threshold: Value::Num(0.3) });
    }

    /// The browser's Stop and Play are apart: what lands between them is dropped, as
    /// `isNodeDisposed` drops it (a recording can't show this; its Stop and Play are one step).
    #[test]
    fn an_answer_landing_between_stop_and_play_is_dropped() {
        let (mut ai, mut net) = (AiModule::default(), Answers::default());
        ask(&mut ai, "ac", 1);
        ask(&mut ai, "other", 2);
        ai.dispose_all(&mut net);
        net.0.insert(1, Ok(Some(cats(&[("Music", 0.9)]))));
        net.0.insert(2, Err("Failed to fetch".into()));
        ai.settle(&mut net);
        assert!(ai.summaries.is_empty() && ai.errors.is_empty() && ai.pending.is_empty());
        // After Play the node's answers count again.
        ai.on_start();
        ask(&mut ai, "ac", 3);
        net.0.insert(3, Ok(Some(cats(&[("Music", 0.9)]))));
        ai.settle(&mut net);
        assert!(ai.summaries["ac"].is_music);
        // A deleted node's answer is dropped too; the others' aren't.
        ask(&mut ai, "ac", 4);
        ask(&mut ai, "kept", 5);
        ai.gc(&|id| id == "kept", &mut net);
        net.0.insert(4, Err("late".into()));
        net.0.insert(5, Err("Failed to fetch".into()));
        ai.settle(&mut net);
        assert_eq!(ai.errors.keys().collect::<Vec<_>>(), ["kept"]);
    }

    #[test]
    fn a_capella_is_music() {
        let s = summarize(&cats(&[("A capella", 0.9)]), &Value::Num(3.0), &Value::Num(0.3));
        assert!(s.is_music && !s.is_speech);
    }

    #[test]
    fn keeps_the_top_few_above_the_threshold() {
        let all = cats(&[("Speech", 0.2), ("Music", 0.9), ("Guitar", 0.6), ("Dog", 0.6), ("constructor", 0.5)]);
        let s = summarize(&all, &Value::Num(2.0), &Value::Num(0.3));
        assert_eq!(s.categories.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), ["Music", "Guitar"]);
        assert!(s.is_music && !s.is_speech && s.detected);
        // every class's score but one every object inherits, in the order given
        assert_eq!(s.scores.keys().collect::<Vec<_>>(), ["Speech", "Music", "Guitar", "Dog"]);
        // Max Results nonsense keeps none; 0 keeps one; a string threshold compares as a number
        assert!(!summarize(&all, &Value::from("x"), &Value::Num(0.0)).detected);
        assert_eq!(summarize(&all, &Value::Num(0.0), &Value::from("0.95")).categories.len(), 0);
        assert_eq!(summarize(&all, &Value::Num(0.0), &Value::from("0.5")).categories.len(), 1);
    }
}
