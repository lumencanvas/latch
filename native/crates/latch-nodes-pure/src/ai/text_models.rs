//! The one-shot text models on the AI service (registry/ai/sentiment-analysis, text-generation,
//! feature-extraction, text-transformation): each a worker call through `runModelInference`
//! ([`super::infer`]).

use super::infer::{self, Ask};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::js_trim;

pub const NODES: &[Ported] = &[
    Ported::new::<Sentiment>("sentiment-analysis"),
    Ported::new::<TextGeneration>("text-generation"),
    Ported::new::<FeatureExtraction>("feature-extraction"),
    Ported::new::<TextTransformation>("text-transformation"),
];

/// `x.toLowerCase()` of a value that should be text, or the TypeError calling it throws.
fn lower(v: &Value, what: &str) -> Result<String, NodeError> {
    match v {
        Value::Str(s) => Ok(latch_value::jsstr::to_lower(s)),
        Value::Undefined | Value::Null => Err(NodeError::new(format!(
            "Cannot read properties of {} (reading 'toLowerCase')",
            if matches!(v, Value::Null) { "null" } else { "undefined" }
        ))),
        _ => Err(NodeError::new(format!("{what}.toLowerCase is not a function"))),
    }
}

/// `v.label`, `v.score` of an answer's entry.
fn field(v: &Value, key: &str) -> Result<Value, NodeError> {
    match v {
        Value::Object(o) => Ok(o.get(key).cloned().unwrap_or(Value::Undefined)),
        Value::Undefined | Value::Null => Err(NodeError::new(format!(
            "Cannot read properties of {} (reading '{key}')",
            if matches!(v, Value::Null) { "null" } else { "undefined" }
        ))),
        _ => Ok(Value::Undefined),
    }
}

/// `sentimentAnalysisExecutor`.
#[derive(Default)]
pub struct Sentiment;

impl Node for Sentiment {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        // ctx.str: a wired number is text too; anything else is none.
        let text = ctx.str("text", "");
        let trigger = ctx.input("trigger").clone();
        let model = infer::model_id(ctx);
        let (module, net, now) = infer::module(ctx, "sentiment-analysis")?;

        // Run on an explicit trigger or when the (non-empty) text changes.
        let text_changed = text != module.cached(&id).last_text.clone().unwrap_or_default();
        let fired = module.trigger_fired(&id, &trigger);
        let blank = js_trim(&text).is_empty();
        let should_run = !blank && (fired || text_changed);

        let mut out = Outputs::new();
        let ask = Ask { node: &id, model: &model, task: "sentiment-analysis", not_loaded: None, remote: false };
        let outcome = infer::run(
            module,
            net,
            &mut out,
            &ask,
            should_run,
            now,
            infer::worker(&ask, "analyzeSentiment", || vec![Value::Str(text.clone())]),
        );
        if outcome.started {
            module.cached(&id).last_text = Some(text.clone());
        }

        // Empty or blank text zeroes the outputs; otherwise the latest answer.
        let results = if blank {
            Vec::new()
        } else {
            match outcome.result {
                Some(Value::Array(a)) => a.to_vec(),
                None | Some(Value::Undefined | Value::Null) => Vec::new(),
                Some(_) => return Err(NodeError::new("results is not iterable")),
            }
        };
        let (mut positive, mut negative) = (Value::Num(0.0), Value::Num(0.0));
        for r in &results {
            let label = lower(&field(r, "label")?, "r.label")?;
            if label.contains("positive") {
                positive = field(r, "score")?;
            } else if label.contains("negative") {
                negative = field(r, "score")?;
            }
        }
        let first = |key: &str| match results.first() {
            Some(r) => field(r, key).map(|v| if matches!(v, Value::Undefined | Value::Null) { None } else { Some(v) }),
            None => Ok(None),
        };
        out.insert("sentiment".into(), first("label")?.unwrap_or(Value::Str(String::new())));
        out.insert("score".into(), first("score")?.unwrap_or(Value::Num(0.0)));
        out.insert("positive".into(), positive);
        out.insert("negative".into(), negative);
        Ok(out)
    }
}

/// `textGenerationExecutor`.
#[derive(Default)]
pub struct TextGeneration;

/// `prompt.trim()` of whatever the prompt is, or the TypeError it throws.
fn trimmed(prompt: &Value) -> Result<String, NodeError> {
    match prompt {
        Value::Str(s) => Ok(js_trim(s).to_owned()),
        Value::Undefined | Value::Null => Err(NodeError::new(format!(
            "Cannot read properties of {} (reading 'trim')",
            if matches!(prompt, Value::Null) { "null" } else { "undefined" }
        ))),
        _ => Err(NodeError::new("prompt.trim is not a function")),
    }
}

/// `x ?? fallback`.
fn or(v: &Value, fallback: Value) -> Value {
    if matches!(v, Value::Undefined | Value::Null) { fallback } else { v.clone() }
}

impl Node for TextGeneration {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let trigger = ctx.input("trigger").clone();
        // The prompt: the input, else a trigger that is text, else the control.
        let mut prompt = or(ctx.input("prompt"), Value::Str(String::new()));
        if !prompt.truthy()
            && let Value::Str(t) = &trigger
            && !js_trim(t).is_empty()
        {
            prompt = trigger.clone();
        }
        if !prompt.truthy() {
            prompt = or(ctx.control("prompt"), Value::Str(String::new()));
        }
        let max_tokens = or(ctx.control("maxTokens"), Value::Num(50.0));
        let temperature = or(ctx.control("temperature"), Value::Num(0.7));
        let model = infer::model_id(ctx);
        let (module, net, now) = infer::module(ctx, "text-generation")?;

        // Generate only on an explicit trigger carrying a non-empty prompt.
        let triggered = module.trigger_fired(&id, &trigger);
        let should_run = triggered && !trimmed(&prompt)?.is_empty();
        let mut out = Outputs::new();
        let ask = Ask { node: &id, model: &model, task: "text-generation", not_loaded: None, remote: false };
        let outcome = infer::run(
            module,
            net,
            &mut out,
            &ask,
            should_run,
            now,
            infer::worker(&ask, "generateText", || {
                let mut options = latch_value::Map::new();
                options.insert("maxLength".into(), max_tokens);
                options.insert("temperature".into(), temperature);
                vec![prompt.clone(), Value::Object(options.into())]
            }),
        );
        // An explicit empty-prompt trigger clears the text; otherwise the latest generation.
        let text = if triggered && trimmed(&prompt)?.is_empty() {
            Value::Str(String::new())
        } else {
            or(&outcome.result.unwrap_or(Value::Undefined), Value::Str(String::new()))
        };
        out.insert("text".into(), text);
        Ok(out)
    }
}

/// `featureExtractionExecutor`: the text's embedding, run as Sentiment runs.
#[derive(Default)]
pub struct FeatureExtraction;

impl Node for FeatureExtraction {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let text = ctx.str("text", "");
        let trigger = ctx.input("trigger").clone();
        let model = infer::model_id(ctx);
        let (module, net, now) = infer::module(ctx, "feature-extraction")?;

        let text_changed = text != module.cached(&id).last_text.clone().unwrap_or_default();
        let fired = module.trigger_fired(&id, &trigger);
        let blank = js_trim(&text).is_empty();
        let should_run = !blank && (fired || text_changed);

        let mut out = Outputs::new();
        let ask = Ask { node: &id, model: &model, task: "feature-extraction", not_loaded: None, remote: false };
        let outcome = infer::run(
            module,
            net,
            &mut out,
            &ask,
            should_run,
            now,
            infer::worker(&ask, "extractFeatures", || vec![Value::Str(text.clone())]),
        );
        if outcome.started {
            module.cached(&id).last_text = Some(text.clone());
        }
        // Empty or blank text clears the embedding; otherwise the latest.
        let embedding = if blank {
            Value::array(Vec::new())
        } else {
            or(&outcome.result.unwrap_or(Value::Undefined), Value::array(Vec::new()))
        };
        let dimensions = match &embedding {
            Value::Array(a) => Value::Num(a.len() as f64),
            Value::F32(f) => Value::Num(f.len() as f64),
            Value::Str(s) => Value::Num(s.encode_utf16().count() as f64),
            _ => Value::Undefined,
        };
        out.insert("embedding".into(), embedding);
        out.insert("dimensions".into(), dimensions);
        Ok(out)
    }
}

/// `textTransformationExecutor`: summarize, translate or paraphrase on a T5-style model.
#[derive(Default)]
pub struct TextTransformation;

/// `asText(v)`: text, a number or a boolean as text; anything else none.
fn as_text(v: &Value) -> String {
    match v {
        Value::Str(s) => s.clone(),
        Value::Num(n) => latch_value::number::number_to_string(*n),
        Value::Bool(b) => b.to_string(),
        _ => String::new(),
    }
}

impl Node for TextTransformation {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let trigger = ctx.input("trigger").clone();
        let mut text = as_text(ctx.input("text"));
        if text.is_empty() {
            text = as_text(ctx.control("text"));
        }
        let task = or(ctx.control("task"), Value::Str("summarize".into()));
        let max_tokens = or(ctx.control("maxTokens"), Value::Num(100.0));
        let prompt = match &task {
            Value::Str(t) if t == "summarize" => format!("summarize: {text}"),
            Value::Str(t) if t == "translate" => format!("translate English to French: {text}"),
            Value::Str(t) if t == "paraphrase" => format!("paraphrase: {text}"),
            _ => text.clone(),
        };
        let model = infer::model_id(ctx);
        let (module, net, now) = infer::module(ctx, "text-transformation")?;

        // Only on an explicit trigger carrying non-empty text.
        let triggered = module.trigger_fired(&id, &trigger);
        let blank = js_trim(&text).is_empty();
        let should_run = triggered && !blank;
        let mut out = Outputs::new();
        let ask = Ask { node: &id, model: &model, task: "text2text-generation", not_loaded: None, remote: false };
        let outcome = infer::run(
            module,
            net,
            &mut out,
            &ask,
            should_run,
            now,
            infer::worker(&ask, "text2text", || {
                let mut options = latch_value::Map::new();
                options.insert("maxLength".into(), max_tokens);
                vec![Value::Str(prompt.clone()), Value::Object(options.into())]
            }),
        );
        let result = if blank {
            Value::Str(String::new())
        } else {
            or(&outcome.result.unwrap_or(Value::Undefined), Value::Str(String::new()))
        };
        out.insert("result".into(), result);
        Ok(out)
    }
}
