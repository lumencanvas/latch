//! Kokoro 82M as kokoro-js 1.2.1 runs it: the same phonemes, tokens and weights (Apache-2.0, 92 MB),
//! on ONNX Runtime.

use crate::reading::{ESPEAK, Reader, Segment};
use crate::{Engine, Manner};
use latch_host_ai::{Fetch, Graph, Progress, Tensorish};
use std::collections::HashMap;

const MODEL: &str = "onnx-community/Kokoro-82M-v1.0-ONNX";
/// The app's: `@hackbuild/speak` asks for q8 off the GPU.
const DTYPE: &str = "q8";
/// The most tokens it takes, the two around the text with them (`model_max_length`).
const MAX_TOKENS: usize = 512;
/// A voice's style has this many values, a row for each length of text.
const STYLE: usize = 256;

/// What a person running it is told once, as the app says before it loads.
const NOTICE: &str = "latch: Kokoro turns text into sounds with eSpeak NG, licensed GPL-3.0-or-later; \
it's fetched, not part of latch (its source: https://github.com/xenova/phonemizer.js and \
https://github.com/espeak-ng/espeak-ng)";

pub struct Kokoro {
    reader: Reader,
    graph: Graph,
    vocab: HashMap<char, i64>,
    styles: HashMap<String, Vec<f32>>,
}

impl Engine for Kokoro {
    const NAME: &'static str = "kokoro";
    const RATE: u32 = 24_000;

    /// Loads it, and starts its reader's eSpeak NG.
    fn load(report: &mut dyn FnMut(f64)) -> Result<Kokoro, String> {
        eprintln!("{NOTICE}");
        let reader = Reader::new()?;
        let source = latch_cache::fetch_pinned(ESPEAK.0, ESPEAK.1, &mut |_, _| ())?;
        let source = std::fs::read_to_string(&source).map_err(|e| format!("Can't read {}: {e}", source.display()))?;
        reader.start_espeak(&source)?;
        // (The small files first, so the percentage is the model's own.)
        let mut fetch = Fetch { model: MODEL, progress: Progress::default(), report: &mut |_| () };
        let tokenizer = fetch.json("tokenizer.json")?;
        let vocab = tokenizer["model"]["vocab"].as_object().ok_or("Kokoro's tokenizer has no vocabulary")?;
        let vocab = vocab.iter().filter_map(|(k, v)| Some((k.chars().next()?, v.as_i64()?))).collect();
        let config = fetch.json("config.json")?;
        let mut fetch = Fetch { model: MODEL, progress: Progress::default(), report };
        let graph = Graph::file(&fetch.onnx(&config, "model", "model", DTYPE)?)?;
        Ok(Kokoro { reader, graph, vocab, styles: HashMap::new() })
    }

    fn segments(&self, text: &str) -> Result<Vec<Segment>, String> {
        self.reader.segments(text, None)
    }

    fn say(&mut self, text: &str, manner: &Manner, out: &mut dyn FnMut(&[f32]) -> bool) -> Result<(), String> {
        out(&self.make(text, &manner.voice, manner.rate)?);
        Ok(())
    }
}

impl Kokoro {
    /// `text` said by `voice` at `speed`.
    fn make(&mut self, text: &str, voice: &str, speed: f64) -> Result<Vec<f32>, String> {
        // `KokoroTTS.generate`: the voice's first letter is its language.
        let known = voice.len() > 3
            && matches!(voice.as_bytes(), [b'a' | b'b', b'f' | b'm', b'_', name @ ..] if name.iter().all(u8::is_ascii_lowercase));
        if !known {
            return Err(format!("There's no Kokoro voice {voice:?}"));
        }
        let tokens = self.tokens(&self.reader.kokoro(text, &voice[..1])?);
        let said = tokens.len();
        let style = self.style(voice)?;
        let row = STYLE * said.saturating_sub(2).min(509);
        let style = style.get(row..row + STYLE).ok_or_else(|| format!("The voice {voice} is too short"))?;
        let inputs = [
            ("input_ids", Tensorish::i64(&[1, said], tokens)),
            ("style", Tensorish::f32(&[1, STYLE], style.to_vec())),
            ("speed", Tensorish::f32(&[1], vec![speed as f32])),
        ];
        let feeds: Vec<(&str, &Tensorish)> = inputs.iter().map(|(n, t)| (*n, t)).collect();
        let out = Graph::output(self.graph.run(&feeds)?, "waveform")?;
        Ok(out.floats("waveform")?.1)
    }

    /// The tokenizer's: a token a letter, those it doesn't know left out, `$` (0) at both ends, cut to
    /// what the model takes.
    fn tokens(&self, phonemes: &str) -> Vec<i64> {
        let known = phonemes.chars().filter_map(|c| self.vocab.get(&c).copied());
        std::iter::once(0).chain(known.take(MAX_TOKENS - 2)).chain([0]).collect()
    }

    fn style(&mut self, voice: &str) -> Result<&[f32], String> {
        if !self.styles.contains_key(voice) {
            let mut fetch = Fetch { model: MODEL, progress: Progress::default(), report: &mut |_| () };
            let path = fetch.file(&format!("voices/{voice}.bin"))?;
            let bytes = std::fs::read(&path).map_err(|e| format!("Can't read {}: {e}", path.display()))?;
            let values = bytes.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
            self.styles.insert(voice.to_owned(), values);
        }
        Ok(&self.styles[voice])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What it reads and says of each line of `LATCH_VOICE_LINES` (`voice<tab>text`), into
    /// `LATCH_VOICE_OUT`: `<n>.json` (its phonemes, tokens and how long it took) and `<n>.f32`. It
    /// fetches the model if it isn't kept.
    #[test]
    #[ignore = "it fetches Kokoro (93 MB)"]
    fn it_says_lines() {
        let env = |n: &str| std::env::var(n).unwrap_or_else(|_| panic!("set {n}"));
        let out = std::path::PathBuf::from(env("LATCH_VOICE_OUT"));
        let mut kokoro = Kokoro::load(&mut |_| ()).unwrap();
        for (n, line) in std::fs::read_to_string(env("LATCH_VOICE_LINES")).unwrap().lines().enumerate() {
            let (voice, text) = line.split_once('\t').unwrap();
            let began = std::time::Instant::now();
            let phonemes = kokoro.reader.kokoro(text, &voice[..1]).unwrap();
            let read = began.elapsed().as_secs_f64();
            let samples = kokoro.make(text, voice, 1.0).unwrap();
            let took = began.elapsed().as_secs_f64() - read;
            let said = serde_json::json!({
                "phonemes": phonemes, "tokens": kokoro.tokens(&phonemes), "read": read, "said": took,
                "seconds": samples.len() as f64 / f64::from(Kokoro::RATE),
            });
            std::fs::write(out.join(format!("{n}.json")), said.to_string()).unwrap();
            let bytes: Vec<u8> = samples.iter().flat_map(|v| v.to_le_bytes()).collect();
            std::fs::write(out.join(format!("{n}.f32")), bytes).unwrap();
        }
    }
}
