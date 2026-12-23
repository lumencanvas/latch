//! Text in: the tokenizer, text classification (pipelines/text-classification.js) and feature
//! extraction (pipelines/feature-extraction.js).
//!
//! transformers.js tokenizes with `@huggingface/tokenizers`, a port of Hugging Face's Rust
//! `tokenizers`; this is that library, on the same `tokenizer.json`.

use crate::hub::Fetch;
use crate::onnx::{Graph, Tensorish};
use crate::table::Dtype;
use latch_value::{Map, Value};
use serde_json::Value as Json;
use std::sync::Arc;
use tokenizers::Tokenizer;

/// A model's tokenizer as transformers.js calls it with `truncation: true`: cut at the config's
/// `model_max_length` (none past 1e30, transformers' "no limit").
pub fn tokenizer(fetch: &mut Fetch<'_>) -> Result<Tokenizer, String> {
    let path = fetch.file("tokenizer.json")?;
    let config = fetch.json("tokenizer_config.json").unwrap_or(Json::Null);
    let mut t = Tokenizer::from_file(&path).map_err(|e| format!("Couldn't read the tokenizer: {e}"))?;
    if let Some(max) = config["model_max_length"].as_f64().filter(|m| *m > 0.0 && *m < 1e30) {
        let params = tokenizers::TruncationParams { max_length: max as usize, ..Default::default() };
        t.with_truncation(Some(params)).map_err(|e| format!("Couldn't set the tokenizer's truncation: {e}"))?;
    }
    Ok(t)
}

/// `tokenizer(text)` with the special tokens: the inputs a model takes, by name (`input_ids`,
/// `attention_mask`, `token_type_ids`), one row.
pub fn encode(tokenizer: &Tokenizer, text: &str) -> Result<Vec<(&'static str, Tensorish)>, String> {
    let e = tokenizer.encode(text, true).map_err(|e| format!("Couldn't tokenize: {e}"))?;
    let row = |v: &[u32]| v.iter().map(|&x| i64::from(x)).collect::<Vec<i64>>();
    let n = e.get_ids().len();
    Ok(vec![
        ("input_ids", Tensorish::i64(&[1, n], row(e.get_ids()))),
        ("attention_mask", Tensorish::i64(&[1, n], row(e.get_attention_mask()))),
        ("token_type_ids", Tensorish::i64(&[1, n], row(e.get_type_ids()))),
    ])
}

/// The tokenizer's inputs the graph takes (transformers.js passes only those).
pub fn feed<'a>(graph: &Graph, inputs: &'a [(&'static str, Tensorish)]) -> Vec<(&'a str, &'a Tensorish)> {
    let wanted = graph.inputs();
    inputs.iter().filter(|(n, _)| wanted.iter().any(|w| w == n)).map(|(n, t)| (*n, t)).collect()
}

/// `softmax(arr)` (utils/maths.js) over a `Float32Array`: the exponentials kept as floats, their
/// sum a double, each share stored as a float.
pub fn softmax(logits: &[f32]) -> Vec<f32> {
    let max = logits.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    let exps: Vec<f32> = logits.iter().map(|&x| latch_value::math::exp(f64::from(x) - f64::from(max)) as f32).collect();
    let sum: f64 = exps.iter().map(|&x| f64::from(x)).sum();
    exps.iter().map(|&x| (f64::from(x) / sum) as f32).collect()
}

/// `1 / (1 + exp(-x))` as `Tensor.sigmoid` stores it.
fn sigmoid(x: f32) -> f32 {
    (1.0 / (1.0 + latch_value::math::exp(-f64::from(x)))) as f32
}

/// The best of `scores` (ONNX's TopK with k 1, and `max()` in utils/maths.js: the first of
/// equals).
pub(crate) fn top(scores: &[f32]) -> Option<(usize, f32)> {
    scores.iter().copied().enumerate().fold(None, |best, (i, s)| match best {
        Some((_, b)) if b >= s => best,
        _ => Some((i, s)),
    })
}

/// Text classification: the model and its labels.
pub struct Classify {
    tokenizer: Tokenizer,
    model: Graph,
    labels: Json,
    multi_label: bool,
}

impl Classify {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Classify, String> {
        let config = fetch.json("config.json")?;
        let tokenizer = tokenizer(fetch)?;
        let graph = fetch.onnx(&config, "model", "model", dtype.of("model"))?;
        Ok(Classify {
            tokenizer,
            model: Graph::file(&graph)?,
            labels: config["id2label"].clone(),
            multi_label: config["problem_type"] == "multi_label_classification",
        })
    }

    /// `pipe(text)` with `top_k` 1: `[{ label, score }]`.
    pub fn classify(&mut self, text: &str) -> Result<Value, String> {
        let inputs = encode(&self.tokenizer, text)?;
        let fed = feed(&self.model, &inputs);
        let (_, logits) = Graph::output(self.model.run(&fed)?, "logits")?.floats("logits")?;
        let scores = if self.multi_label { logits.iter().map(|&x| sigmoid(x)).collect() } else { softmax(&logits) };
        let Some((i, score)) = top(&scores) else { return Ok(Value::Array(Arc::new(Vec::new()))) };
        let label = self.labels[i.to_string()].as_str().map_or_else(|| format!("LABEL_{i}"), str::to_owned);
        let mut m = Map::new();
        m.insert("label".into(), Value::Str(label));
        m.insert("score".into(), Value::Num(f64::from(score)));
        Ok(Value::Array(Arc::new(vec![Value::Object(Arc::new(m))])))
    }
}

/// Feature extraction as the worker asks for it: `pipe(text, { pooling: 'mean', normalize: true })`,
/// one sentence's embedding.
pub struct Embed {
    tokenizer: Tokenizer,
    model: Graph,
}

impl Embed {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Embed, String> {
        let config = fetch.json("config.json")?;
        let tokenizer = tokenizer(fetch)?;
        let graph = fetch.onnx(&config, "model", "model", dtype.of("model"))?;
        Ok(Embed { tokenizer, model: Graph::file(&graph)? })
    }

    /// The embedding as numbers (`Array.from(output.data)`).
    pub fn embed(&mut self, text: &str) -> Result<Value, String> {
        let inputs = encode(&self.tokenizer, text)?;
        let fed = feed(&self.model, &inputs);
        let mask = match inputs.iter().find(|(n, _)| *n == "attention_mask") {
            Some((_, Tensorish { data: crate::onnx::Data::I64(m), .. })) => m.clone(),
            _ => return Err("The tokenizer gave no attention mask".into()),
        };
        let mut outputs = self.model.run(&fed)?;
        // `outputs.last_hidden_state ?? outputs.logits ?? outputs.token_embeddings`.
        let name = ["last_hidden_state", "logits", "token_embeddings"]
            .into_iter()
            .find(|n| outputs.iter().any(|(k, _)| k == n))
            .ok_or("The model gave no hidden state")?;
        let (dims, hidden) = Graph::output(std::mem::take(&mut outputs), name)?.floats(name)?;
        let [1, seq, dim] = dims[..] else { return Err(format!("The hidden state is {dims:?}, not [1, n, d]")) };
        let pooled = mean_pooling(&hidden, &mask, seq as usize, dim as usize);
        Ok(Value::Array(Arc::new(normalize(pooled).into_iter().map(|v| Value::Num(f64::from(v))).collect())))
    }
}

/// `mean_pooling(last_hidden_state, attention_mask)` (utils/tensor.js) for one row: each
/// dimension's masked sum and count in doubles, the average stored as a float.
fn mean_pooling(hidden: &[f32], mask: &[i64], seq: usize, dim: usize) -> Vec<f32> {
    (0..dim)
        .map(|k| {
            let (mut sum, mut count) = (0.0f64, 0.0f64);
            for j in 0..seq {
                let attn = mask[j] as f64;
                count += attn;
                sum += f64::from(hidden[j * dim + k]) * attn;
            }
            (sum / count) as f32
        })
        .collect()
}

/// `Tensor.normalize(2, -1)` for one row: the norm summed in a `Float32Array` (each step's double
/// stored as a float), its root `** (1 / 2)`, and each value divided by it as a float.
fn normalize(mut row: Vec<f32>) -> Vec<f32> {
    let mut sum = 0f32;
    for &v in &row {
        sum = (f64::from(sum) + latch_value::number::js_pow(f64::from(v), 2.0)) as f32;
    }
    let norm = latch_value::number::js_pow(f64::from(sum), 0.5) as f32;
    for v in &mut row {
        *v = (f64::from(*v) / f64::from(norm)) as f32;
    }
    row
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn softmax_and_top_are_transformers_js_s() {
        let s = softmax(&[-4.327_989, 4.680_975]);
        assert!((f64::from(s[1]) - 0.999_877).abs() < 1e-6, "{s:?}");
        assert_eq!(top(&[0.2, 0.5, 0.5]), Some((1, 0.5)));
        assert_eq!(top(&[]), None);
    }

    #[test]
    fn mean_pooling_skips_masked_tokens_and_normalize_makes_a_unit_vector() {
        // Two tokens of three dimensions, the second masked out.
        let pooled = mean_pooling(&[3.0, 0.0, 4.0, 9.0, 9.0, 9.0], &[1, 0], 2, 3);
        assert_eq!(pooled, vec![3.0, 0.0, 4.0]);
        assert_eq!(normalize(pooled), vec![0.6, 0.0, 0.8]);
    }
}
