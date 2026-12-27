//! LLM (registry/ai/llm/node.ts, its executor in packages/engine-ts/src/executors/webllm.ts): streams a reply into
//! Text on its engine. A page has all three; natively only your endpoint answers: this GPU loads and
//! finds no WebGPU, and Chrome's built-in model is unsupported.

use super::engines::{ChatRequest, Engine, engine_of, engine_state, start_on_engine, stop_reply};
use super::runs::Status;
use super::webllm::WebLlm;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, Value};

/// `String(ctx.inputs.get(id) ?? ctx.controls.get(id) ?? '')`.
fn text(ctx: &Ctx<'_>, id: &str) -> String {
    match (ctx.input(id), ctx.control(id)) {
        (v, _) if !v.is_nullish() => to_js_string(v),
        (_, v) if !v.is_nullish() => to_js_string(v),
        _ => String::new(),
    }
}

#[derive(Default)]
pub struct Llm {
    /// `llmTriggerPrev`.
    pressed: bool,
    /// `llmPrevStatus`, unset until the first frame.
    prev_status: Option<Status>,
    /// `llmStartError`: why the engine couldn't start, set at each start.
    start_error: Option<String>,
}

impl Node for Llm {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let engine = engine_of(ctx);
        if ctx.take_press("stop") {
            stop_reply(ctx);
        }
        let pressed = ctx.input("trigger").truthy();
        // The input's rising edge or the node's Generate button, read once (the button only
        // when there was no edge).
        let fire = (pressed && !self.pressed) || ctx.take_press("trigger");
        let mut started = None;
        if fire {
            let prompt = text(ctx, "prompt");
            let system = text(ctx, "system");
            if !prompt.is_empty() && engine != Engine::Gpu {
                let req = ChatRequest {
                    prompt,
                    system: Some(system),
                    max_tokens: to_number(&ctx.control_or("maxTokens", Value::Num(512.0))).floor(),
                    temperature: ctx.control_or("temperature", Value::Num(0.7)),
                    schema: None,
                    image: ctx.input("image").clone(),
                    messages: None,
                };
                self.start_error = Some(start_on_engine(ctx, engine, req).unwrap_or_default());
            } else if !prompt.is_empty() {
                let mut request = Map::new();
                request.insert(
                    "model".into(),
                    Value::Str(
                        Some(ctx.control("model")).filter(|m| m.truthy()).map_or_else(String::new, to_js_string),
                    ),
                );
                request.insert("prompt".into(), Value::Str(prompt));
                if !system.is_empty() {
                    request.insert("system".into(), Value::Str(system));
                }
                let max_tokens = to_number(&ctx.control_or("maxTokens", Value::Num(512.0))).floor();
                request.insert("maxTokens".into(), Value::Num(max_tokens));
                request.insert("temperature".into(), ctx.control_or("temperature", Value::Num(0.7)));
                let node = ctx.node_id;
                let (service, net, _) = ctx.shared_net::<WebLlm>();
                started = Some(service.start(node, net, &Value::object(request)));
            }
        }
        self.pressed = pressed;

        let state = match engine {
            Engine::Gpu => started.unwrap_or_else(|| {
                let node = ctx.node_id;
                let (service, net, _) = ctx.shared_net::<WebLlm>();
                service.state(node, net)
            }),
            _ => engine_state(ctx, engine),
        };
        let start_error = match engine {
            Engine::Gpu => "",
            _ => self.start_error.as_deref().unwrap_or(""),
        };
        let prev = self.prev_status.replace(state.status);
        let error = if !start_error.is_empty() {
            Value::from(start_error)
        } else if state.status == Status::Error {
            state.error.as_deref().map_or(Value::Null, Value::from)
        } else {
            Value::Null
        };
        Ok(outputs([
            ("text", Value::Str(state.text.clone())),
            ("generating", Value::Bool(state.busy())),
            // Done pulses for one frame on the change into Done.
            ("done", Value::Bool(state.status == Status::Done && prev != Some(Status::Done))),
            ("supported", Value::Bool(state.status != Status::Unsupported)),
            ("_error", error),
        ]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<Llm>("llm")];
