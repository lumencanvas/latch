//! Encoder-decoder models as transformers.js's `generate` runs them (`encoder_forward` once, then
//! the merged decoder a token at a time): T5 and its kin for text to text
//! (pipelines/text2text-generation.js), Moonshine for speech (`_call_moonshine` in
//! pipelines/automatic-speech-recognition.js), and vision encoder-decoders such as TrOCR for
//! pictures (pipelines/image-to-text.js).

use crate::generate::{Random, Run, generation_config, seq2seq_step};
use crate::hub::Fetch;
use crate::image::ImageProcessor;
use crate::onnx::{Graph, Tensorish};
use crate::table::Dtype;
use crate::text::{encode, tokenizer};
use latch_core::host::Frame;
use latch_value::Value;
use serde_json::Value as Json;
use tokenizers::Tokenizer;

/// The model's encoder and merged decoder, and what generating with them needs.
pub struct EncoderDecoder {
    tokenizer: Tokenizer,
    clean_up: bool,
    pub config: Json,
    generation: Json,
    encoder: Graph,
    decoder: Graph,
    random: Random,
}

impl EncoderDecoder {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<EncoderDecoder, String> {
        let config = fetch.json("config.json")?;
        let tokenizer_config = fetch.json("tokenizer_config.json").unwrap_or(Json::Null);
        let encoder = fetch.onnx(&config, "model", "encoder_model", dtype.of("encoder_model"))?;
        let decoder =
            fetch.onnx(&config, "decoder_model_merged", "decoder_model_merged", dtype.of("decoder_model_merged"))?;
        Ok(EncoderDecoder {
            tokenizer: tokenizer(fetch)?,
            clean_up: tokenizer_config["clean_up_tokenization_spaces"].as_bool().unwrap_or(true),
            generation: fetch.json("generation_config.json").unwrap_or(Json::Null),
            config,
            encoder: Graph::file(&encoder)?,
            decoder: Graph::file(&decoder)?,
            random: Random::new(),
        })
    }

    /// `model.generate({ ...inputs, ...kwargs })` decoded with `skip_special_tokens`: the encoder
    /// on `inputs` (the ones it takes), the decoder from `decoder_start_token_id`, given the
    /// encoder's attention mask when it takes one.
    fn generate(&mut self, inputs: &[(&str, Tensorish)], kwargs: &Json) -> Result<String, String> {
        let g = generation_config(&self.config, &self.generation, kwargs, &Json::Null);
        let start = g["decoder_start_token_id"]
            .as_i64()
            .or_else(|| g["bos_token_id"].as_i64())
            .ok_or("The model has no decoder_start_token_id")?;
        let wanted = self.encoder.inputs();
        if let Some(m) = wanted.iter().find(|w| !inputs.iter().any(|(n, _)| n == *w)) {
            return Err(format!("The model's encoder wants {m}, which the native host doesn't give it"));
        }
        let encoder_feed: Vec<(&str, &Tensorish)> =
            inputs.iter().filter(|(n, _)| wanted.iter().any(|w| w == n)).map(|(n, t)| (*n, t)).collect();
        let hidden = Graph::output(self.encoder.run(&encoder_feed)?, "last_hidden_state")?;
        let specs = self.decoder.input_specs();
        let mask = if specs.iter().any(|s| s.name == "encoder_attention_mask") {
            inputs.iter().find(|(n, _)| *n == "attention_mask").map(|(_, t)| t.clone())
        } else {
            None
        };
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

/// Text to text: T5 and its kin.
pub struct Text2Text(EncoderDecoder);

impl Text2Text {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Text2Text, String> {
        EncoderDecoder::load(fetch, dtype).map(Text2Text)
    }

    /// The worker's `text2text(input, { maxLength })`: `pipe(input, { max_new_tokens: maxLength ?? 100 })`'s
    /// `generated_text`.
    pub fn generate(&mut self, input: &str, max_new: &Value) -> Result<String, String> {
        let m = &mut self.0;
        // The config's `prefix`, then the task's (`task_specific_params['text2text-generation']`).
        let mut text = input.to_owned();
        for prefix in [&m.config["prefix"], &m.config["task_specific_params"]["text2text-generation"]["prefix"]] {
            if let Some(p) = prefix.as_str().filter(|p| !p.is_empty()) {
                text = format!("{p}{text}");
            }
        }
        let max_new = match max_new {
            Value::Undefined | Value::Null => 100.0,
            v => latch_value::number::to_number(v),
        };
        let inputs = encode(&m.tokenizer, &text)?;
        m.generate(&inputs, &serde_json::json!({ "max_new_tokens": max_new }))
    }
}

/// Speech recognition with Moonshine.
pub struct Moonshine {
    model: EncoderDecoder,
    sampling_rate: f64,
}

impl Moonshine {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Moonshine, String> {
        let pre = fetch.json("preprocessor_config.json")?;
        let sampling_rate =
            pre["sampling_rate"].as_f64().ok_or("Moonshine's feature extractor has no sampling_rate")?;
        Ok(Moonshine { model: EncoderDecoder::load(fetch, dtype)?, sampling_rate })
    }

    /// `pipe(audio).text`: the samples themselves as `input_values`, at most six tokens a whole
    /// second of audio (the paper's limit on repeats).
    pub fn transcribe(&mut self, audio: &[f32]) -> Result<String, String> {
        let input = Tensorish::f32(&[1, audio.len()], audio.to_vec());
        let max_new = (audio.len() as f64 / self.sampling_rate).floor() * 6.0;
        self.model.generate(&[("input_values", input)], &serde_json::json!({ "max_new_tokens": max_new }))
    }
}

/// Image to text with a vision encoder-decoder (TrOCR and its kin).
pub struct Caption {
    model: EncoderDecoder,
    processor: ImageProcessor,
}

impl Caption {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Caption, String> {
        let processor = ImageProcessor::new(&fetch.json("preprocessor_config.json")?)?;
        Ok(Caption { model: EncoderDecoder::load(fetch, dtype)?, processor })
    }

    /// `pipe(canvas)[0].generated_text`: the picture's text, trimmed.
    pub fn caption(&mut self, frame: &Frame) -> Result<String, String> {
        let px = self.processor.preprocess(frame)?;
        let pixels = Tensorish::f32(&[1, 3, px.height, px.width], px.values);
        let text = self.model.generate(&[("pixel_values", pixels)], &Json::Null)?;
        Ok(latch_value::number::js_trim(&text).to_owned())
    }
}
