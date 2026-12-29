//! One character's memory: what `@hackbuild/memory` 0.1.4 does for characterMemory.ts, on the index
//! its wasm is built from (`hackbuild-memory`). Notes are its items, so a file of them reads as the
//! library's own export does.

use crate::table::Table;
use hackbuild_memory::index::{Index, Item, Params};
use hackbuild_memory::text::tokenize;
use indexmap::IndexMap;
use latch_core::host::Recalled;
use latch_value::jsstr::to_lower;
use latch_value::number::{is_js_space, js_trim};
use regress::Regex;
use serde_json::{Map, Value as Json, json};
use std::collections::HashSet;
use std::path::Path;
use std::sync::LazyLock;

const HOUR: f64 = 3_600_000.0;
/// `RECALL_NOTE`.
const RECALL_NOTE: &str = "Lines that start with [memory] under a user message are notes you kept from earlier talks. Use them when they fit; never quote them as the person's words.";
/// Everything LATCH keeps is an episode, in the one scope the library starts with.
const EPISODE: (u8, &str) = (0, "episode");
const SELF: (u32, &str) = (0, "self");
/// An index takes any vector the model makes; it compares those of one length.
const ANY_LENGTH: usize = 0;

/// `MemoryItem`, of what LATCH sets.
#[derive(Debug, Clone, PartialEq)]
struct Note {
    text: String,
    /// What the person said in it, as said.
    said: String,
    created: f64,
    last_used: f64,
    importance: f64,
    uses: f64,
    weight: f64,
}

impl Note {
    fn read(row: &Json) -> Option<Note> {
        let n = |key: &str, default: f64| row.get(key).and_then(Json::as_f64).unwrap_or(default);
        let created = n("created", 0.0);
        Some(Note {
            text: row.get("text")?.as_str()?.to_owned(),
            said: row.pointer("/meta/said").and_then(Json::as_str).unwrap_or("").to_owned(),
            created,
            last_used: n("lastUsed", created),
            importance: n("importance", 0.4),
            uses: n("uses", 0.0),
            weight: n("weight", 1.0),
        })
    }

    fn row(&self, id: u32) -> Json {
        json!({
            "id": id, "text": self.text, "kind": EPISODE.1, "scope": SELF.1,
            "created": self.created, "lastUsed": self.last_used, "importance": self.importance,
            "arousal": 0, "valence": 0, "novelty": 0, "uses": self.uses, "weight": self.weight,
            "meta": { "said": self.said },
        })
    }

    /// `coreItem`.
    fn indexed(&self, id: u32, vector: Option<Vec<f32>>) -> Item {
        let mut item = Item::new(id, SELF.0, EPISODE.0, self.created / HOUR, &self.text);
        item.last_used = self.last_used / HOUR;
        item.importance = self.importance;
        item.uses = self.uses;
        item.weight = self.weight;
        if let Some(v) = vector {
            item.set_vector(v);
        }
        item
    }
}

/// The files it's kept in.
struct Files {
    notes: Table,
    /// Each note as the embedding model reads it, the numbers in base64 as they are in memory.
    meanings: Table,
}

pub struct Memory {
    notes: IndexMap<u32, Note>,
    index: Index,
    next: u32,
    files: Option<Files>,
}

/// The row that says which id is next: an id is never used twice.
const NEXT: &str = "next";

impl Memory {
    /// The memory kept as `<name>.json` in `folder`; without one, a new one that isn't kept.
    pub fn open(at: Option<(&Path, &str)>) -> Memory {
        let mut m = Memory { notes: IndexMap::new(), index: Index::new(ANY_LENGTH), next: 1, files: None };
        let Some((folder, name)) = at else { return m };
        let (notes, rows) = Table::open(folder.join(format!("{name}.json")));
        let (meanings, vectors) = Table::open(folder.join(format!("{name}.meanings.json")));
        m.next = rows.get(NEXT).and_then(Json::as_u64).map_or(1, |n| n as u32);
        m.load(&rows, &vectors);
        m.files = Some(Files { notes, meanings });
        m
    }

    fn load(&mut self, rows: &Map<String, Json>, vectors: &Map<String, Json>) {
        for (id, row) in rows {
            let (Ok(id), Some(note)) = (id.parse::<u32>(), Note::read(row)) else { continue };
            self.next = self.next.max(id + 1);
            let vector = vectors.get(&id.to_string()).and_then(Json::as_str).and_then(floats);
            self.index.upsert(note.indexed(id, vector));
            self.notes.insert(id, note);
        }
    }

    /// It and its files, gone.
    pub fn delete(self) {
        if let Some(files) = self.files {
            files.notes.delete();
            files.meanings.delete();
        }
    }

    /// The first note whose meaning isn't known, and its text.
    pub fn unread(&self) -> Option<(u32, &str)> {
        let id = self.index.items.iter().find(|i| i.vector.is_none())?.id;
        Some((id, &self.notes.get(&id)?.text))
    }

    /// Note `id` means `vector`.
    pub fn understood(&mut self, id: u32, vector: Vec<f32>) {
        let Some(at) = self.index.position(id) else { return };
        if let Some(files) = &mut self.files {
            files.meanings.set(id.to_string(), Some(base64(&vector).into()));
        }
        self.index.items[at].set_vector(vector);
    }

    fn save(&mut self, id: u32) {
        let row = self.notes.get(&id).map(|n| n.row(id));
        if let Some(files) = &mut self.files {
            files.notes.set(id.to_string(), row);
        }
    }

    /// `addExchange`, of a note [`note`] made: a new one, or what's there made stronger by saying it
    /// again. Then the ones used longest ago go, past `most`.
    pub fn keep(&mut self, said: &str, text: String, meaning: Option<Vec<f32>>, now: f64, most: usize) {
        let hour = now / HOUR;
        let twin = self.index.find_dup(&text, meaning.as_deref(), EPISODE.0, SELF.0, hour, 60_000.0 / HOUR, 0.93);
        if let Some(id) = twin
            && let Some(note) = self.notes.get_mut(&id)
        {
            note.uses += 1.0;
            note.last_used = note.last_used.max(now);
            let vector = self.index.position(id).and_then(|i| self.index.items[i].vector.clone());
            self.index.upsert(note.indexed(id, vector));
            self.save(id);
            return;
        }
        let id = self.next;
        self.next += 1;
        let note = Note {
            text,
            said: js_trim(said).to_owned(),
            created: now,
            last_used: now,
            importance: 0.4,
            uses: 0.0,
            weight: 1.0,
        };
        self.index.upsert(note.indexed(id, None));
        self.notes.insert(id, note);
        self.save(id);
        if let Some(files) = &mut self.files {
            files.notes.set(NEXT, Some(self.next.into()));
        }
        if let Some(vector) = meaning {
            self.understood(id, vector);
        }
        self.forget_oldest(most);
    }

    fn forget_oldest(&mut self, most: usize) {
        if self.notes.len() <= most {
            return;
        }
        let mut by_use: Vec<(f64, u32)> = self.notes.iter().map(|(id, n)| (n.last_used, *id)).collect();
        by_use.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        for (_, id) in &by_use[..self.notes.len() - most] {
            self.notes.shift_remove(id);
            self.index.remove(*id);
            self.save(*id);
            if let Some(files) = &mut self.files {
                files.meanings.set(id.to_string(), None);
            }
        }
    }

    /// `recall(message, { k: 6, previous, skipSaid })` of `query`, then `select`: up to three notes,
    /// none of what was said in the conversation in view. What it finds, it remembers better.
    pub fn recall(&mut self, query: &str, meaning: Option<&[f32]>, in_view: &[String], now: f64) -> Vec<String> {
        const CANDIDATES: usize = 18;
        const FOUND: usize = 6;
        let p =
            Params { now: now / HOUR, cand: CANDIDATES, k: CANDIDATES * 2, scopes: vec![SELF.0], ..Params::default() };
        let in_view: HashSet<&str> = in_view.iter().map(|s| js_trim(s)).collect();
        let hits: Vec<u32> = self
            .index
            .recall(query, meaning, &p)
            .iter()
            .map(|h| h.id)
            .filter(|id| self.notes.get(id).is_some_and(|n| !in_view.contains(js_trim(&n.said))))
            .take(FOUND)
            .collect();
        for id in &hits {
            if self.index.touch(*id, now / HOUR)
                && let (Some(i), Some(note)) = (self.index.position(*id), self.notes.get_mut(id))
            {
                let item = &self.index.items[i];
                (note.last_used, note.uses, note.weight) = (item.last_used * HOUR, item.uses, item.weight);
                self.save(*id);
            }
        }
        select(hits.iter().map(|id| self.notes[id].text.as_str()))
    }
}

/// `exchangeNote`: what's kept of an exchange; nothing when the person said under three words that mean
/// something.
pub fn note(said: &str, reply: &str) -> Option<String> {
    let said = js_trim(said);
    if tokenize(said).len() < 3 {
        return None;
    }
    let reply = words(js_trim(reply));
    let units: Vec<u16> = reply.encode_utf16().collect();
    let short = if units.len() > 160 {
        let cut = String::from_utf16_lossy(&units[..160]);
        // Back to the last whole word, unless it's all one.
        let end = cut.char_indices().rev().find(|(_, c)| is_js_space(*c)).map_or(cut.len(), |(i, _)| i);
        format!("{}...", &cut[..end])
    } else {
        reply
    };
    Some(if short.is_empty() {
        format!("They said: \"{said}\"")
    } else {
        format!("They said: \"{said}\" I answered: \"{short}\"")
    })
}

/// `replace(/\s+/g, ' ')`.
fn words(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut space = false;
    for c in s.chars() {
        if !is_js_space(c) {
            out.push(c);
        } else if !space {
            out.push(' ');
        }
        space = is_js_space(c);
    }
    out
}

/// `expandQuery`: what was said before goes in front of something short, so "and the other one?" finds.
pub fn query(message: &str, previous: Option<&str>) -> String {
    match previous.filter(|p| !p.is_empty() && js_trim(message).encode_utf16().count() < 45) {
        Some(previous) => format!("{previous} {message}"),
        None => message.to_owned(),
    }
}

/// `withRecall`, and what the system prompt says of it.
pub fn under(message: &str, lines: Vec<String>) -> Recalled {
    let mut sent = message.to_owned();
    for line in &lines {
        sent.push_str("\n[memory] ");
        sent.push_str(&one_line(line));
    }
    Recalled { lines, sent, note: RECALL_NOTE.into() }
}

/// `replace(/\s*\n\s*/g, ' ')`.
fn one_line(s: &str) -> String {
    static BREAK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s*\n\s*").expect("a pattern"));
    let (mut out, mut from) = (String::with_capacity(s.len()), 0);
    for m in BREAK.find_iter(s) {
        out.push_str(&s[from..m.start()]);
        out.push(' ');
        from = m.end();
    }
    out + &s[from..]
}

/// `select(hits, { perSection: 3 })`: at most three, none that says much the same as one already
/// chosen, and at most 1,800 characters in all.
fn select<'a>(texts: impl Iterator<Item = &'a str>) -> Vec<String> {
    const MOST: usize = 1800;
    let (mut out, mut length) = (Vec::<String>::new(), 0);
    for text in texts {
        if out.len() == 3 || length >= MOST {
            break;
        }
        if out.iter().any(|o| alike(o, text) >= 0.55) {
            continue;
        }
        let units: Vec<u16> = text.encode_utf16().collect();
        let mut chosen = text.to_owned();
        if length + units.len() > MOST {
            let room = MOST - length;
            let cut = &units[..room];
            let space = cut.iter().rposition(|u| *u == u16::from(b' ')).filter(|at| at * 2 > room);
            chosen = String::from_utf16_lossy(&cut[..space.unwrap_or(room)]).trim_end_matches(is_js_space).to_owned();
            if chosen.is_empty() {
                break;
            }
        }
        length += chosen.encode_utf16().count();
        out.push(chosen);
    }
    out
}

/// `jaccard`: how much of the words of two texts are the same ones, 0 to 1.
fn alike(a: &str, b: &str) -> f64 {
    static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::with_flags(r"[\p{L}\p{N}]+", "u").expect("a pattern"));
    let words = |s: &str| -> HashSet<String> {
        let s = to_lower(s);
        WORD.find_iter(&s).map(|m| s[m.range()].to_owned()).collect()
    };
    let (a, b) = (words(a), words(b));
    if a.is_empty() && b.is_empty() {
        return 1.0;
    }
    let both = a.intersection(&b).count() as f64;
    both / (a.len() as f64 + b.len() as f64 - both)
}

fn base64(vector: &[f32]) -> String {
    latch_value::base64::encode(&vector.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>())
}

fn floats(text: &str) -> Option<Vec<f32>> {
    let bytes = latch_value::base64::decode(text)?;
    Some(bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn past_the_most_the_one_used_longest_ago_goes() {
        let mut m = Memory::open(None);
        for (i, said) in
            ["old trains in the mountains", "small boats on the river", "red kites over the hill"].iter().enumerate()
        {
            m.keep(said, note(said, "").unwrap(), None, i as f64 * HOUR, 3);
        }
        // Brought back, the first is the newest used.
        assert_eq!(m.recall("trains", None, &[], 3.0 * HOUR).len(), 1);
        m.keep("paper lanterns by the lake", note("paper lanterns by the lake", "").unwrap(), None, 4.0 * HOUR, 3);
        let mut found = |of: &str| m.recall(of, None, &[], 5.0 * HOUR).len();
        assert_eq!(["trains", "boats", "kites", "lanterns"].map(&mut found), [1, 0, 1, 1]);
    }
}
