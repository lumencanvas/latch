//! LLM → JSON (`registry/ai/llm-json/node.ts`): asks the node's engine for one JSON object of a
//! shape, a JSON Schema or an example object, then reads the reply leniently and checks it. The
//! executor is ported here, on the LLM nodes' engines (`latch_net::chat`); the shape and the
//! reading are the app's own code, `shape.ts` and `@hackbuild/structured`'s `parseLooseJSON`,
//! run as JavaScript, since they lean on its objects: a
//! `__proto__` key in a shape sets a prototype, `in` sees `Object.prototype`'s members, keys keep
//! JavaScript's order, and the reader's regular expressions are JavaScript's.

use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_net::chat::engines::{ChatRequest, Engine, engine_of, engine_state, start_on_engine, stop_reply};
use latch_net::chat::runs::Status;
use latch_net::chat::webllm::WebLlm;
use latch_value::number::js_trim;
use latch_value::{Map, Value};

use crate::engine::structured::Shape;

/// The default shape: an example object.
const EXAMPLE: &str = r##"{"mood": "calm", "color": "#3366ff", "speed": 0.5}"##;

/// `jsonStates`: per node, disposed on Stop.
pub struct LlmJson {
    pressed: bool,
    status: Status,
    schema: Option<Shape>,
    json: Value,
    valid: bool,
    error: String,
}

impl Default for LlmJson {
    fn default() -> Self {
        LlmJson {
            pressed: false,
            status: Status::Idle,
            schema: None,
            json: Value::Null,
            valid: false,
            error: String::new(),
        }
    }
}

impl Node for LlmJson {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if ctx.take_press("stop") {
            stop_reply(ctx);
        }
        let pressed = ctx.input("trigger").truthy();
        let mut started = None;
        if (pressed && !self.pressed) || ctx.take_press("trigger") {
            let prompt = ctx.str("prompt", "");
            // `wired ?? ctx.controls.get('shape') ?? EXAMPLE`.
            let input = [ctx.input("shape"), ctx.control("shape")]
                .into_iter()
                .find(|v| !v.is_nullish())
                .cloned()
                .unwrap_or_else(|| Value::from(EXAMPLE));
            match Shape::new(ctx, &input) {
                Ok(shape) => {
                    self.schema = Some(shape);
                    self.error = if prompt.is_empty() { "Give a prompt".into() } else { String::new() };
                }
                Err(e) => {
                    self.schema = None;
                    self.error = format!("Shape: {e}");
                }
            }
            let engine = engine_of(ctx);
            if let Some(shape) = self.schema.as_ref().filter(|_| !prompt.is_empty()) {
                if engine != Engine::Gpu {
                    // The endpoint takes the schema natively, falling back to words when refused.
                    let system = ctx.wired_or_typed("system", "");
                    let req = ChatRequest {
                        prompt,
                        system: Some(system),
                        max_tokens: ctx.num("maxTokens", 256.0).floor(),
                        temperature: Value::Num(ctx.num("temperature", 0.3)),
                        schema: Some(shape.schema.clone()),
                        image: Value::Undefined,
                        messages: None,
                    };
                    if let Some(why) = start_on_engine(ctx, engine, req) {
                        self.error = why;
                    }
                } else {
                    let mut request = Map::new();
                    request.insert("model".into(), Value::Str(ctx.str("model", "")));
                    request.insert("prompt".into(), Value::Str(prompt));
                    let system = ctx.wired_or_typed("system", "");
                    if !system.is_empty() {
                        request.insert("system".into(), Value::Str(system));
                    }
                    request.insert("maxTokens".into(), Value::Num(ctx.num("maxTokens", 256.0).floor()));
                    request.insert("temperature".into(), Value::Num(ctx.num("temperature", 0.3)));
                    request.insert("schema".into(), shape.schema.clone());
                    let node = ctx.node_id;
                    let (service, net, _) = ctx.shared_net::<WebLlm>();
                    started = Some(service.start(node, net, &Value::object(request)));
                }
            }
        }
        self.pressed = pressed;

        let engine = engine_of(ctx);
        let reply = match engine {
            Engine::Gpu => started.unwrap_or_else(|| {
                let node = ctx.node_id;
                let (service, net, _) = ctx.shared_net::<WebLlm>();
                service.state(node, net)
            }),
            _ => engine_state(ctx, engine),
        };
        let finished = reply.status == Status::Done && self.status != Status::Done;
        self.status = reply.status;
        if finished && let Some(shape) = &self.schema {
            match shape.read(ctx, &reply.text).map_err(NodeError::new)? {
                None => {
                    self.valid = false;
                    self.error = if js_trim(&reply.text).is_empty() {
                        "The reply was empty"
                    } else {
                        "The reply had no JSON object"
                    }
                    .into();
                }
                Some((value, issues)) => {
                    self.valid = issues.is_empty();
                    if self.valid {
                        // JSON only ever holds a whole object; Text has the raw reply.
                        self.json = value;
                    }
                    self.error = issues.into_iter().take(3).collect::<Vec<_>>().join("; ");
                }
            }
        }
        if reply.status == Status::Error
            && let Some(e) = reply.error.as_deref().filter(|e| !e.is_empty())
        {
            self.error = e.to_owned();
        }

        Ok(outputs([
            ("json", self.json.clone()),
            ("valid", Value::Bool(self.valid)),
            ("text", Value::Str(reply.text.clone())),
            ("error", Value::Str(self.error.clone())),
            ("generating", Value::Bool(reply.busy())),
            ("done", Value::Bool(finished)),
            ("supported", Value::Bool(reply.status != Status::Unsupported)),
            ("_error", if self.error.is_empty() { Value::Null } else { Value::Str(self.error.clone()) }),
        ]))
    }

    fn dispose(&mut self, _net: &mut dyn Net) {
        *self = LlmJson::default();
    }
}

pub const NODES: &[Ported] = &[Ported::new::<LlmJson>("llm-json")];
