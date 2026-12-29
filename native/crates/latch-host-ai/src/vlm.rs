//! Vision-language models as the worker runs them (`vlmGenerate` in ai.worker.ts): the picture
//! and an instruction through the model's processor, then greedy generation. SmolVLM's family
//! (Idefics3: processing_idefics3.js, image_processing_idefics3.js, the Llava forward in
//! modeling_utils.js), the VLMs with a CPU rung; others are refused by name.

use crate::generate::{Random, Run, empty_past, generation_config, last_logits, next_past};
use crate::hub::Fetch;
use crate::image::ImageProcessor;
use crate::onnx::{Graph, Tensorish};
use crate::table::Dtype;
use crate::text::tokenizer;
use latch_core::host::Frame;
use serde_json::Value as Json;
use tokenizers::Tokenizer;

const IMAGE: &str = "<image>";
const FAKE: &str = "<fake_token_around_image>";
const GLOBAL: &str = "<global-img>";

pub struct Vlm {
    tokenizer: Tokenizer,
    tokenizer_config: Json,
    config: Json,
    generation: Json,
    processor: ImageProcessor,
    splitting: bool,
    /// `max_image_size.longest_edge`: the vision encoder's tile.
    tile: usize,
    image_seq_len: usize,
    smolvlm: bool,
    embed: Graph,
    vision: Graph,
    decoder: Graph,
    bilinear: Graph,
    random: Random,
}

impl Vlm {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Vlm, String> {
        let pre = fetch.json("preprocessor_config.json")?;
        let class = pre["image_processor_type"].as_str().unwrap_or_default();
        if !matches!(class, "Idefics3ImageProcessor" | "SmolVLMImageProcessor") {
            return Err(format!(
                "{} isn't in the native AI service yet (its pictures go through {class})",
                fetch.model
            ));
        }
        let config = fetch.json("config.json")?;
        let processor_config = fetch.json("processor_config.json").unwrap_or(Json::Null);
        let tile = pre["max_image_size"]["longest_edge"].as_f64().ok_or("The processor has no max_image_size")?;
        let image_seq_len = processor_config["image_seq_len"].as_f64().ok_or("The processor has no image_seq_len")?;
        let (embed, vision, decoder) = {
            let mut session = |name: &str| -> Result<Graph, String> {
                Graph::file(&fetch.onnx(&config, name, name, dtype.of(name))?)
            };
            (session("embed_tokens")?, session("vision_encoder")?, session("decoder_model_merged")?)
        };
        Ok(Vlm {
            tokenizer: tokenizer(fetch)?,
            tokenizer_config: fetch.json("tokenizer_config.json").unwrap_or(Json::Null),
            generation: fetch.json("generation_config.json").unwrap_or(Json::Null),
            processor: ImageProcessor::base(&pre)?,
            splitting: pre["do_image_splitting"].as_bool().unwrap_or(true),
            tile: tile as usize,
            image_seq_len: image_seq_len as usize,
            smolvlm: fetch.model.to_lowercase().contains("smolvlm"),
            config,
            embed,
            vision,
            decoder,
            bilinear: Graph::bytes(crate::ops_graphs::BILINEAR_INTERPOLATE_4D)?,
            random: Random::new(),
        })
    }

    /// `vlmGenerate(pipe, image, instruction, maxNewTokens)`: the answer, trimmed.
    pub fn generate(&mut self, frame: &Frame, instruction: &str, max_new: usize) -> Result<String, String> {
        let messages = serde_json::json!([{ "role": "user", "content": [
            { "type": "image" }, { "type": "text", "text": instruction }
        ] }]);
        let prompt = crate::chat::render(&self.tokenizer_config, &messages, true)?;
        let (pixel_values, tiles, rows, cols) = self.pixels(frame)?;
        let text = self.expand(&prompt, rows, cols);
        let encoded = self.tokenizer.encode(text, true).map_err(|e| format!("Couldn't tokenize: {e}"))?;
        let prompt_ids: Vec<i64> = encoded.get_ids().iter().map(|&i| i64::from(i)).collect();
        let mask = Tensorish::bool(&[1, tiles, self.tile, self.tile], vec![true; tiles * self.tile * self.tile]);
        let mut kwargs = serde_json::json!({ "max_new_tokens": max_new, "do_sample": false });
        if self.smolvlm {
            kwargs["repetition_penalty"] = 1.3.into();
        }
        let g = generation_config(&self.config, &self.generation, &kwargs, &Json::Null);
        let run = Run::new(&g, prompt_ids.len())?;
        let image_token = self.config["image_token_index"].as_i64().or_else(|| self.config["image_token_id"].as_i64());
        let inputs = self.decoder.input_specs();
        let has = |n: &str| inputs.iter().any(|i| i.name == n);
        let (embed, vision, decoder) = (&mut self.embed, &mut self.vision, &mut self.decoder);
        let mut past: Option<Vec<(String, Tensorish)>> = None;
        let ids = run.generate(&prompt_ids, &mut self.random, |step, total| {
            let ids = Tensorish::i64(&[1, step.len()], step.to_vec());
            let out = Graph::output(embed.run(&[("input_ids", &ids)])?, "inputs_embeds")?;
            let (dims, mut embeds) = out.floats("inputs_embeds")?;
            // The picture is encoded and merged on a step of more than one id: the prompt's.
            if step.len() != 1 {
                let wanted = vision.inputs();
                let feed: Vec<(&str, &Tensorish)> = [("pixel_values", &pixel_values), ("pixel_attention_mask", &mask)]
                    .into_iter()
                    .filter(|(n, _)| wanted.iter().any(|w| w == n))
                    .collect();
                let (_, features) = Graph::output(vision.run(&feed)?, "image_features")?.floats("image_features")?;
                merge(&mut embeds, *dims.last().unwrap_or(&0) as usize, step, image_token, &features)?;
            }
            let mut feed: Vec<(String, Tensorish)> =
                vec![("inputs_embeds".into(), Tensorish { shape: dims, data: crate::onnx::Data::F32(embeds) })];
            if has("attention_mask") {
                feed.push(("attention_mask".into(), Tensorish::i64(&[1, total], vec![1; total])));
            }
            if has("position_ids") {
                let tail: Vec<i64> = ((total - step.len()) as i64..total as i64).collect();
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
            let outputs = decoder.run(&fed)?;
            let logits = last_logits(&outputs)?;
            past = Some(next_past(outputs, past.take()));
            Ok(logits)
        })?;
        let fresh: Vec<u32> = ids[prompt_ids.len()..].iter().map(|&i| i as u32).collect();
        let text = self.tokenizer.decode(&fresh, true).map_err(|e| format!("Couldn't decode: {e}"))?;
        let clean = self.tokenizer_config["clean_up_tokenization_spaces"].as_bool().unwrap_or(true);
        let text = if clean { crate::generate::clean_up(&text) } else { text };
        Ok(latch_value::number::js_trim(&text).to_owned())
    }

    /// Idefics3's image processor on one picture: `pixel_values` `[1, n, 3, tile, tile]` (the tiles
    /// row by row, then the whole picture), n, and the rows and columns of tiles (0 and 0 for one).
    fn pixels(&mut self, frame: &Frame) -> Result<(Tensorish, usize, usize, usize), String> {
        let px = self.processor.preprocess(frame)?;
        let (h, w) = (px.height, px.width);
        let x = Tensorish::f32(&[1, 3, h, w], px.values);
        let tile = self.tile;
        if !self.splitting {
            let whole = self.interpolate(&x, tile, tile)?;
            return Ok((Tensorish::f32(&[1, 1, 3, tile, tile], whole), 1, 0, 0));
        }
        let (rh, rw) = resize_for_vision_encoder(h, w, tile);
        let resized =
            if (rh, rw) == (h, w) { x } else { Tensorish::f32(&[1, 3, rh, rw], self.interpolate(&x, rh, rw)?) };
        let (_, data) = resized.floats_ref("pixel_values")?;
        let mut frames: Vec<f32> = Vec::new();
        let (mut rows, mut cols) = (0, 0);
        if rh > tile || rw > tile {
            (rows, cols) = (rh.div_ceil(tile), rw.div_ceil(tile));
            let (oh, ow) = (rh.div_ceil(rows), rw.div_ceil(cols));
            for r in 0..rows {
                let y0 = if r == rows - 1 { rh - oh } else { r * oh };
                for c in 0..cols {
                    let x0 = if c == cols - 1 { rw - ow } else { c * ow };
                    for ch in 0..3 {
                        for y in y0..y0 + oh {
                            let row = (ch * rh + y) * rw;
                            frames.extend_from_slice(&data[row + x0..row + x0 + ow]);
                        }
                    }
                }
            }
            if (rh, rw) != (tile, tile) {
                frames.extend(self.interpolate(&resized, tile, tile)?);
            } else {
                frames.extend_from_slice(data);
            }
        } else {
            frames.extend_from_slice(data);
        }
        let n = frames.len() / (3 * tile * tile);
        Ok((Tensorish::f32(&[1, n, 3, tile, tile], frames), n, rows, cols))
    }

    /// `interpolate_4d(x, { size: [h, w] })`, the library's bilinear op.
    fn interpolate(&mut self, x: &Tensorish, h: usize, w: usize) -> Result<Vec<f32>, String> {
        let s = Tensorish::i64(&[4], vec![1, 3, h as i64, w as i64]);
        let (_, y) = Graph::output(self.bilinear.run(&[("x", x), ("s", &s)])?, "y")?.floats("y")?;
        Ok(y)
    }

    /// The processor's prompt: the first `<image>` replaced by the picture's tokens (what follows a
    /// second is dropped, as the loop over one picture's strings drops it).
    fn expand(&self, prompt: &str, rows: usize, cols: usize) -> String {
        let image = image_prompt(rows, cols, self.image_seq_len);
        let mut parts = prompt.split(IMAGE);
        let first = parts.next().unwrap_or_default();
        match parts.next() {
            Some(after) => format!("{first}{image}{after}"),
            // `split_sample[1]` is undefined: the string gains "undefined".
            None => format!("{first}{image}undefined"),
        }
    }
}

/// `get_resize_for_vision_encoder`: each side up to a multiple of the tile, the shorter by the
/// aspect, as `(height, width)`.
fn resize_for_vision_encoder(h: usize, w: usize, tile: usize) -> (usize, usize) {
    let (h, w, t) = (h as f64, w as f64, tile as f64);
    let aspect = w / h;
    if w >= h {
        let w = (w / t).ceil() * t;
        let h = ((w / aspect).floor() / t).ceil() * t;
        (h as usize, w as usize)
    } else {
        let h = (h / t).ceil() * t;
        let w = ((h * aspect).floor() / t).ceil() * t;
        (h as usize, w as usize)
    }
}

/// `get_image_prompt_string`: one picture's tokens.
fn image_prompt(rows: usize, cols: usize, seq: usize) -> String {
    let run = IMAGE.repeat(seq);
    if rows == 0 && cols == 0 {
        return format!("{FAKE}{GLOBAL}{run}{FAKE}");
    }
    let mut s = String::new();
    for r in 0..rows {
        for c in 0..cols {
            s += &format!("{FAKE}<row_{}_col_{}>{run}", r + 1, c + 1);
        }
        s.push('\n');
    }
    s + &format!("\n{FAKE}{GLOBAL}{run}{FAKE}")
}

/// `default_merge_input_ids_with_features`: each image token's embedding replaced by the next
/// feature row.
fn merge(embeds: &mut [f32], dim: usize, ids: &[i64], token: Option<i64>, features: &[f32]) -> Result<(), String> {
    let at: Vec<usize> = ids.iter().enumerate().filter(|&(_, &id)| Some(id) == token).map(|(i, _)| i).collect();
    let n_features = features.len().checked_div(dim).unwrap_or(0);
    if at.len() != n_features {
        return Err(format!("Number of tokens and features do not match: tokens: {}, features {n_features}", at.len()));
    }
    for (k, &i) in at.iter().enumerate() {
        embeds[i * dim..(i + 1) * dim].copy_from_slice(&features[k * dim..(k + 1) * dim]);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wide_picture_becomes_tiles_and_a_whole() {
        // 2048 × 1024 (the 2048 resize of a 2:1 picture) in 512 tiles: two rows of four.
        assert_eq!(resize_for_vision_encoder(1024, 2048, 512), (1024, 2048));
        assert_eq!(resize_for_vision_encoder(1000, 700, 512), (1024, 1024));
        let p = image_prompt(1, 2, 2);
        assert_eq!(
            p,
            format!(
                "{FAKE}<row_1_col_1>{IMAGE}{IMAGE}{FAKE}<row_1_col_2>{IMAGE}{IMAGE}\n\n{FAKE}{GLOBAL}{IMAGE}{IMAGE}{FAKE}"
            )
        );
        assert_eq!(image_prompt(0, 0, 1), format!("{FAKE}{GLOBAL}{IMAGE}{FAKE}"));
    }

    #[test]
    fn merging_replaces_image_tokens_in_order_and_counts_them() {
        let mut e = vec![0.0; 6];
        merge(&mut e, 2, &[5, 9, 9], Some(9), &[1.0, 2.0, 3.0, 4.0]).unwrap();
        assert_eq!(e, vec![0.0, 0.0, 1.0, 2.0, 3.0, 4.0]);
        let err = merge(&mut e, 2, &[9], Some(9), &[1.0, 2.0, 3.0, 4.0]).unwrap_err();
        assert!(err.contains("tokens: 1, features 2"), "{err}");
    }
}
