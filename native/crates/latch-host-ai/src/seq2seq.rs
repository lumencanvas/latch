//! Text to text with an encoder-decoder (pipelines/text2text-generation.js): T5 and its kin.

use crate::generate::{Random, Run, generation_config, seq2seq_step};
use crate::hub::Fetch;
use crate::onnx::{Graph, Tensorish};
use crate::table::Dtype;
use crate::text::{encode, feed, tokenizer};
use latch_value::Value;
use serde_json::Value as Json;
use tokenizers::Tokenizer;

pub struct Text2Text {
    tokenizer: Tokenizer,
    clean_up: bool,
    config: Json,
    generation: Json,
    encoder: Graph,
    decoder: Graph,
    random: Random,
}

impl Text2Text {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Text2Text, String> {
        let config = fetch.json("config.json")?;
        let tokenizer_config = fetch.json("tokenizer_config.json").unwrap_or(Json::Null);
        let encoder = fetch.onnx(&config, "model", "encoder_model", dtype.of("encoder_model"))?;
        let decoder =
            fetch.onnx(&config, "decoder_model_merged", "decoder_model_merged", dtype.of("decoder_model_merged"))?;
        Ok(Text2Text {
            tokenizer: tokenizer(fetch)?,
            clean_up: tokenizer_config["clean_up_tokenization_spaces"].as_bool().unwrap_or(true),
            generation: fetch.json("generation_config.json").unwrap_or(Json::Null),
            config,
            encoder: Graph::file(&encoder)?,
            decoder: Graph::file(&decoder)?,
            random: Random::new(),
        })
    }

    /// The worker's `text2text(input, { maxLength })`: `pipe(input, { max_new_tokens: maxLength ?? 100 })`'s
    /// `generated_text`.
    pub fn generate(&mut self, input: &str, max_new: &Value) -> Result<String, String> {
        // The config's `prefix`, then the task's (`task_specific_params['text2text-generation']`).
        let mut text = input.to_owned();
        for prefix in [&self.config["prefix"], &self.config["task_specific_params"]["text2text-generation"]["prefix"]] {
            if let Some(p) = prefix.as_str().filter(|p| !p.is_empty()) {
                text = format!("{p}{text}");
            }
        }
        let max_new = match max_new {
            Value::Undefined | Value::Null => 100.0,
            v => latch_value::number::to_number(v),
        };
        let kwargs = serde_json::json!({ "max_new_tokens": max_new });
        let g = generation_config(&self.config, &self.generation, &kwargs, &Json::Null);
        let start = g["decoder_start_token_id"]
            .as_i64()
            .or_else(|| g["bos_token_id"].as_i64())
            .ok_or("The model has no decoder_start_token_id")?;
        let inputs = encode(&self.tokenizer, &text)?;
        let encoded = self.encoder.run(&feed(&self.encoder, &inputs))?;
        let hidden = Graph::output(encoded, "last_hidden_state")?;
        let mask = inputs.iter().find(|(n, _)| *n == "attention_mask").map(|(_, t)| t.clone());
        let specs = self.decoder.input_specs();
        let wants_mask = specs.iter().any(|s| s.name == "encoder_attention_mask");
        let mask: Option<Tensorish> = if wants_mask { mask } else { None };
        let run = Run::new(&g, 1)?;
        let decoder = &mut self.decoder;
        let mut past = None;
        let ids = run.generate(&[start], &mut self.random, |step, _| {
            seq2seq_step(decoder, &specs, &hidden, mask.as_ref(), &mut past, step)
        })?;
        let ids: Vec<u32> = ids.iter().map(|&i| i as u32).collect();
        let text = self.tokenizer.decode(&ids, true).map_err(|e| format!("Couldn't decode: {e}"))?;
        Ok(if self.clean_up { crate::generate::clean_up(&text) } else { text })
    }
}
