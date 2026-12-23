//! Speech recognition by Whisper, as transformers.js 4.3.2's pipeline runs it on what the worker
//! gives it (`pipe(audio)`: one 30-second window, no timestamps): the log-mel features
//! (`WhisperFeatureExtractor`, utils/audio.js `spectrogram` with the library's own FFT), the
//! encoder once, then the merged decoder one token a step from the init tokens, greedy, with the
//! generation config's suppressions, and the tokens decoded as `_decode_asr` decodes them.

use crate::generate::{Random, Run, empty_past, generation_config, last_logits, next_past};
use crate::hub::Fetch;
use crate::onnx::{Graph, Tensorish};
use crate::table::Dtype;
use latch_value::math;
use serde_json::Value as Json;
use std::collections::HashSet;
use std::f64::consts::PI;
use tokenizers::Tokenizer;

/// `WHISPER_LANGUAGES`' codes (models/whisper/common_whisper.js), in its order.
const LANGUAGES: [&str; 99] = [
    "en", "zh", "de", "es", "ru", "ko", "fr", "ja", "pt", "tr", "pl", "ca", "nl", "ar", "sv", "it", "id", "hi", "fi",
    "vi", "he", "uk", "el", "ms", "cs", "ro", "da", "hu", "ta", "no", "th", "ur", "hr", "bg", "lt", "la", "mi", "ml",
    "cy", "sk", "te", "fa", "lv", "bn", "sr", "az", "sl", "kn", "et", "mk", "br", "eu", "is", "hy", "ne", "mn", "bs",
    "kk", "sq", "sw", "gl", "mr", "pa", "si", "km", "sn", "yo", "so", "af", "oc", "ka", "be", "tg", "sd", "gu", "am",
    "yi", "lo", "uz", "fo", "ht", "ps", "tk", "nn", "mt", "sa", "lb", "my", "bo", "tl", "mg", "as", "tt", "haw", "ln",
    "ha", "ba", "jw", "su",
];

// ---- The FFT (utils/maths.js: `P2FFT`, fft.js's radix-4, and `NP2FFT`, Bluestein's) ----

/// `x << n` as JavaScript shifts: the count taken modulo 32.
fn js_shl(x: i32, n: i32) -> i32 {
    x.wrapping_shl((n & 31) as u32)
}

struct P2 {
    size: usize,
    csize: usize,
    table: Vec<f64>,
    width: u32,
    bitrev: Vec<usize>,
}

impl P2 {
    fn new(size: usize) -> P2 {
        let table: Vec<f64> = (0..size * 2)
            .map(|i| {
                let angle = (PI * (i - i % 2) as f64) / size as f64;
                if i % 2 == 0 { math::cos(angle) } else { -math::sin(angle) }
            })
            .collect();
        let mut power = 0;
        let mut t = 1;
        while size > t {
            t <<= 1;
            power += 1;
        }
        let width = if power % 2 == 0 { power - 1 } else { power };
        let bitrev = (0..1usize << width)
            .map(|j| {
                let mut r = 0i32;
                let mut shift = 0;
                while shift < width {
                    let rev_shift = width as i32 - shift as i32 - 2;
                    r |= js_shl(((j >> shift) & 3) as i32, rev_shift);
                    shift += 2;
                }
                // Only the entries below 2^(width − 1) are read, where nothing shifts by −1.
                r.max(0) as usize
            })
            .collect();
        P2 { size, csize: size << 1, table, width, bitrev }
    }

    fn transform(&self, out: &mut [f64], data: &[f64]) {
        self.transform4(out, data, 1.0);
    }

    fn inverse(&self, out: &mut [f64], data: &[f64]) {
        self.transform4(out, data, -1.0);
        let n = self.size as f64;
        for v in out.iter_mut() {
            *v /= n;
        }
    }

    fn transform4(&self, out: &mut [f64], data: &[f64], inv: f64) {
        let size = self.csize;
        let mut step = 1usize << self.width;
        let mut len = (size / step) << 1;
        let mut t = 0;
        let mut out_off = 0;
        if len == 4 {
            while out_off < size {
                let off = self.bitrev[t];
                let (er, ei, or, oi) = (data[off], data[off + 1], data[off + step], data[off + step + 1]);
                out[out_off] = er + or;
                out[out_off + 1] = ei + oi;
                out[out_off + 2] = er - or;
                out[out_off + 3] = ei - oi;
                out_off += len;
                t += 1;
            }
        } else {
            while out_off < size {
                let off = self.bitrev[t];
                let (s2, s3) = (step * 2, step * 3);
                let (ar, ai) = (data[off], data[off + 1]);
                let (br, bi) = (data[off + step], data[off + step + 1]);
                let (cr, ci) = (data[off + s2], data[off + s2 + 1]);
                let (dr, di) = (data[off + s3], data[off + s3 + 1]);
                let (t0r, t0i, t1r, t1i) = (ar + cr, ai + ci, ar - cr, ai - ci);
                let (t2r, t2i, t3r, t3i) = (br + dr, bi + di, inv * (br - dr), inv * (bi - di));
                out[out_off] = t0r + t2r;
                out[out_off + 1] = t0i + t2i;
                out[out_off + 2] = t1r + t3i;
                out[out_off + 3] = t1i - t3r;
                out[out_off + 4] = t0r - t2r;
                out[out_off + 5] = t0i - t2i;
                out[out_off + 6] = t1r - t3i;
                out[out_off + 7] = t1i + t3r;
                out_off += len;
                t += 1;
            }
        }
        let table = &self.table;
        step >>= 2;
        while step >= 2 {
            len = (size / step) << 1;
            let quarter = len >> 2;
            let mut out_off = 0;
            while out_off < size {
                let limit = out_off + quarter - 1;
                let (mut i, mut k) = (out_off, 0);
                while i < limit {
                    let (a, b) = (i, i + quarter);
                    let (c, d) = (b + quarter, b + 2 * quarter);
                    let (ar, ai, br, bi) = (out[a], out[a + 1], out[b], out[b + 1]);
                    let (cr, ci, dr, di) = (out[c], out[c + 1], out[d], out[d + 1]);
                    let (tbr, tbi) = (table[k], inv * table[k + 1]);
                    let (mbr, mbi) = (br * tbr - bi * tbi, br * tbi + bi * tbr);
                    let (tcr, tci) = (table[2 * k], inv * table[2 * k + 1]);
                    let (mcr, mci) = (cr * tcr - ci * tci, cr * tci + ci * tcr);
                    let (tdr, tdi) = (table[3 * k], inv * table[3 * k + 1]);
                    let (mdr, mdi) = (dr * tdr - di * tdi, dr * tdi + di * tdr);
                    let (t0r, t0i, t1r, t1i) = (ar + mcr, ai + mci, ar - mcr, ai - mci);
                    let (t2r, t2i) = (mbr + mdr, mbi + mdi);
                    let (t3r, t3i) = (inv * (mbr - mdr), inv * (mbi - mdi));
                    out[a] = t0r + t2r;
                    out[a + 1] = t0i + t2i;
                    out[b] = t1r + t3i;
                    out[b + 1] = t1i - t3r;
                    out[c] = t0r - t2r;
                    out[c + 1] = t0i - t2i;
                    out[d] = t1r - t3i;
                    out[d + 1] = t1i + t3r;
                    i += 2;
                    k += step;
                }
                out_off += len;
            }
            step >>= 2;
        }
    }
}

/// `NP2FFT`: a length that isn't a power of two, through a chirp-z transform.
struct Np2 {
    a: usize,
    f: P2,
    chirp: Vec<f64>,
    sliced: Vec<f64>,
    buffer1: Vec<f64>,
    buffer2: Vec<f64>,
    out1: Vec<f64>,
    out2: Vec<f64>,
}

impl Np2 {
    fn new(n: usize) -> Np2 {
        let a = 2 * (n - 1);
        let b = 2 * (2 * n - 1);
        // `2 ** Math.ceil(Math.log2(b))`.
        let next = b.next_power_of_two();
        let mut chirp = vec![0.0; b];
        let mut ichirp = vec![0.0; next];
        let theta = (-2.0 * PI) / n as f64;
        let (base_r, base_i) = (math::cos(theta), math::sin(theta));
        for i in 0..b >> 1 {
            let d = (i as f64) + 1.0 - n as f64;
            let e = (d * d) / 2.0;
            // `** 2` is fdlibm's pow, which gives x * x exactly for y = 2.
            let modulus = latch_value::number::js_pow((base_r * base_r + base_i * base_i).sqrt(), e);
            let arg = e * math::atan2(base_i, base_r);
            chirp[2 * i] = modulus * math::cos(arg);
            chirp[2 * i + 1] = modulus * math::sin(arg);
            ichirp[2 * i] = chirp[2 * i];
            ichirp[2 * i + 1] = -chirp[2 * i + 1];
        }
        let f = P2::new(next >> 1);
        let mut chirp_buffer = vec![0.0; next];
        f.transform(&mut chirp_buffer, &ichirp);
        Np2 {
            a,
            sliced: chirp[a..b].to_vec(),
            chirp: chirp_buffer,
            f,
            buffer1: vec![0.0; next],
            buffer2: vec![0.0; next],
            out1: vec![0.0; next],
            out2: vec![0.0; next],
        }
    }

    /// `realTransform`: the first `bins` complex outputs (interleaved) of a real input.
    fn real(&mut self, out: &mut [f64], input: &[f64], bins: usize) {
        let sb = &self.sliced;
        for j in (0..sb.len()).step_by(2) {
            let re = input[j >> 1];
            self.buffer1[j] = re * sb[j];
            self.buffer1[j + 1] = re * sb[j + 1];
        }
        self.f.transform(&mut self.out1, &self.buffer1);
        let (cb, ob) = (&self.chirp, &self.out1);
        for j in (0..cb.len()).step_by(2) {
            self.buffer2[j] = ob[j] * cb[j] - ob[j + 1] * cb[j + 1];
            self.buffer2[j + 1] = ob[j] * cb[j + 1] + ob[j + 1] * cb[j];
        }
        self.f.inverse(&mut self.out2, &self.buffer2);
        let a = self.a;
        for j in (0..2 * bins).step_by(2) {
            let (ar, ai) = (self.out2[j + a], self.out2[j + a + 1]);
            let (br, bi) = (sb[j], sb[j + 1]);
            out[j] = ar * br - ai * bi;
            out[j + 1] = ar * bi + ai * br;
        }
    }
}

// ---- The features (WhisperFeatureExtractor) ----

/// `mel_filter_bank(bins, filters, 0, 8000, rate, 'slaney', 'slaney')`, rows of `bins`.
fn mel_filter_bank(bins: usize, filters: usize, sampling_rate: f64) -> Vec<Vec<f64>> {
    let logstep = 27.0 / math::log(6.4);
    let to_mel = |f: f64| if f >= 1000.0 { 15.0 + math::log(f / 1000.0) * logstep } else { (3.0 * f) / 200.0 };
    let back = math::log(6.4) / 27.0;
    let to_hz = |m: f64| if m >= 15.0 { 1000.0 * math::exp(back * (m - 15.0)) } else { (200.0 * m) / 3.0 };
    let linspace = |start: f64, end: f64, num: usize| -> Vec<f64> {
        let step = (end - start) / (num as f64 - 1.0);
        (0..num).map(|i| start + step * i as f64).collect()
    };
    let mels = linspace(to_mel(0.0), to_mel(8000.0), filters + 2);
    let filter_freqs: Vec<f64> = mels.iter().map(|&m| to_hz(m)).collect();
    let fft_freqs = linspace(0.0, (sampling_rate / 2.0).floor(), bins);
    let diff: Vec<f64> = filter_freqs.windows(2).map(|w| w[1] - w[0]).collect();
    let mut out = vec![vec![0.0; bins]; filters];
    for (j, &fft) in fft_freqs.iter().enumerate() {
        let slope: Vec<f64> = filter_freqs.iter().map(|&f| f - fft).collect();
        for i in 0..filters {
            let down = -slope[i] / diff[i];
            let up = slope[i + 2] / diff[i + 1];
            out[i][j] = latch_value::number::js_max(0.0, latch_value::number::js_min(down, up));
        }
    }
    for (i, row) in out.iter_mut().enumerate() {
        let enorm = 2.0 / (filter_freqs[i + 2] - filter_freqs[i]);
        for v in row.iter_mut() {
            *v *= enorm;
        }
    }
    out
}

/// `window_function(length, 'hann')`: periodic, `hanning(length + 1)` less its last point.
fn hann(length: usize) -> Vec<f64> {
    let m = length + 1;
    let factor = (2.0 * PI) / (m as f64 - 1.0);
    (0..length).map(|i| 0.5 - 0.5 * math::cos(i as f64 * factor)).collect()
}

/// `calculateReflectOffset`.
fn reflect(i: usize, w: usize) -> usize {
    ((i + w) % (2 * w)).abs_diff(w)
}

pub struct Features {
    n_fft: usize,
    hop: usize,
    n_samples: usize,
    max_frames: usize,
    filters: usize,
    /// `mel_filters.flat()` as the float32 tensor the matmul takes.
    mel: Vec<f32>,
    window: Vec<f64>,
    fft: Np2,
    matmul: Graph,
}

impl Features {
    pub fn new(config: &Json) -> Result<Features, String> {
        let n = |k: &str| config[k].as_f64().ok_or_else(|| format!("preprocessor_config.json has no {k}"));
        let n_fft = n("n_fft")? as usize;
        let filters = n("feature_size")? as usize;
        let bins = n_fft / 2 + 1;
        let rows: Vec<Vec<f64>> = match config["mel_filters"].as_array() {
            Some(rows) => {
                rows.iter().map(|r| r.as_array().into_iter().flatten().filter_map(Json::as_f64).collect()).collect()
            }
            None => mel_filter_bank(bins, filters, n("sampling_rate")?),
        };
        if n_fft.is_power_of_two() {
            return Err("A power-of-two n_fft takes the other FFT, which isn't ported yet".into());
        }
        Ok(Features {
            n_fft,
            hop: n("hop_length")? as usize,
            n_samples: n("n_samples")? as usize,
            max_frames: n("nb_max_frames")? as usize,
            filters: rows.len(),
            mel: rows.iter().flatten().map(|&v| v as f32).collect(),
            window: hann(n_fft),
            fft: Np2::new(n_fft),
            matmul: Graph::bytes(crate::ops_graphs::MATMUL)?,
        })
    }

    /// `_call(audio)`: `[1, filters, frames]`.
    pub fn extract(&mut self, audio: &[f32]) -> Result<Tensorish, String> {
        // Cut to, or padded with zeros to, n_samples.
        let mut waveform = vec![0f32; self.n_samples];
        let take = audio.len().min(self.n_samples);
        waveform[..take].copy_from_slice(&audio[..take]);
        let max_num_frames = (waveform.len() / self.hop).min(self.max_frames);
        // center: reflect-pad by half a frame.
        let pad = self.n_fft / 2;
        let w = waveform.len() - 1;
        let mut padded = vec![0f32; waveform.len() + 2 * pad];
        padded[pad..pad + waveform.len()].copy_from_slice(&waveform);
        for i in 1..=pad {
            padded[pad - i] = waveform[reflect(i, w)];
            padded[w + pad + i] = waveform[reflect(w - i, w)];
        }
        let num_frames = 1 + (padded.len() - self.n_fft) / self.hop;
        let bins = self.n_fft / 2 + 1;
        let (d1, d1_max) =
            if max_num_frames > num_frames { (num_frames, max_num_frames) } else { (max_num_frames, max_num_frames) };
        let mut input = vec![0f64; self.n_fft];
        let mut output = vec![0f64; 2 * bins];
        let mut magnitudes = vec![0f32; bins * d1_max];
        for i in 0..d1 {
            let offset = i * self.hop;
            let size = (padded.len() - offset).min(self.n_fft);
            if size != self.n_fft {
                input.iter_mut().for_each(|v| *v = 0.0);
            }
            for j in 0..size {
                input[j] = f64::from(padded[offset + j]);
            }
            for (j, w) in self.window.iter().enumerate() {
                input[j] *= w;
            }
            self.fft.real(&mut output, &input, bins);
            for j in 0..bins {
                let (re, im) = (output[2 * j], output[2 * j + 1]);
                magnitudes[j * d1_max + i] = (re * re + im * im) as f32;
            }
        }
        let a = Tensorish::f32(&[self.filters, bins], self.mel.clone());
        let b = Tensorish::f32(&[bins, d1_max], magnitudes);
        let product = self.matmul.run(&[("a", &a), ("b", &b)])?;
        let (_, mut mel) = Graph::output(product, "c")?.floats("mel spectrogram")?;
        for v in mel.iter_mut() {
            *v = latch_value::number::js_max(1e-10, f64::from(*v)) as f32;
        }
        let o = mel.len().min(d1 * self.filters);
        for v in &mut mel[..o] {
            *v = math::log10(f64::from(*v)) as f32;
        }
        let log_max = mel.iter().skip(1).fold(mel[0], |m, &v| if v > m { v } else { m });
        let threshold = f64::from(log_max) - 8.0;
        for v in &mut mel[..o] {
            *v = ((latch_value::number::js_max(f64::from(*v), threshold) + 4.0) / 4.0) as f32;
        }
        Ok(Tensorish::f32(&[1, self.filters, d1_max], mel))
    }
}

// ---- The model ----

/// `WhisperGenerationConfig`'s own fields, at their defaults.
fn whisper_fields() -> Json {
    serde_json::json!({
        "return_timestamps": null, "return_token_timestamps": null, "num_frames": null,
        "alignment_heads": null, "task": null, "language": null, "no_timestamps_token_id": null,
        "prompt_ids": null, "is_multilingual": null, "lang_to_id": null, "task_to_id": null,
        "max_initial_timestamp_index": 1
    })
}

pub struct Whisper {
    features: Features,
    encoder: Graph,
    decoder: Graph,
    tokenizer: Tokenizer,
    config: Json,
    generation: Json,
    clean_up: bool,
    special: HashSet<i64>,
    random: Random,
}

impl Whisper {
    pub fn load(fetch: &mut Fetch<'_>, dtype: &Dtype) -> Result<Whisper, String> {
        let config = fetch.json("config.json")?;
        if config["model_type"].as_str() != Some("whisper") {
            return Err(format!("{} models aren't in the native speech recognition yet", config["model_type"]));
        }
        let generation = fetch.json("generation_config.json").unwrap_or(Json::Null);
        let features = Features::new(&fetch.json("preprocessor_config.json")?)?;
        let tokenizer = crate::text::tokenizer(fetch)?;
        let tokenizer_config = fetch.json("tokenizer_config.json").unwrap_or(Json::Null);
        let encoder = fetch.onnx(&config, "model", "encoder_model", dtype.of("encoder_model"))?;
        let decoder =
            fetch.onnx(&config, "decoder_model_merged", "decoder_model_merged", dtype.of("decoder_model_merged"))?;
        let special = tokenizer
            .get_added_tokens_decoder()
            .into_iter()
            .filter(|(_, t)| t.special)
            .map(|(id, _)| i64::from(id))
            .collect();
        Ok(Whisper {
            features,
            encoder: Graph::file(&encoder)?,
            decoder: Graph::file(&decoder)?,
            tokenizer,
            clean_up: tokenizer_config["clean_up_tokenization_spaces"].as_bool().unwrap_or(true),
            config,
            generation,
            special,
            random: Random::new(),
        })
    }

    /// The worker's `transcribe`: `pipe(audio)`'s `text`.
    pub fn transcribe(&mut self, audio: &[f32]) -> Result<String, String> {
        let features = self.features.extract(audio)?;
        let hop = self.features.hop;
        let kwargs = serde_json::json!({ "num_frames": audio.len() / hop });
        let g = generation_config(&self.config, &self.generation, &kwargs, &whisper_fields());
        if g["return_timestamps"].as_bool() == Some(true) {
            return Err("Whisper's timestamps aren't in the native speech recognition yet".into());
        }
        let init = init_tokens(&g)?;
        let run = Run::new(&g, init.len())?;
        let encoded = self.encoder.run(&[("input_features", &features)])?;
        let hidden = Graph::output(encoded, "last_hidden_state")?;
        let inputs = self.decoder.input_specs();
        let has = |n: &str| inputs.iter().any(|i| i.name == n);
        let decoder = &mut self.decoder;
        let mut past: Option<Vec<(String, Tensorish)>> = None;
        let tokens = run.generate(&init, &mut self.random, |step, _| {
            let mut feed: Vec<(String, Tensorish)> = vec![
                ("input_ids".into(), Tensorish::i64(&[1, step.len()], step.to_vec())),
                ("encoder_hidden_states".into(), hidden.clone()),
            ];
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
        self.decode_asr(&tokens)
    }

    fn decode(&self, ids: &[i64]) -> Result<String, String> {
        let ids: Vec<u32> = ids.iter().map(|&i| i as u32).collect();
        let text = self.tokenizer.decode(&ids, false).map_err(|e| format!("Couldn't decode: {e}"))?;
        Ok(if self.clean_up { crate::generate::clean_up(&text) } else { text })
    }

    /// `_decode_asr` for one window without strides or timestamps asked: the tokens between
    /// special ones, cut into chunks where a language changes or a timestamp pair closes one,
    /// each decoded, joined.
    fn decode_asr(&self, tokens: &[i64]) -> Result<String, String> {
        let begin = self.tokenizer.token_to_id("<|notimestamps|>").map_or(i64::MIN, |t| i64::from(t) + 1);
        let end = begin.saturating_add(1500);
        let mut texts = Vec::new();
        let mut current: Vec<i64> = Vec::new();
        let mut last_language: Option<String> = None;
        let mut first_time: Option<f64> = None;
        for &token in tokens {
            if self.special.contains(&token) {
                let text = self.decode(&[token])?;
                let units: Vec<u16> = text.encode_utf16().collect();
                let code = String::from_utf16_lossy(units.get(2..units.len().saturating_sub(2)).unwrap_or(&[]));
                if LANGUAGES.contains(&code.as_str()) {
                    if last_language.as_ref().is_some_and(|l| *l != code) {
                        texts.push(self.decode(&current)?);
                        current.clear();
                        first_time = None;
                    }
                    last_language = Some(code);
                }
            } else if token >= begin && token <= end {
                // `round((token - begin) * 0.02, 2)`: the time it marks.
                let time = latch_value::number::js_round(((token - begin) as f64 * 0.02) * 100.0) / 100.0;
                match first_time {
                    None => first_time = Some(time),
                    Some(t) if t == time => {}
                    Some(_) => {
                        texts.push(self.decode(&current)?);
                        current.clear();
                        first_time = None;
                    }
                }
            } else {
                current.push(token);
            }
        }
        if !current.is_empty() {
            texts.push(self.decode(&current)?);
        }
        Ok(texts.concat())
    }
}

/// `_retrieve_init_tokens`: `<|startoftranscript|>`, a multilingual model's language (English
/// unless given) and task, then `<|notimestamps|>`.
fn init_tokens(g: &Json) -> Result<Vec<i64>, String> {
    let mut init: Vec<Option<i64>> = vec![g["decoder_start_token_id"].as_i64()];
    if g["is_multilingual"].as_bool() == Some(true) {
        let language = g["language"].as_str().unwrap_or("en").to_lowercase();
        if !LANGUAGES.contains(&language.as_str()) {
            return Err(format!("Language \"{language}\" isn't in the native speech recognition yet"));
        }
        init.push(g["lang_to_id"][format!("<|{language}|>")].as_i64());
        init.push(g["task_to_id"][g["task"].as_str().unwrap_or("transcribe")].as_i64());
    } else if !g["language"].is_null() || !g["task"].is_null() {
        return Err("Cannot specify `task` or `language` for an English-only model.".into());
    }
    let no_timestamps = g["no_timestamps_token_id"].as_i64();
    if no_timestamps.is_some() && init.last().copied().flatten() != no_timestamps {
        init.push(no_timestamps);
    }
    Ok(init.into_iter().flatten().collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The DFT by its definition, to hold the chirp-z one to.
    fn dft(x: &[f64], bins: usize) -> Vec<f64> {
        let n = x.len() as f64;
        (0..bins)
            .flat_map(|k| {
                let (mut re, mut im) = (0.0, 0.0);
                for (t, &v) in x.iter().enumerate() {
                    let a = -2.0 * PI * k as f64 * t as f64 / n;
                    re += v * math::cos(a);
                    im += v * math::sin(a);
                }
                [re, im]
            })
            .collect()
    }

    #[test]
    fn the_chirp_z_fft_is_the_dft() {
        let x: Vec<f64> = (0..400).map(|i| ((i * 37 % 101) as f64 / 50.0) - 1.0).collect();
        let mut fft = Np2::new(400);
        let mut out = vec![0.0; 402];
        fft.real(&mut out, &x, 201);
        for (a, b) in out.iter().zip(dft(&x, 201)) {
            assert!((a - b).abs() < 1e-9, "{a} vs {b}");
        }
    }

    #[test]
    fn the_window_and_the_mel_bank_are_whisper_s() {
        let w = hann(400);
        assert_eq!((w[0], w[200]), (0.0, 1.0));
        let mel = mel_filter_bank(201, 80, 16000.0);
        assert_eq!((mel.len(), mel[0].len()), (80, 201));
        // Slaney-normalised triangles: the first filter peaks at bin 1 (25 Hz).
        assert!(mel[0][1] > 0.0 && mel[0][0] == 0.0 && mel[0][3] == 0.0);
        assert_eq!(reflect(1, 9), 1);
        assert_eq!(reflect(8, 9), 8);
    }

    #[test]
    fn init_tokens_for_english_and_multilingual_models() {
        let en = serde_json::json!({ "decoder_start_token_id": 50257, "no_timestamps_token_id": 50362, "is_multilingual": false, "language": null, "task": null });
        assert_eq!(init_tokens(&en).unwrap(), vec![50257, 50362]);
        let multi = serde_json::json!({ "decoder_start_token_id": 50258, "no_timestamps_token_id": 50363, "is_multilingual": true,
            "language": null, "task": null, "lang_to_id": { "<|en|>": 50259 }, "task_to_id": { "transcribe": 50359 } });
        assert_eq!(init_tokens(&multi).unwrap(), vec![50258, 50259, 50359, 50363]);
    }
}
