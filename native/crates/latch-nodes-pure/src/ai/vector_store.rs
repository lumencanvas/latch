//! `src/renderer/services/ai/VectorStore.ts`: what Retrieve and Vector Memory use of it.

use indexmap::IndexMap;
use latch_value::Value;
use latch_value::number::to_number;

/// `cosineSimilarity(a, b)`: 0 for a length mismatch, an empty vector or a zero magnitude. The
/// elements are whatever the arrays hold, multiplied as JavaScript does (`ToNumber`), so a stray
/// `undefined` or word makes it NaN.
pub fn cosine_similarity(a: &[Value], b: &[Value]) -> f64 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let (mut dot, mut norm_a, mut norm_b) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) {
        let (x, y) = (to_number(x), to_number(y));
        dot += x * y;
        norm_a += x * x;
        norm_b += y * y;
    }
    if norm_a == 0.0 || norm_b == 0.0 {
        return 0.0;
    }
    dot / (norm_a.sqrt() * norm_b.sqrt())
}

/// A stored record: its vector (a copy of the array added) and its text (`metadata.text`).
pub struct Record {
    pub id: String,
    pub vector: Vec<Value>,
    pub text: String,
}

/// `VectorStore<{ text: string }>`: records by id in insertion order (a `Map`), all of one
/// dimension, set by the first.
#[derive(Default)]
pub struct VectorStore {
    records: IndexMap<String, Record>,
    dim: Option<usize>,
}

impl VectorStore {
    pub fn size(&self) -> usize {
        self.records.len()
    }

    /// `add(id, vector, { text })`: what it throws for an empty vector or one of another
    /// dimension. An id already there keeps its place (`Map.set`).
    pub fn add(&mut self, id: &str, vector: &[Value], text: &str) -> Result<(), String> {
        if vector.is_empty() {
            return Err("VectorStore: cannot add an empty vector".into());
        }
        match self.dim {
            None => self.dim = Some(vector.len()),
            Some(d) if d != vector.len() => {
                return Err(format!("VectorStore: dimension mismatch (expected {d}, got {})", vector.len()));
            }
            Some(_) => {}
        }
        let record = Record { id: id.to_owned(), vector: vector.to_vec(), text: text.to_owned() };
        self.records.insert(id.to_owned(), record);
        Ok(())
    }

    /// `remove(id)`: the dimension is forgotten once the store is empty.
    pub fn remove(&mut self, id: &str) -> bool {
        let removed = self.records.shift_remove(id).is_some();
        if removed && self.records.is_empty() {
            self.dim = None;
        }
        removed
    }

    pub fn clear(&mut self) {
        self.records.clear();
        self.dim = None;
    }

    /// `toJSON()`: the records in order.
    pub fn records(&self) -> impl Iterator<Item = &Record> {
        self.records.values()
    }
}
