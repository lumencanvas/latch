//! Characters' memories, for Character Chat's Remember: services/ai/characterMemory.ts, in files.
//!
//! One memory is open once per player, however many nodes hold it (the instances of a subflow share
//! its node's), and in one player at a time (a lock): two copies would each number new notes from
//! where they opened, and overwrite each other's.
//!
//! Recall is by meaning only while Text Embed's model is loaded; otherwise it is by words. By words
//! everything is done when asked. By meaning, a memory asks the model for one text at a time: the
//! notes it hasn't read yet, then what waits in turn.

use crate::memory::{Memory, note, query, under};
use crate::table::make_folder;
use crate::{digest, of_flow};
use latch_core::host::{AiHost, MemoryHost, Recalled};
use latch_core::net::{AiModel, Ticket};
use latch_value::Value;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{File, TryLockError};
use std::path::PathBuf;

/// Text Embed's default model, so one load serves both.
const MODEL: (&str, &str) = ("feature-extraction", "Xenova/all-MiniLM-L6-v2");
/// `MAX_MEMORIES`: past it, the one used longest ago goes.
const MOST: usize = 2000;
/// `RECALL_WAIT_MS`: how long a message waits for what is remembered before it goes without.
const WAIT_MS: f64 = 4000.0;

pub struct Memories {
    folder: Option<PathBuf>,
    /// The memories open, by name.
    open: HashMap<String, Open>,
    /// The memory each node holds.
    held: HashMap<String, String>,
    /// Each recall asked for and not told yet, and its answer once it has one.
    recalls: HashMap<Ticket, Option<Recalled>>,
    last: Ticket,
    /// Whether the embedding model is loaded.
    meaning: bool,
    /// `Date.now()`.
    now: Box<dyn Fn() -> f64 + Send>,
}

struct Open {
    /// `None`: another player has it.
    memory: Option<Memory>,
    /// Held while this player has it.
    _lock: Option<File>,
    nodes: HashSet<String>,
    waiting: VecDeque<Task>,
    /// The text the model is reading, and what for.
    asked: Option<(Ticket, For)>,
    /// The model failed on it: by words, until the model comes back.
    by_words: bool,
}

enum Task {
    Recall { ticket: Ticket, message: String, previous: Option<String>, in_view: Vec<String>, until: f64 },
    Keep { said: String, reply: String },
}

#[derive(Clone, Copy)]
enum For {
    Note(u32),
    /// The first of what waits.
    Task,
}

impl Memories {
    /// The memories kept in `folder`; for as long as this lasts, without one.
    pub fn new(folder: Option<PathBuf>) -> Memories {
        Memories::with_clock(folder, || {
            let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
            since.map_or(0.0, |d| d.as_millis() as f64)
        })
    }

    /// The same, with the time (as `Date.now()`) from `now`.
    pub fn with_clock(folder: Option<PathBuf>, now: impl Fn() -> f64 + Send + 'static) -> Memories {
        Memories {
            folder,
            open: HashMap::new(),
            held: HashMap::new(),
            recalls: HashMap::new(),
            last: 0,
            meaning: false,
            now: Box::new(now),
        }
    }

    /// Opens the memory `name` if it isn't, or if another player had it.
    fn opened(&mut self, name: &str) -> &mut Open {
        if self.open.get(name).is_none_or(|o| o.memory.is_none()) {
            let (memory, lock) = self.take(name);
            let nodes = self.open.remove(name).map(|o| o.nodes).unwrap_or_default();
            let open = Open { memory, _lock: lock, nodes, waiting: VecDeque::new(), asked: None, by_words: false };
            self.open.insert(name.to_owned(), open);
        }
        self.open.get_mut(name).expect("just opened")
    }

    /// The memory `name` from its file, and its lock; none while another player has it.
    fn take(&self, name: &str) -> (Option<Memory>, Option<File>) {
        let Some(folder) = &self.folder else { return (Some(Memory::open(None)), None) };
        let [flow, node, character] = parts(name);
        let folder = of_flow(folder, flow).join("memories");
        let file = file_name(node, character);
        let lock = make_folder(&folder).and_then(|()| File::create(folder.join(format!("{file}.lock")))).ok();
        if let Some(Err(TryLockError::WouldBlock)) = lock.as_ref().map(File::try_lock) {
            return (None, None);
        }
        // A disk without locks: one player at a time is up to the person.
        (Some(Memory::open(Some((&folder, &file)))), lock)
    }

    /// `node` holds nothing now. A memory nobody holds closes, once what was asked of it is done.
    fn release(&mut self, node: &str) {
        let Some(name) = self.held.remove(node) else { return };
        let Some(open) = self.open.get_mut(&name) else { return };
        open.nodes.remove(node);
        // One that isn't kept in a file would be lost.
        if open.nodes.is_empty() && self.folder.is_some() {
            open.by_words(&mut self.recalls, (self.now)());
            self.open.remove(&name);
        }
    }
}

impl Open {
    /// Everything that waits, done by words.
    fn by_words(&mut self, recalls: &mut HashMap<Ticket, Option<Recalled>>, now: f64) {
        self.asked = None;
        while let Some(task) = self.waiting.pop_front() {
            self.run(task, None, recalls, now);
        }
    }

    fn run(
        &mut self,
        task: Task,
        meaning: Option<Vec<f32>>,
        recalls: &mut HashMap<Ticket, Option<Recalled>>,
        now: f64,
    ) {
        match task {
            Task::Recall { ticket, message, previous, in_view, .. } => {
                let query = query(&message, previous.as_deref());
                let found = self.memory.as_mut().map(|m| m.recall(&query, meaning.as_deref(), &in_view, now));
                answer(recalls, ticket, &message, found.unwrap_or_default());
            }
            Task::Keep { said, reply } => {
                if let (Some(m), Some(text)) = (&mut self.memory, note(&said, &reply)) {
                    m.keep(&said, text, meaning, now, MOST);
                }
            }
        }
    }

    /// The next text to read, and what for. What has none to read is done on the way.
    fn next(&mut self) -> Option<(String, For)> {
        if let Some((id, text)) = self.memory.as_ref()?.unread() {
            return Some((text.to_owned(), For::Note(id)));
        }
        loop {
            let text = match self.waiting.front()? {
                Task::Recall { message, previous, .. } => Some(query(message, previous.as_deref())),
                Task::Keep { said, reply } => note(said, reply),
            };
            match text {
                Some(text) => return Some((text, For::Task)),
                None => self.waiting.pop_front(),
            };
        }
    }

    /// On with what waits, by meaning, as far as the model has read.
    fn by_meaning(&mut self, ai: &mut dyn AiHost, recalls: &mut HashMap<Ticket, Option<Recalled>>, now: f64) {
        loop {
            if let Some((ticket, what)) = self.asked {
                let Some(read) = ai.infer_answer(ticket) else { return };
                self.asked = None;
                let Some(vector) = read.ok().as_ref().and_then(vector) else {
                    self.by_words = true;
                    return self.by_words(recalls, now);
                };
                match what {
                    For::Note(id) => {
                        if let Some(m) = &mut self.memory {
                            m.understood(id, vector);
                        }
                    }
                    For::Task => {
                        if let Some(task) = self.waiting.pop_front() {
                            self.run(task, Some(vector), recalls, now);
                        }
                    }
                }
            }
            let Some((text, what)) = self.next() else { return };
            self.asked = Some((ai.infer(MODEL.0, MODEL.1, "extractFeatures", &[Value::Str(text)], None), what));
        }
    }

    /// A message that has waited long enough goes without; the memory still looks, for the next one.
    fn hurry(&self, recalls: &mut HashMap<Ticket, Option<Recalled>>, now: f64) {
        for task in &self.waiting {
            if let Task::Recall { ticket, message, until, .. } = task
                && now >= *until
            {
                answer(recalls, *ticket, message, Vec::new());
            }
        }
    }
}

/// The answer to `ticket`, unless it has one or nobody waits for it.
fn answer(recalls: &mut HashMap<Ticket, Option<Recalled>>, ticket: Ticket, message: &str, lines: Vec<String>) {
    if let Some(slot @ None) = recalls.get_mut(&ticket) {
        *slot = Some(under(message, lines));
    }
}

fn vector(read: &Value) -> Option<Vec<f32>> {
    match read {
        Value::F32(v) => Some(v.to_vec()),
        Value::Array(v) => v.iter().map(|x| if let Value::Num(n) = x { Some(*n as f32) } else { None }).collect(),
        _ => None,
    }
}

/// `memoryName`: a flow, a node in it, and a card.
fn name((flow, node): (&str, &str), character: &str) -> String {
    [flow, node, character].join("\u{1f}")
}

fn parts(name: &str) -> [&str; 3] {
    let mut p = name.splitn(3, '\u{1f}');
    std::array::from_fn(|_| p.next().unwrap_or(""))
}

/// A memory's file: the character's name as far as it can be one, and which node's it is.
fn file_name(node: &str, character: &str) -> String {
    let plain: String = character.chars().take(40).map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    format!("{}-{}", plain.trim_matches('-'), digest(&format!("{node}\u{1f}{character}")))
}

impl MemoryHost for Memories {
    fn frame_start(&mut self, ai: Option<&mut dyn AiHost>) {
        let Some(ai) = ai.filter(|_| !self.open.is_empty()) else { return };
        self.meaning = matches!(ai.model(MODEL.0, MODEL.1), AiModel::Loaded);
        let now = (self.now)();
        for open in self.open.values_mut() {
            if !self.meaning {
                open.by_words = false;
                open.by_words(&mut self.recalls, now);
            } else if !open.by_words {
                if open.asked.is_some() {
                    ai.frame_start();
                }
                open.by_meaning(ai, &mut self.recalls, now);
                open.hurry(&mut self.recalls, now);
            }
        }
    }

    fn hold(&mut self, node: &str, place: (&str, &str), character: &str) {
        let name = name(place, character);
        if self.held.get(node) == Some(&name) && self.open.contains_key(&name) {
            return;
        }
        self.release(node);
        self.opened(&name).nodes.insert(node.to_owned());
        self.held.insert(node.to_owned(), name);
    }

    fn let_go(&mut self, node: &str) {
        self.release(node);
    }

    fn busy(&mut self, node: &str) -> bool {
        self.held.get(node).and_then(|name| self.open.get(name)).is_some_and(|o| o.memory.is_none())
    }

    fn forget(&mut self, node: &str, place: (&str, &str), character: &str) {
        let name = name(place, character);
        self.held.remove(node);
        // Another player's is its own to forget.
        let Some(memory) = self.opened(&name).memory.take() else { return };
        memory.delete();
        // The other nodes holding it open it again, empty.
        let Some(open) = self.open.remove(&name) else { return };
        for task in open.waiting {
            if let Task::Recall { ticket, message, .. } = task {
                answer(&mut self.recalls, ticket, &message, Vec::new());
            }
        }
    }

    fn recall(&mut self, node: &str, said: &[String]) -> Option<Ticket> {
        let name = self.held.get(node)?.clone();
        let message = said.last()?.clone();
        self.last += 1;
        let ticket = self.last;
        self.recalls.insert(ticket, None);
        let now = (self.now)();
        let by_meaning = self.meaning;
        self.opened(&name);
        let open = self.open.get_mut(&name)?;
        open.waiting.push_back(Task::Recall {
            ticket,
            message,
            previous: said.len().checked_sub(2).map(|i| said[i].clone()),
            in_view: said.to_vec(),
            until: now + WAIT_MS,
        });
        if !by_meaning || open.by_words || open.memory.is_none() {
            open.by_words(&mut self.recalls, now);
        }
        Some(ticket)
    }

    fn recalled(&mut self, ticket: Ticket) -> Option<Option<Recalled>> {
        match self.recalls.get(&ticket) {
            Some(None) => None,
            _ => Some(self.recalls.remove(&ticket).flatten()),
        }
    }

    fn unrecall(&mut self, ticket: Ticket) {
        self.recalls.remove(&ticket);
    }

    fn keep(&mut self, node: &str, said: &str, reply: &str) {
        let Some(open) = self.held.get(node).and_then(|name| self.open.get_mut(name)) else { return };
        if open.memory.is_none() {
            return;
        }
        open.waiting.push_back(Task::Keep { said: said.to_owned(), reply: reply.to_owned() });
        if !self.meaning || open.by_words {
            open.by_words(&mut self.recalls, (self.now)());
        }
    }
}
