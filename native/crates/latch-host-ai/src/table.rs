//! The app's model table (`native/defs/ai-models.json`, written from services/ai/ by the defs
//! test): each task's default model, and each model's ladder of devices and precisions.

use serde_json::Value as Json;
use std::collections::BTreeMap;
use std::sync::OnceLock;

const TABLE: &str = include_str!("../../../defs/ai-models.json");

/// A rung's precision: one for every file, or one per session (`{ vision_encoder: 'q8', … }`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Dtype {
    One(String),
    PerSession(BTreeMap<String, String>),
}

impl Dtype {
    /// The precision of `session` (transformers.js's `selectDtype`): a per-session map without it
    /// falls to the CPU's default, q8.
    pub fn of(&self, session: &str) -> &str {
        match self {
            Dtype::One(d) => d,
            Dtype::PerSession(m) => m.get(session).map_or("q8", String::as_str),
        }
    }
}

/// A model's entry.
#[derive(Debug, Clone)]
pub struct Model {
    pub id: String,
    pub task: String,
    /// The precisions to try on the CPU, in order (the ladder's 'wasm' rungs).
    pub cpu: Vec<Dtype>,
    /// `load.promptFormat` ('chat', 'completion'), for text generation.
    pub prompt_format: Option<String>,
}

struct Table {
    defaults: BTreeMap<String, String>,
    models: BTreeMap<String, Model>,
}

fn table() -> &'static Table {
    static T: OnceLock<Table> = OnceLock::new();
    T.get_or_init(|| {
        let json: Json = serde_json::from_str(TABLE).expect("native/defs/ai-models.json is JSON");
        let defaults = json["defaults"]
            .as_object()
            .map(|m| m.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned()))).collect())
            .unwrap_or_default();
        let models = json["models"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| {
                let id = m["id"].as_str()?.to_owned();
                let cpu = m["ladder"]
                    .as_array()?
                    .iter()
                    .filter(|r| r["device"] == "wasm")
                    .filter_map(|r| dtype(&r["dtype"]))
                    .collect();
                let model = Model {
                    id: id.clone(),
                    task: m["task"].as_str()?.to_owned(),
                    cpu,
                    prompt_format: m["load"]["promptFormat"].as_str().map(str::to_owned),
                };
                Some((id, model))
            })
            .collect();
        Table { defaults, models }
    })
}

fn dtype(v: &Json) -> Option<Dtype> {
    match v {
        Json::String(s) => Some(Dtype::One(s.clone())),
        Json::Object(m) => {
            Some(Dtype::PerSession(m.iter().filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned()))).collect()))
        }
        _ => None,
    }
}

/// `model`, or `task`'s default where it's '' (`getDefaultModel`).
pub fn resolve(task: &str, model: &str) -> String {
    if model.is_empty() { table().defaults.get(task).cloned().unwrap_or_default() } else { model.to_owned() }
}

/// `id`'s entry; a model the table doesn't list gets the fallback ladder's CPU rungs (q8, then
/// fp32), as `ladderOf` gives it.
pub fn model(id: &str, task: &str) -> Model {
    table().models.get(id).cloned().unwrap_or_else(|| Model {
        id: id.to_owned(),
        task: task.to_owned(),
        cpu: vec![Dtype::One("q8".into()), Dtype::One("fp32".into())],
        prompt_format: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_table_gives_defaults_and_cpu_rungs() {
        assert_eq!(resolve("depth-estimation", ""), "onnx-community/depth-anything-v2-small");
        assert_eq!(resolve("depth-estimation", "x/y"), "x/y");
        let depth = model("onnx-community/depth-anything-v2-small", "depth-estimation");
        assert_eq!(depth.cpu, vec![Dtype::One("q8".into()), Dtype::One("fp32".into())]);
        let vlm = model("HuggingFaceTB/SmolVLM-256M-Instruct", "image-text-to-text");
        assert_eq!(vlm.cpu.len(), 1);
        assert_eq!((vlm.cpu[0].of("vision_encoder"), vlm.cpu[0].of("decoder_model_merged")), ("q8", "q4"));
        assert_eq!(vlm.cpu[0].of("absent"), "q8");
    }
}
