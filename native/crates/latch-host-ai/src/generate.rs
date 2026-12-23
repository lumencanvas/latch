//! Text generation by a decoder-only model (transformers.js's `TextGenerationPipeline` and
//! `PreTrainedModel.generate`, models/modeling_utils.js): the prompt (a chat through the
//! tokenizer's template), one token a step with the key/value cache carried from step to step,
//! the logits processors the browser's generate applies, then greedy or top-k multinomial
//! sampling, until the length or an end token.
//!
//! Sampling draws from a random number, as the browser's `Math.random`: the same prompt answers
//! differently each time, here as there. With `do_sample` false it's greedy, and the same.

use crate::hub::Fetch;
use crate::onnx::{Graph, Tensorish};
use crate::table::{Dtype, Model};
use crate::text::{softmax, tokenizer};
use serde_json::Value as Json;
use tokenizers::Tokenizer;

/// `GenerationConfig`'s fields the browser's generate reads, at their defaults
/// (generation/configuration_utils.js).
fn defaults() -> Json {
    serde_json::json!({
        "max_length": 20, "max_new_tokens": null, "min_length": 0, "min_new_tokens": null,
        "do_sample": false, "num_beams": 1, "temperature": 1.0, "top_k": 50, "top_p": 1.0,
        "repetition_penalty": 1.0, "no_repeat_ngram_size": 0, "bad_words_ids": null,
        "forced_bos_token_id": null, "forced_eos_token_id": null, "suppress_tokens": null,
        "begin_suppress_tokens": null, "guidance_scale": null, "num_return_sequences": 1,
        "pad_token_id": null, "bos_token_id": null, "eos_token_id": null,
        "decoder_start_token_id": null
    })
}

/// `_prepare_generation_config`: the defaults, the model config's values for those keys (its
/// `decoder`, `generator` and `text_config` merged in), all of `generation_config.json`, then the
/// call's options for those keys.
fn generation_config(config: &Json, generation: &Json, kwargs: &Json) -> Json {
    let mut out = defaults();
    let keys: Vec<String> = out.as_object().map(|m| m.keys().cloned().collect()).unwrap_or_default();
    let mut merged = config.as_object().cloned().unwrap_or_default();
    for key in ["decoder", "generator", "text_config"] {
        if let Some(Json::Object(m)) = config.get(key) {
            merged.extend(m.clone());
        }
    }
    let o = out.as_object_mut().expect("an object");
    for k in &keys {
        if let Some(v) = merged.get(k) {
            o.insert(k.clone(), v.clone());
        }
    }
    if let Some(m) = generation.as_object() {
        o.extend(m.clone());
    }
    for k in &keys {
        if let Some(v) = kwargs.get(k) {
            o.insert(k.clone(), v.clone());
        }
    }
    out
}

fn ids_of(v: &Json) -> Vec<i64> {
    match v {
        Json::Array(a) => a.iter().filter_map(Json::as_i64).collect(),
        Json::Number(n) => n.as_i64().into_iter().collect(),
        _ => Vec::new(),
    }
}

/// `Math.random`'s stand-in: SplitMix64, seeded from the clock.
struct Random(u64);

impl Random {
    fn new() -> Random {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
        Random(t ^ 0x9E37_79B9_7F4A_7C15)
    }
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        (z >> 11) as f64 / (1u64 << 53) as f64
    }
}

/// The processors `_get_logits_processor` builds, applied in its order to the last position's
/// logits, given every id so far.
struct Processors {
    repetition_penalty: Option<f32>,
    no_repeat_ngram: usize,
    min_length: Option<usize>,
    min_new_tokens: Option<(usize, usize)>,
    forced_bos: Option<i64>,
    forced_eos: Option<(usize, i64)>,
    suppress: Vec<i64>,
    begin_suppress: Option<(Vec<i64>, usize)>,
    eos: Vec<i64>,
    temperature: Option<f64>,
}

impl Processors {
    fn new(g: &Json, prompt_len: usize, do_sample: bool) -> Result<Processors, String> {
        let num = |k: &str| g[k].as_f64();
        let eos = ids_of(&g["eos_token_id"]);
        if !g["bad_words_ids"].is_null() {
            return Err("bad_words_ids isn't in the native generate yet".into());
        }
        if num("guidance_scale").is_some_and(|s| s > 1.0) {
            return Err("guidance_scale isn't in the native generate yet".into());
        }
        let forced_bos = g["forced_bos_token_id"].as_i64();
        Ok(Processors {
            repetition_penalty: num("repetition_penalty").filter(|p| *p != 1.0).map(|p| p as f32),
            no_repeat_ngram: num("no_repeat_ngram_size").filter(|n| *n > 0.0).map_or(0, |n| n as usize),
            min_length: num("min_length").filter(|m| *m > 0.0 && !eos.is_empty()).map(|m| m as usize),
            min_new_tokens: num("min_new_tokens")
                .filter(|m| *m > 0.0 && !eos.is_empty())
                .map(|m| (prompt_len, m as usize)),
            forced_bos,
            forced_eos: g["forced_eos_token_id"].as_i64().map(|t| (num("max_length").unwrap_or(20.0) as usize, t)),
            suppress: ids_of(&g["suppress_tokens"]),
            begin_suppress: (!g["begin_suppress_tokens"].is_null()).then(|| {
                let begin = if prompt_len > 1 || forced_bos.is_none() { prompt_len } else { prompt_len + 1 };
                (ids_of(&g["begin_suppress_tokens"]), begin)
            }),
            eos,
            temperature: if do_sample { num("temperature").filter(|t| *t != 1.0) } else { None },
        })
    }

    fn apply(&self, ids: &[i64], logits: &mut [f32]) {
        if let Some(p) = self.repetition_penalty {
            let mut seen = std::collections::HashSet::new();
            for &id in ids {
                if seen.insert(id)
                    && let Some(l) = at(logits, id)
                {
                    *l = if *l < 0.0 { *l * p } else { *l / p };
                }
            }
        }
        if self.no_repeat_ngram > 0 && ids.len() + 1 >= self.no_repeat_ngram {
            let n = self.no_repeat_ngram;
            let prefix = &ids[ids.len() + 1 - n..];
            for w in ids.windows(n) {
                if w[..n - 1] == *prefix {
                    ban(logits, w[n - 1]);
                }
            }
        }
        if self.min_length.is_some_and(|m| ids.len() < m) {
            self.eos.iter().for_each(|&t| ban(logits, t));
        }
        if self.min_new_tokens.is_some_and(|(skip, m)| ids.len() - skip < m) {
            self.eos.iter().for_each(|&t| ban(logits, t));
        }
        if let Some(bos) = self.forced_bos
            && ids.len() == 1
        {
            force(logits, bos);
        }
        if let Some((max, eos)) = self.forced_eos
            && ids.len() + 1 == max
        {
            force(logits, eos);
        }
        self.suppress.iter().for_each(|&t| ban(logits, t));
        if let Some((tokens, begin)) = &self.begin_suppress
            && ids.len() == *begin
        {
            tokens.iter().for_each(|&t| ban(logits, t));
        }
        if let Some(t) = self.temperature {
            for l in logits.iter_mut() {
                *l = (f64::from(*l) / t) as f32;
            }
        }
    }
}

/// Token `t`'s logit, if the vocabulary has it.
fn at(logits: &mut [f32], t: i64) -> Option<&mut f32> {
    usize::try_from(t).ok().and_then(|t| logits.get_mut(t))
}

/// Token `t` made impossible (−∞).
fn ban(logits: &mut [f32], t: i64) {
    if let Some(l) = at(logits, t) {
        *l = f32::NEG_INFINITY;
    }
}

/// Every logit −∞ but `token`'s, made 0 (`ForcedBOSTokenLogitsProcessor`).
fn force(logits: &mut [f32], token: i64) {
    for l in logits.iter_mut() {
        *l = f32::NEG_INFINITY;
    }
    if let Some(l) = at(logits, token) {
        *l = 0.0;
    }
}

/// `GreedySampler` (the first highest) or `MultinomialSampler` (the top `k`, softmaxed, one drawn).
fn sample(logits: &[f32], do_sample: bool, top_k: usize, random: &mut Random) -> i64 {
    if !do_sample {
        let mut best = 0;
        for (i, &l) in logits.iter().enumerate() {
            if l > logits[best] {
                best = i;
            }
        }
        return best as i64;
    }
    let k = if top_k > 0 { top_k.min(logits.len()) } else { logits.len() };
    let mut order: Vec<usize> = (0..logits.len()).collect();
    // ONNX's TopK: largest first, the lower index first among equals.
    order.sort_by(|&a, &b| logits[b].total_cmp(&logits[a]).then(a.cmp(&b)));
    order.truncate(k);
    let values: Vec<f32> = order.iter().map(|&i| logits[i]).collect();
    let probabilities = softmax(&values);
    // `_weightedIndex`: a number below the sum, then the first whose running total passes it.
    let sum: f64 = probabilities.iter().map(|&p| f64::from(p)).sum();
    let mut r = random.next() * sum;
    for (i, &p) in probabilities.iter().enumerate() {
        r -= f64::from(p);
        if r <= 0.0 {
            return order[i] as i64;
        }
    }
    order[k - 1] as i64
}

/// `clean_up_tokenization` (@huggingface/tokenizers).
fn clean_up(text: &str) -> String {
    text.replace(" .", ".")
        .replace(" ?", "?")
        .replace(" !", "!")
        .replace(" ,", ",")
        .replace(" ' ", "'")
        .replace(" n't", "n't")
        .replace(" 'm", "'m")
        .replace(" 's", "'s")
        .replace(" 've", "'ve")
        .replace(" 're", "'re")
}

/// A decoder-only language model and its tokenizer.
pub struct Generator {
    tokenizer: Tokenizer,
    model: Graph,
    config: Json,
    generation: Json,
    tokenizer_config: Json,
    chat: bool,
    random: Random,
}

impl Generator {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype, entry: &Model) -> Result<Generator, String> {
        let config = fetch.json("config.json")?;
        let generation = fetch.json("generation_config.json").unwrap_or(Json::Null);
        let tokenizer = tokenizer(fetch)?;
        let tokenizer_config = fetch.json("tokenizer_config.json").unwrap_or(Json::Null);
        let graph = fetch.onnx(&config, "model", "model", dtype.of("model"))?;
        let chat = entry.prompt_format.as_deref() == Some("chat");
        Ok(Generator {
            tokenizer,
            model: Graph::file(&graph)?,
            config,
            generation,
            tokenizer_config,
            chat,
            random: Random::new(),
        })
    }

    /// The worker's `generateText(prompt, { maxLength, temperature })`: a chat model answers the
    /// prompt as a user's message (the assistant's reply); any other continues it (the prompt and
    /// what follows). Sampled, `max_new_tokens` 100 and temperature 0.7 unless given.
    pub fn generate_text(
        &mut self,
        prompt: &str,
        max_new: Option<f64>,
        temperature: Option<f64>,
    ) -> Result<String, String> {
        let kwargs = serde_json::json!({
            "max_new_tokens": max_new.unwrap_or(100.0),
            "temperature": temperature.unwrap_or(0.7),
            "do_sample": true,
        });
        let (text, add_special) = if self.chat {
            let messages = serde_json::json!([{ "role": "user", "content": prompt }]);
            (crate::chat::render(&self.tokenizer_config, &messages, true)?, false)
        } else {
            let t = &self.tokenizer_config;
            let add = t["add_bos_token"].as_bool() == Some(true) || t["add_eos_token"].as_bool() == Some(true);
            (prompt.to_owned(), add)
        };
        let encoded = self.tokenizer.encode(text, add_special).map_err(|e| format!("Couldn't tokenize: {e}"))?;
        let prompt_ids: Vec<i64> = encoded.get_ids().iter().map(|&i| i64::from(i)).collect();
        let ids = self.generate(&prompt_ids, &kwargs)?;
        let decoded = self.decode(&ids)?;
        if !self.chat {
            return Ok(decoded);
        }
        // The prompt's decoded length cut off the front, in UTF-16 units as `slice` counts.
        let prompt_len: usize =
            if prompt_ids.is_empty() { 0 } else { self.decode(&prompt_ids)?.encode_utf16().count() };
        let units: Vec<u16> = decoded.encode_utf16().collect();
        Ok(String::from_utf16_lossy(units.get(prompt_len..).unwrap_or(&[])))
    }

    fn decode(&self, ids: &[i64]) -> Result<String, String> {
        let ids: Vec<u32> = ids.iter().map(|&i| i as u32).collect();
        let text = self.tokenizer.decode(&ids, true).map_err(|e| format!("Couldn't decode: {e}"))?;
        let clean = self.tokenizer_config["clean_up_tokenization_spaces"].as_bool().unwrap_or(true);
        Ok(if clean { clean_up(&text) } else { text })
    }

    /// `generate({ input_ids, attention_mask, …kwargs })` for one prompt: every id, the prompt's
    /// first.
    fn generate(&mut self, prompt: &[i64], kwargs: &Json) -> Result<Vec<i64>, String> {
        let g = generation_config(&self.config, &self.generation, kwargs);
        let mut do_sample = g["do_sample"].as_bool().unwrap_or(false);
        if g["temperature"].as_f64() == Some(0.0) && do_sample {
            do_sample = false;
        }
        if g["num_beams"].as_f64().unwrap_or(1.0) > 1.0 && !do_sample {
            return Err("Beam search isn't in the native generate yet".into());
        }
        let max_length = match g["max_new_tokens"].as_f64() {
            Some(n) => prompt.len() + n as usize,
            None => g["max_length"].as_f64().unwrap_or(20.0) as usize,
        };
        let processors = Processors::new(&g, prompt.len(), do_sample)?;
        let top_k = g["top_k"].as_f64().unwrap_or(50.0).max(0.0) as usize;
        let eos = ids_of(&g["eos_token_id"]);
        let start_index = match self.config["model_type"].as_str() {
            Some("paligemma" | "gemma3_text" | "gemma3") => 1,
            _ => 0,
        };
        let inputs = self.model.input_specs();
        let has = |n: &str| inputs.iter().any(|i| i.name == n);
        let mut ids = prompt.to_vec();
        let mut past: Option<Vec<(String, Tensorish)>> = None;
        let mut step: Vec<i64> = prompt.to_vec();
        loop {
            let total = ids.len();
            let mut feed: Vec<(String, Tensorish)> = Vec::new();
            feed.push(("input_ids".into(), Tensorish::i64(&[1, step.len()], step.clone())));
            if has("attention_mask") {
                feed.push(("attention_mask".into(), Tensorish::i64(&[1, total], vec![1; total])));
            }
            if has("position_ids") {
                let all: Vec<i64> = (0..total as i64).map(|p| p + start_index).collect();
                let tail = all[total - step.len()..].to_vec();
                feed.push(("position_ids".into(), Tensorish::i64(&[1, step.len()], tail)));
            }
            if has("num_logits_to_keep") {
                feed.push(("num_logits_to_keep".into(), Tensorish::i64(&[], vec![1])));
            }
            if has("use_cache_branch") {
                feed.push(("use_cache_branch".into(), Tensorish::bool(&[1], vec![past.is_some()])));
            }
            match &past {
                Some(p) => feed.extend(p.iter().cloned()),
                None => {
                    for spec in inputs.iter().filter(|i| i.name.starts_with("past_")) {
                        feed.push((spec.name.clone(), spec.empty(1)?));
                    }
                }
            }
            let fed: Vec<(&str, &Tensorish)> =
                feed.iter().filter(|(n, _)| has(n)).map(|(n, t)| (n.as_str(), t)).collect();
            let outputs = self.model.run(&fed)?;
            let mut logits = None;
            let mut present = Vec::new();
            for (name, t) in outputs {
                if name == "logits" {
                    logits = Some(t);
                } else if name.starts_with("present") {
                    present.push((past_name(&name), t));
                }
            }
            let (shape, data) = logits.ok_or("The model has no logits")?.floats("logits")?;
            let vocab = *shape.last().ok_or("The model's logits have no shape")? as usize;
            let mut last = data[data.len() - vocab..].to_vec();
            processors.apply(&ids, &mut last);
            let token = sample(&last, do_sample, top_k, &mut self.random);
            ids.push(token);
            if ids.len() >= max_length || eos.contains(&token) {
                return Ok(ids);
            }
            past = Some(present);
            step = vec![token];
        }
    }
}

/// `getPastKeyValues`'s renaming of an output to the input it feeds next step.
fn past_name(name: &str) -> String {
    name.replace("present_ssm", "past_ssm")
        .replace("present_conv", "past_conv")
        .replace("present_recurrent", "past_recurrent")
        .replace("present_compressor", "past_compressor")
        .replace("present_indexer", "past_indexer")
        .replace("present", "past_key_values")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_generation_config_merges_as_the_browser_s() {
        let config = serde_json::json!({ "eos_token_id": 2, "hidden_size": 8, "text_config": { "bos_token_id": 1 } });
        let generation = serde_json::json!({ "max_length": 2048, "extra": true });
        let kwargs = serde_json::json!({ "max_new_tokens": 100, "temperature": 0.7, "unknown": 1 });
        let g = generation_config(&config, &generation, &kwargs);
        assert_eq!((g["eos_token_id"].as_i64(), g["bos_token_id"].as_i64()), (Some(2), Some(1)));
        assert!(g.get("hidden_size").is_none() && g.get("unknown").is_none());
        assert_eq!((g["max_length"].as_i64(), g["extra"].as_bool()), (Some(2048), Some(true)));
        assert_eq!((g["max_new_tokens"].as_i64(), g["temperature"].as_f64()), (Some(100), Some(0.7)));
    }

    #[test]
    fn processors_penalise_ban_and_warm() {
        let g = serde_json::json!({ "repetition_penalty": 2.0, "eos_token_id": 3, "min_length": 4,
            "no_repeat_ngram_size": 2, "suppress_tokens": [0], "temperature": 0.5 });
        let p = Processors::new(&generation_config(&Json::Null, &g, &Json::Null), 1, true).unwrap();
        let mut logits = vec![1.0, 2.0, -2.0, 5.0, 1.0];
        // ids 1 2 1: penalised 1 and 2; the 2-gram "1 2" bans 2 after 1; under 4 long, no eos.
        p.apply(&[1, 2, 1], &mut logits);
        assert_eq!(logits, vec![f32::NEG_INFINITY, 2.0, f32::NEG_INFINITY, f32::NEG_INFINITY, 2.0]);
    }

    #[test]
    fn greedy_takes_the_first_best_and_sampling_stays_in_the_top_k() {
        let mut r = Random::new();
        assert_eq!(sample(&[0.0, 3.0, 3.0], false, 50, &mut r), 1);
        for _ in 0..50 {
            let t = sample(&[0.0, 9.0, 8.0, -1.0], true, 2, &mut r);
            assert!(t == 1 || t == 2);
        }
        assert_eq!(past_name("present.0.key"), "past_key_values.0.key");
        assert_eq!(past_name("present_conv.3"), "past_conv.3");
        assert_eq!(clean_up("Hi , it 's me ."), "Hi, it's me.");
    }
}
