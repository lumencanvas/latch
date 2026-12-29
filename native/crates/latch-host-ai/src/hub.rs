//! A model's files from the Hugging Face hub, as transformers.js names and fetches them
//! (utils/hub.js, utils/model_registry/get_model_files.js), kept in the cache by their URL.

use serde_json::Value as Json;
use std::collections::BTreeMap;
use std::path::PathBuf;

/// `env.remoteHost` and `env.remotePathTemplate`'s defaults, which the app keeps.
fn url(model: &str, file: &str) -> String {
    format!("https://huggingface.co/{model}/resolve/main/{file}")
}

/// `DEFAULT_DTYPE_SUFFIX_MAPPING`.
pub fn suffix(dtype: &str) -> &'static str {
    match dtype {
        "fp16" => "_fp16",
        "int8" => "_int8",
        "uint8" => "_uint8",
        "q8" => "_quantized",
        "q4" => "_q4",
        "q2" => "_q2",
        "q1" => "_q1",
        "q4f16" => "_q4f16",
        "q2f16" => "_q2f16",
        "q1f16" => "_q1f16",
        "bnb4" => "_bnb4",
        _ => "",
    }
}

/// How far a model's files have come, as the worker reports a load: each file's percent, their
/// mean, at most 99 until the model is ready.
#[derive(Default)]
pub struct Progress {
    files: BTreeMap<String, f64>,
}

impl Progress {
    fn file(&mut self, name: &str, got: u64, whole: Option<u64>) -> f64 {
        let pct = match whole {
            Some(w) if w > 0 => (got as f64 / w as f64 * 100.0).min(100.0),
            _ => 0.0,
        };
        self.files.insert(name.to_owned(), pct);
        self.percent()
    }

    fn done(&mut self, name: &str) -> f64 {
        self.files.insert(name.to_owned(), 100.0);
        self.percent()
    }

    pub fn percent(&self) -> f64 {
        if self.files.is_empty() {
            return 0.0;
        }
        (self.files.values().sum::<f64>() / self.files.len() as f64).clamp(0.0, 99.0)
    }
}

/// A model's files as one load fetches them, reporting how far it is.
pub struct Fetch<'a> {
    pub model: &'a str,
    pub progress: Progress,
    pub report: &'a mut dyn FnMut(f64),
}

impl Fetch<'_> {
    /// `file` (a path in the repo), fetched the first time and kept.
    pub fn file(&mut self, file: &str) -> Result<PathBuf, String> {
        let u = url(self.model, file);
        let (progress, report) = (&mut self.progress, &mut *self.report);
        let path = latch_cache::fetch(&u, &mut |got, whole| report(progress.file(file, got, whole)))?;
        report(self.progress.done(file));
        Ok(path)
    }

    /// A file at its own URL (YOLO's weights), fetched the first time and kept, reporting the
    /// browser's whole percent (`Math.floor(loaded / total * 100)`).
    pub fn whole(&mut self, url: &str) -> Result<PathBuf, String> {
        let report = &mut *self.report;
        let path = latch_cache::fetch(url, &mut |got, whole| {
            if let Some(w) = whole.filter(|w| *w > 0) {
                report((got as f64 / w as f64 * 100.0).floor());
            }
        })?;
        Ok(path)
    }

    /// [`Fetch::whole`] of a file pinned by its SHA-256.
    pub fn pinned(&mut self, url: &str, sha256: &str) -> Result<PathBuf, String> {
        let report = &mut *self.report;
        latch_cache::fetch_pinned(url, sha256, &mut |got, whole| {
            if let Some(w) = whole.filter(|w| *w > 0) {
                report((got as f64 / w as f64 * 100.0).floor());
            }
        })
    }

    /// `file`, read as JSON.
    pub fn json(&mut self, file: &str) -> Result<Json, String> {
        let path = self.file(file)?;
        let text = std::fs::read_to_string(&path).map_err(|e| format!("Can't read {}: {e}", path.display()))?;
        serde_json::from_str(&text).map_err(|e| format!("{file} of {} isn't JSON: {e}", self.model))
    }

    /// Session `session`'s graph, `onnx/<base><suffix>.onnx`, with its external data beside it
    /// (`<name>_data`, `_data_1`…, as many as `transformers.js_config.use_external_data_format`
    /// says): the graph's path.
    pub fn onnx(&mut self, config: &Json, session: &str, base: &str, dtype: &str) -> Result<PathBuf, String> {
        let name = format!("{base}{}.onnx", suffix(dtype));
        let chunks = external_chunks(&config["transformers.js_config"]["use_external_data_format"], &name, session);
        let graph = self.file(&format!("onnx/{name}"))?;
        for i in 0..chunks {
            let data = if i == 0 { format!("{name}_data") } else { format!("{name}_data_{i}") };
            self.file(&format!("onnx/{data}"))?;
        }
        Ok(graph)
    }
}

/// `resolveExternalDataFormat(config, fullName, fileName)`.
fn external_chunks(config: &Json, full_name: &str, file_name: &str) -> u32 {
    let n = |v: &Json| match v {
        Json::Bool(b) => u32::from(*b),
        Json::Number(n) => n.as_f64().map_or(0, |n| n.max(0.0) as u32),
        _ => 0,
    };
    match config {
        Json::Object(m) => m.get(full_name).or_else(|| m.get(file_name)).map_or(0, n),
        v => n(v),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_data_is_counted_as_transformers_js_counts_it() {
        let c = serde_json::json!({ "model_q4.onnx": 2, "decoder": true });
        assert_eq!(external_chunks(&c, "model_q4.onnx", "model"), 2);
        assert_eq!(external_chunks(&c, "decoder_fp16.onnx", "decoder"), 1);
        assert_eq!(external_chunks(&c, "other.onnx", "other"), 0);
        assert_eq!(external_chunks(&serde_json::json!(true), "x.onnx", "x"), 1);
        assert_eq!(external_chunks(&Json::Null, "x.onnx", "x"), 0);
        assert_eq!(suffix("q8"), "_quantized");
        assert_eq!(suffix("fp32"), "");
    }

    #[test]
    fn progress_is_the_mean_of_the_files_below_100() {
        let mut p = Progress::default();
        assert_eq!(p.file("a", 50, Some(100)), 50.0);
        assert_eq!(p.done("a"), 99.0);
        assert_eq!(p.file("b", 0, None), 50.0);
    }
}
