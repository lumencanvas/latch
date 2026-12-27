//! What characters remember, against the app's own memory: each conversation
//! tests/unit/vectors/memory.test.ts had through `@hackbuild/memory`, had again here, in files. Each
//! message must bring back the same notes, word for word and in the same order.

use latch_core::host::{AiHost, Frame, MemoryHost, Recalled};
use latch_core::net::{AiModel, Ticket};
use latch_host_data::Memories;
use latch_value::Value;
use serde_json::Value as Json;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

/// The recorded embedding model: it answers the frame after it's asked.
struct Model {
    loaded: bool,
    vectors: HashMap<String, Value>,
    asked: Vec<(Ticket, String)>,
}

impl AiHost for Model {
    fn model(&mut self, task: &str, model: &str) -> AiModel {
        assert_eq!((task, model), ("feature-extraction", "Xenova/all-MiniLM-L6-v2"));
        if self.loaded { AiModel::Loaded } else { AiModel::Absent }
    }

    fn infer(&mut self, _: &str, _: &str, method: &str, args: &[Value], _: Option<&Frame>) -> Ticket {
        assert!(self.loaded, "a text goes only to a loaded model");
        assert_eq!(method, "extractFeatures");
        let [Value::Str(text)] = args else { panic!("{args:?}") };
        self.asked.push((self.asked.len() as Ticket + 1, text.clone()));
        self.asked.len() as Ticket
    }

    fn infer_answer(&mut self, ticket: Ticket) -> Option<Result<Value, String>> {
        let (_, text) = &self.asked[ticket as usize - 1];
        Some(self.vectors.get(text).cloned().ok_or(format!("the app never read {text:?}")))
    }
}

fn vector(places: &Json) -> Value {
    let mut v = vec![0.0; 384];
    for p in places.as_array().unwrap() {
        v[p[0].as_u64().unwrap() as usize] = p[1].as_f64().unwrap() as f32;
    }
    Value::f32s(v)
}

fn sessions() -> Option<Json> {
    let dir = std::env::var_os("LATCH_VECTORS")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../vectors"));
    let file = dir.join("_memory/sessions.json");
    match std::fs::read_to_string(&file) {
        Ok(text) => Some(serde_json::from_str(&text).unwrap()),
        Err(_) if std::env::var_os("LATCH_VECTORS_SKIP").is_some() => None,
        Err(e) => panic!("{}: {e}: run `LATCH_VECTORS={} npm run test:unit` first", file.display(), dir.display()),
    }
}

fn strings(v: &Json) -> Vec<String> {
    v.as_array().unwrap().iter().map(|s| s.as_str().unwrap().to_owned()).collect()
}

#[test]
fn a_character_remembers_what_the_app_s_does() {
    let Some(doc) = sessions() else { return };
    let vectors: HashMap<String, Value> =
        doc["vectors"].as_object().unwrap().iter().map(|(text, v)| (text.clone(), vector(v))).collect();
    let root = std::env::temp_dir().join(format!("latch-memory-{}", std::process::id()));
    let (mut checked, mut failures) = (0, Vec::new());
    for session in doc["sessions"].as_array().unwrap() {
        let name = session["name"].as_str().unwrap();
        let folder = root.join(name.replace(' ', "-"));
        let clock = Arc::new(AtomicU64::new(doc["start"].as_u64().unwrap()));
        let open = || {
            let clock = clock.clone();
            Memories::with_clock(Some(folder.clone()), move || clock.load(Ordering::Relaxed) as f64)
        };
        let mut ai = Model { loaded: false, vectors: vectors.clone(), asked: Vec::new() };
        let mut memories = open();
        let place = ("flow", "node");
        memories.hold("n", place, "Boxy");
        for (i, step) in session["steps"].as_array().unwrap().iter().enumerate() {
            if let Some(minutes) = step["wait"].as_u64() {
                clock.fetch_add(minutes * 60_000, Ordering::Relaxed);
            } else if let Some(loaded) = step["model"].as_bool() {
                ai.loaded = loaded;
            } else if step["again"] == true {
                // Another run of the player: all it has is what the first left in its files.
                memories.let_go("n");
                drop(memories);
                memories = open();
            } else if step["forget"] == true {
                memories.forget("n", place, "Boxy");
            }
            memories.hold("n", place, "Boxy");
            memories.frame_start(Some(&mut ai));
            if let Some(keep) = step.get("keep").map(strings) {
                memories.keep("n", &keep[0], &keep[1]);
            }
            if let Some(said) = step.get("recall").map(strings) {
                let ticket = memories.recall("n", &said).expect("a memory is held");
                let got = loop {
                    memories.frame_start(Some(&mut ai));
                    if let Some(got) = memories.recalled(ticket) {
                        break got.expect("an answer");
                    }
                };
                let want = Recalled {
                    lines: strings(&step["lines"]),
                    sent: step["sent"].as_str().unwrap().into(),
                    note: step["note"].as_str().unwrap().into(),
                };
                checked += 1;
                if got != want {
                    failures
                        .push(format!("{name}, step {i} {said:?}:\n  want {:?}\n   got {:?}", want.lines, got.lines));
                }
            }
            memories.frame_start(Some(&mut ai));
        }
    }
    let _ = std::fs::remove_dir_all(&root);
    assert!(failures.is_empty(), "{} of {checked}:\n{}", failures.len(), failures.join("\n"));
    println!("{checked} messages bring back the same notes");
}

#[test]
fn one_player_at_a_time_has_a_memory() {
    let folder = std::env::temp_dir().join(format!("latch-memory-two-{}", std::process::id()));
    let place = ("flow", "node");
    let said = ["what do I play in the orchestra".to_owned()];
    let mut first = Memories::new(Some(folder.clone()));
    let mut second = Memories::new(Some(folder.clone()));
    first.hold("n", place, "Boxy");
    first.keep("n", "I play cello in an orchestra", "Lovely!");
    second.hold("n", place, "Boxy");
    assert!(!first.busy("n") && second.busy("n"));
    // It keeps and brings back nothing, and forgets nothing of the other's.
    second.keep("n", "I also play drums in a band", "Loud!");
    let ticket = second.recall("n", &said).unwrap();
    assert_eq!(second.recalled(ticket).unwrap().unwrap().sent, said[0]);
    second.forget("n", place, "Boxy");
    // The first lets go: asked again, the second has it.
    first.let_go("n");
    second.hold("n", place, "Boxy");
    let ticket = second.recall("n", &said).unwrap();
    assert!(!second.busy("n"));
    let lines = second.recalled(ticket).unwrap().unwrap().lines;
    assert_eq!(lines, ["They said: \"I play cello in an orchestra\" I answered: \"Lovely!\""]);
    // Two nodes of one character share it; forgotten by one, it's empty for both.
    second.hold("m", place, "Boxy");
    second.forget("m", place, "Boxy");
    second.hold("n", place, "Boxy");
    let ticket = second.recall("n", &said).unwrap();
    assert!(second.recalled(ticket).unwrap().unwrap().lines.is_empty());
    drop(second);
    let _ = std::fs::remove_dir_all(&folder);
}

#[test]
fn a_message_goes_without_when_the_model_takes_too_long() {
    struct Slow;
    impl AiHost for Slow {
        fn model(&mut self, _: &str, _: &str) -> AiModel {
            AiModel::Loaded
        }
        fn infer_answer(&mut self, _: Ticket) -> Option<Result<Value, String>> {
            None
        }
    }
    let clock = Arc::new(AtomicU64::new(0));
    let now = clock.clone();
    let mut m = Memories::with_clock(None, move || now.load(Ordering::Relaxed) as f64);
    m.hold("n", ("flow", "node"), "Boxy");
    m.keep("n", "I play cello in an orchestra", "Lovely!");
    m.frame_start(Some(&mut Slow));
    let ticket = m.recall("n", &["the orchestra".to_owned()]).unwrap();
    clock.store(3_999, Ordering::Relaxed);
    m.frame_start(Some(&mut Slow));
    assert_eq!(m.recalled(ticket), None);
    clock.store(4_000, Ordering::Relaxed);
    m.frame_start(Some(&mut Slow));
    assert_eq!(m.recalled(ticket).unwrap().unwrap().sent, "the orchestra");
    // Stopped, what it was asked is done by words, and nobody is told twice.
    m.let_go("n");
}
