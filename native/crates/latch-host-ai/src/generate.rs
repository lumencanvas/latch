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
use crate::table::Dtype;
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
/// `decoder`, `generator` and `text_config` merged in), a model's own fields (`extra`, at their
/// defaults: a subclass's fields aren't read from the config), all of `generation_config.json`,
/// then the call's options for any key the result has.
pub fn generation_config(config: &Json, generation: &Json, kwargs: &Json, extra: &Json) -> Json {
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
    if let Some(m) = extra.as_object() {
        o.extend(m.clone());
    }
    if let Some(m) = generation.as_object() {
        o.extend(m.clone());
    }
    let own: Vec<String> = o.keys().cloned().collect();
    for k in &own {
        if let Some(v) = kwargs.get(k) {
            o.insert(k.clone(), v.clone());
        }
    }
    out
}

pub fn ids_of(v: &Json) -> Vec<i64> {
    match v {
        Json::Array(a) => a.iter().filter_map(Json::as_i64).collect(),
        Json::Number(n) => n.as_i64().into_iter().collect(),
        _ => Vec::new(),
    }
}

/// `Math.random`'s stand-in: SplitMix64, seeded from the clock.
pub struct Random(u64);

impl Random {
    pub fn new() -> Random {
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
pub struct Processors {
    /// A double, as the processor's `this.penalty`: each logit multiplied or divided in doubles
    /// and stored as a float.
    repetition_penalty: Option<f64>,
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
            repetition_penalty: num("repetition_penalty").filter(|p| *p != 1.0),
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
                    let x = f64::from(*l);
                    *l = (if x < 0.0 { x * p } else { x / p }) as f32;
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
pub fn sample(logits: &[f32], do_sample: bool, top_k: usize, random: &mut Random) -> i64 {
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
pub fn clean_up(text: &str) -> String {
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
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Generator, String> {
        let config = fetch.json("config.json")?;
        let generation = fetch.json("generation_config.json").unwrap_or(Json::Null);
        let tokenizer = tokenizer(fetch)?;
        let tokenizer_config = fetch.json("tokenizer_config.json").unwrap_or(Json::Null);
        let graph = fetch.onnx(&config, "model", "model", dtype.of("model"))?;
        let chat = is_chat_model(fetch.model);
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
        let g = generation_config(&self.config, &self.generation, kwargs, &Json::Null);
        let run = Run::new(&g, prompt.len())?;
        let start_index = match self.config["model_type"].as_str() {
            Some("paligemma" | "gemma3_text" | "gemma3") => 1,
            _ => 0,
        };
        let inputs = self.model.input_specs();
        let has = |n: &str| inputs.iter().any(|i| i.name == n);
        let model = &mut self.model;
        let mut past: Option<Vec<(String, Tensorish)>> = None;
        run.generate(prompt, &mut self.random, |step, total| {
            let mut feed: Vec<(String, Tensorish)> = Vec::new();
            feed.push(("input_ids".into(), Tensorish::i64(&[1, step.len()], step.to_vec())));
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
                None => feed.extend(empty_past(&inputs)?),
            }
            let fed: Vec<(&str, &Tensorish)> =
                feed.iter().filter(|(n, _)| has(n)).map(|(n, t)| (n.as_str(), t)).collect();
            let outputs = model.run(&fed)?;
            let logits = last_logits(&outputs)?;
            past = Some(next_past(outputs, past.take()));
            Ok(logits)
        })
    }
}

/// `isChatModel` (services/ai/textGenFormat.ts): whether the worker prompts a model with the
/// messages format, by its id.
pub fn is_chat_model(id: &str) -> bool {
    let id = id.to_lowercase();
    ["chat", "instruct", "llama", "qwen", "-it-", "-it_", "phi-"].iter().any(|s| id.contains(s)) || id.ends_with("-it")
}

/// One `generate` call's settings: the length, the sampler, the processors and the end tokens.
pub struct Run {
    do_sample: bool,
    max_length: usize,
    top_k: usize,
    eos: Vec<i64>,
    processors: Processors,
}

impl Run {
    /// From a merged generation config (`generation_config`), for a prompt of `prompt_len` ids.
    pub fn new(g: &Json, prompt_len: usize) -> Result<Run, String> {
        let mut do_sample = g["do_sample"].as_bool().unwrap_or(false);
        if g["temperature"].as_f64() == Some(0.0) && do_sample {
            do_sample = false;
        }
        if g["num_beams"].as_f64().unwrap_or(1.0) > 1.0 && !do_sample {
            return Err("Beam search isn't in the native generate yet".into());
        }
        let max_length = match g["max_new_tokens"].as_f64() {
            Some(n) => prompt_len + n as usize,
            None => g["max_length"].as_f64().unwrap_or(20.0) as usize,
        };
        Ok(Run {
            processors: Processors::new(g, prompt_len, do_sample)?,
            do_sample,
            max_length,
            top_k: g["top_k"].as_f64().unwrap_or(50.0).max(0.0) as usize,
            eos: ids_of(&g["eos_token_id"]),
        })
    }

    /// The loop: `step(new ids, ids so far)` runs the model on the ids it hasn't seen (the prompt
    /// first, then each new token) and gives the last position's logits. Every id, the prompt's
    /// first, until the length or an end token.
    pub fn generate(
        &self,
        prompt: &[i64],
        random: &mut Random,
        mut step: impl FnMut(&[i64], usize) -> Result<Vec<f32>, String>,
    ) -> Result<Vec<i64>, String> {
        let mut ids = prompt.to_vec();
        let mut fresh = prompt.to_vec();
        loop {
            let mut logits = step(&fresh, ids.len())?;
            self.processors.apply(&ids, &mut logits);
            let token = sample(&logits, self.do_sample, self.top_k, random);
            ids.push(token);
            if ids.len() >= self.max_length || self.eos.contains(&token) {
                return Ok(ids);
            }
            fresh = vec![token];
        }
    }
}

/// The last position's logits of a run's `logits` output.
/// One step of an encoder-decoder's merged decoder (`seq2seq_forward`, then `decoder_forward`):
/// the fresh ids, the encoder's state and, where the graph takes it, the encoder's mask, the
/// cache branch and the past (empty on the first step, then what the last step left). The last
/// position's logits.
pub fn seq2seq_step(
    decoder: &mut Graph,
    inputs: &[crate::onnx::InputSpec],
    hidden: &Tensorish,
    encoder_mask: Option<&Tensorish>,
    past: &mut Option<Vec<(String, Tensorish)>>,
    step: &[i64],
) -> Result<Vec<f32>, String> {
    let has = |n: &str| inputs.iter().any(|i| i.name == n);
    let mut feed: Vec<(String, Tensorish)> = vec![
        ("input_ids".into(), Tensorish::i64(&[1, step.len()], step.to_vec())),
        ("encoder_hidden_states".into(), hidden.clone()),
    ];
    if let Some(m) = encoder_mask {
        feed.push(("encoder_attention_mask".into(), m.clone()));
    }
    if has("use_cache_branch") {
        feed.push(("use_cache_branch".into(), Tensorish::bool(&[1], vec![past.is_some()])));
    }
    match past {
        Some(p) => feed.extend(p.iter().cloned()),
        None => feed.extend(empty_past(inputs)?),
    }
    let fed: Vec<(&str, &Tensorish)> = feed.iter().filter(|(n, _)| has(n)).map(|(n, t)| (n.as_str(), t)).collect();
    let outputs = decoder.run(&fed)?;
    let logits = last_logits(&outputs)?;
    *past = Some(next_past(outputs, past.take()));
    Ok(logits)
}

pub fn last_logits(outputs: &[(String, Tensorish)]) -> Result<Vec<f32>, String> {
    let (_, t) = outputs.iter().find(|(n, _)| n == "logits").ok_or("The model has no logits")?;
    let (shape, data) = t.floats_ref("logits")?;
    let vocab = *shape.last().ok_or("The model's logits have no shape")? as usize;
    Ok(data[data.len() - vocab..].to_vec())
}

/// `addPastKeyValues` before the first step: each cache input empty, as the graph declares it.
pub fn empty_past(inputs: &[crate::onnx::InputSpec]) -> Result<Vec<(String, Tensorish)>, String> {
    inputs.iter().filter(|i| i.name.starts_with("past_")).map(|i| Ok((i.name.clone(), i.empty(1)?))).collect()
}

/// `getPastKeyValues`: a run's `present*` outputs as the next step's cache inputs, except an
/// encoder's, which stay as the first step made them (optimum's merged decoders give constants
/// there once the cache is in use).
pub fn next_past(
    outputs: Vec<(String, Tensorish)>,
    mut past: Option<Vec<(String, Tensorish)>>,
) -> Vec<(String, Tensorish)> {
    let mut next = Vec::new();
    for (name, t) in outputs {
        if !name.starts_with("present") {
            continue;
        }
        let input = past_name(&name);
        let kept = match &mut past {
            Some(p) if name.contains("encoder") => p.iter().position(|(n, _)| *n == input).map(|i| p.swap_remove(i).1),
            _ => None,
        };
        next.push((input, kept.unwrap_or(t)));
    }
    next
}

/// `getPastKeyValues`'s renaming of an output to the input it feeds next step.
pub fn past_name(name: &str) -> String {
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
        let kwargs = serde_json::json!({ "max_new_tokens": 100, "temperature": 0.7, "unknown": 1, "num_frames": 3 });
        let extra = serde_json::json!({ "num_frames": null, "task": null });
        let g = generation_config(&config, &generation, &kwargs, &extra);
        assert_eq!((g["num_frames"].as_i64(), g["task"].is_null()), (Some(3), true));
        assert_eq!((g["eos_token_id"].as_i64(), g["bos_token_id"].as_i64()), (Some(2), Some(1)));
        assert!(g.get("hidden_size").is_none() && g.get("unknown").is_none());
        assert_eq!((g["max_length"].as_i64(), g["extra"].as_bool()), (Some(2048), Some(true)));
        assert_eq!((g["max_new_tokens"].as_i64(), g["temperature"].as_f64()), (Some(100), Some(0.7)));
    }

    #[test]
    fn processors_penalise_ban_and_warm() {
        let g = serde_json::json!({ "repetition_penalty": 2.0, "eos_token_id": 3, "min_length": 4,
            "no_repeat_ngram_size": 2, "suppress_tokens": [0], "temperature": 0.5 });
        let p = Processors::new(&generation_config(&Json::Null, &g, &Json::Null, &Json::Null), 1, true).unwrap();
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
        let t = |v: f32| Tensorish::f32(&[1], vec![v]);
        let first =
            next_past(vec![("present.0.decoder.key".into(), t(1.0)), ("present.0.encoder.key".into(), t(2.0))], None);
        let second = next_past(
            vec![("present.0.decoder.key".into(), t(3.0)), ("present.0.encoder.key".into(), t(0.0))],
            Some(first),
        );
        let got: Vec<(String, Vec<f32>)> = second.into_iter().map(|(n, t)| (n, t.floats("x").unwrap().1)).collect();
        assert_eq!(
            got,
            vec![
                ("past_key_values.0.decoder.key".into(), vec![3.0]),
                ("past_key_values.0.encoder.key".into(), vec![2.0])
            ]
        );
        assert_eq!(clean_up("Hi , it 's me ."), "Hi, it's me.");
        assert!(
            is_chat_model("onnx-community/gemma-3-270m-it-ONNX") && is_chat_model("onnx-community/Qwen3-0.6B-ONNX")
        );
        assert!(!is_chat_model("Xenova/distilgpt2") && is_chat_model("google/gemma-2b-it"));
    }
}
