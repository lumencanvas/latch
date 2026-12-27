//! `packages/engine-ts/src/executors/rag.ts`: Retrieve and Vector Memory.

use super::vector_store::{VectorStore, cosine_similarity};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, number_to_string, to_number};
use latch_value::object::get;
use latch_value::sort::sort_by;
use latch_value::{Map, Value};

/// `retrieveExecutor`: the corpus ranked by cosine similarity to the query, the top K.
#[derive(Default)]
pub struct Retrieve;

impl Node for Retrieve {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        // `Math.max(1, Math.floor((ctx.controls.get('topK') as number) ?? 3))`.
        let top_k = js_max(1.0, to_number(&ctx.control_or("topK", Value::Num(3.0))).floor());
        let (Value::Array(corpus), Value::Array(query)) = (ctx.input("corpus"), ctx.input("query")) else {
            return Ok(empty());
        };
        if query.is_empty() {
            return Ok(empty());
        }

        // `{ id: doc?.id ?? String(i), score, text }` for each document.
        let mut matches: Vec<(Value, f64, String)> = corpus
            .iter()
            .enumerate()
            .map(|(i, doc)| {
                let id = get(doc, "id").into_owned();
                let id = if id.is_nullish() { Value::Str(i.to_string()) } else { id };
                let score = match get(doc, "vector").as_ref() {
                    Value::Array(vector) => cosine_similarity(query, vector),
                    _ => 0.0,
                };
                let text = match get(doc, "text").as_ref() {
                    Value::Str(s) => s.clone(),
                    _ => String::new(),
                };
                (id, score, text)
            })
            .collect();
        // `.sort((a, b) => b.score - a.score)`: V8's sort, so NaN scores land where they do there.
        sort_by(&mut matches, |a, b| b.1 - a.1);
        // `.slice(0, topK)`: NaN takes none.
        let keep = if top_k.is_nan() { 0 } else { (top_k.min(matches.len() as f64)) as usize };
        matches.truncate(keep);

        let context = matches.iter().map(|m| m.2.as_str()).filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n");
        let best = matches.first().map(|m| m.2.clone()).unwrap_or_default();
        let matches = matches
            .into_iter()
            .map(|(id, score, text)| {
                Value::object(Map::from_iter([
                    ("id".to_owned(), id),
                    ("score".to_owned(), Value::Num(score)),
                    ("text".to_owned(), Value::Str(text)),
                ]))
            })
            .collect();
        Ok(outputs([
            ("matches", Value::array(matches)),
            ("context", Value::Str(context)),
            ("bestText", Value::Str(best)),
        ]))
    }
}

fn empty() -> Outputs {
    outputs([
        ("matches", Value::array(Vec::new())),
        ("context", Value::Str(String::new())),
        ("bestText", Value::Str(String::new())),
    ])
}

/// `vectorMemoryExecutor`: a corpus built up a vector at a time, on Add's rising edge; Clear's
/// empties it. Max Size above 0 keeps only the newest. The corpus output is the same array from
/// frame to frame until it changes.
pub struct VectorMemory {
    store: VectorStore,
    /// Insertion order of ids, for oldest-first eviction.
    order: std::collections::VecDeque<String>,
    seq: u64,
    prev_add: bool,
    prev_clear: bool,
    snapshot: Value,
}

impl Default for VectorMemory {
    fn default() -> Self {
        VectorMemory {
            store: VectorStore::default(),
            order: Default::default(),
            seq: 0,
            prev_add: false,
            prev_clear: false,
            snapshot: Value::array(Vec::new()),
        }
    }
}

impl Node for VectorMemory {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let add = ctx.input("add").truthy();
        let clear = ctx.input("clear").truthy();
        let mut mutated = false;

        if clear && !self.prev_clear {
            self.store.clear();
            self.order.clear();
            self.seq = 0;
            mutated = true;
        }
        self.prev_clear = clear;

        if add
            && !self.prev_add
            && let Value::Array(vector) = ctx.input("vector")
            && !vector.is_empty()
        {
            let text = match ctx.input("text") {
                Value::Str(s) => s.clone(),
                Value::Num(n) => number_to_string(*n),
                _ => String::new(),
            };
            let id = format!("{}#{}", ctx.node_id, self.seq);
            // An empty vector or another dimension throws, and the store stays as it was.
            if self.store.add(&id, vector, &text).is_ok() {
                self.seq += 1;
                self.order.push_back(id);
                mutated = true;
                // `Math.floor((ctx.controls.get('maxSize') as number) ?? 0)`.
                let max = to_number(&ctx.control_or("maxSize", Value::Num(0.0))).floor();
                if max > 0.0 {
                    while self.order.len() as f64 > max {
                        if let Some(oldest) = self.order.pop_front() {
                            self.store.remove(&oldest);
                        }
                    }
                }
            }
        }
        self.prev_add = add;

        if mutated {
            let corpus = self
                .store
                .records()
                .map(|r| {
                    Value::object(Map::from_iter([
                        ("id".to_owned(), Value::Str(r.id.clone())),
                        ("vector".to_owned(), Value::array(r.vector.clone())),
                        ("text".to_owned(), Value::Str(r.text.clone())),
                    ]))
                })
                .collect();
            self.snapshot = Value::array(corpus);
        }
        Ok(outputs([("corpus", self.snapshot.clone()), ("count", Value::Num(self.store.size() as f64))]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Retrieve>("retrieve"), Ported::new::<VectorMemory>("vector-memory")];
