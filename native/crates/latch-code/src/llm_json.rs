//! LLM → JSON (`registry/ai/llm-json/node.ts`): asks the node's engine for one JSON object of a
//! shape, a JSON Schema or an example object, then reads the reply leniently and checks it. The
//! executor is ported here, on the LLM nodes' engines (`latch_net::chat`); the shape and the
//! reading are the app's own code, `shape.ts` and `@hackbuild/structured`'s `parseLooseJSON`,
//! bundled into `structured.js` and run in QuickJS, since they lean on JavaScript's objects: a
//! `__proto__` key in a shape sets a prototype, `in` sees `Object.prototype`'s members, keys keep
//! JavaScript's order, and the reader's regular expressions are JavaScript's.
//!
//! A node's shape stays in the runtime, by number ([`Shape`]), so its reply is checked against the
//! very object the schema was made into. One runtime serves every LLM → JSON node.
//!
//! What differs, on purpose: nesting deeper than QuickJS's stack fails with its message, not
//! V8's, as in [`crate::formats`].

use std::sync::{LazyLock, Mutex, PoisonError};

use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_net::chat::engines::{ChatRequest, Engine, engine_of, engine_state, start_on_engine};
use latch_net::chat::runs::Status;
use latch_net::chat::webllm::WebLlm;
use latch_value::number::{js_trim, to_js_string};
use latch_value::{Value, object};
use rquickjs::function::Args;
use rquickjs::{Context, Function, Object, Runtime};

use crate::js::{bridge, from_js, message, runtime, to_js};

/// The runtime's heap, shared by every LLM → JSON node.
pub const MEMORY_LIMIT: usize = 64 << 20;

const BUNDLE: &str = include_str!("structured.js");

/// The default shape: an example object.
const EXAMPLE: &str = r##"{"mood": "calm", "color": "#3366ff", "speed": 0.5}"##;

static STRUCTURED: LazyLock<Mutex<Result<Structured, String>>> = LazyLock::new(|| Mutex::new(Structured::new()));

struct Structured {
    // The runtime after the context (fields drop in order).
    context: Context,
    _runtime: Runtime,
}

impl Structured {
    fn new() -> Result<Structured, String> {
        let (runtime, context) = runtime(MEMORY_LIMIT).map_err(|e| e.to_string())?;
        context.with(|js| {
            js.eval::<(), _>(BUNDLE).map_err(|e| match e {
                rquickjs::Error::Exception => message(&js.catch()),
                e => e.to_string(),
            })
        })?;
        Ok(Structured { context, _runtime: runtime })
    }
}

/// Call one of `structured.entry.js`'s functions: its result, or the message it threw.
fn call(name: &str, args: &[Value]) -> Result<Value, String> {
    let structured = STRUCTURED.lock().unwrap_or_else(PoisonError::into_inner);
    let structured = structured.as_ref().map_err(Clone::clone)?;
    structured.context.with(|js| {
        let called = (|| -> rquickjs::Result<Value> {
            let bridge = bridge(&js)?;
            let f: Function = js.globals().get::<_, Object>("__latchStructured")?.get(name)?;
            let mut call = Args::new(js.clone(), args.len());
            for a in args {
                call.push_arg(to_js(&js, &bridge, a)?)?;
            }
            from_js(&bridge, f.call_arg(call)?)
        })();
        called.map_err(|e| match e {
            rquickjs::Error::Exception => message(&js.catch()),
            e => e.to_string(),
        })
    })
}

/// A node's shape: the schema the runtime holds (by number), and the schema as a value, for the
/// request. Dropped, the runtime lets it go.
struct Shape {
    id: Value,
    schema: Value,
}

impl Shape {
    /// `toSchema(input)`, or the message it threw.
    fn new(input: &Value) -> Result<Shape, String> {
        let made = call("shape", std::slice::from_ref(input))?;
        Ok(Shape { id: object::get(&made, "0").into_owned(), schema: object::get(&made, "1").into_owned() })
    }

    /// `parseLooseJSON(text)`, and when it found JSON, what in it doesn't fit (`problems`).
    fn read(&self, text: &str) -> Result<Option<(Value, Vec<String>)>, String> {
        let read = call("read", &[self.id.clone(), Value::from(text)])?;
        if read.is_nullish() {
            return Ok(None);
        }
        let issues = match object::get(&read, "1").as_ref() {
            Value::Array(items) => items.iter().map(to_js_string).collect(),
            _ => Vec::new(),
        };
        Ok(Some((object::get(&read, "0").into_owned(), issues)))
    }
}

impl Drop for Shape {
    fn drop(&mut self) {
        let _ = call("free", std::slice::from_ref(&self.id));
    }
}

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
            match Shape::new(&input) {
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
                    let node = ctx.node_id;
                    started = Some(ctx.shared::<WebLlm>().start(node));
                }
            }
        }
        self.pressed = pressed;

        let engine = engine_of(ctx);
        let reply = match engine {
            Engine::Gpu => started.unwrap_or_else(|| {
                let node = ctx.node_id;
                ctx.shared::<WebLlm>().state(node)
            }),
            _ => engine_state(ctx, engine),
        };
        let finished = reply.status == Status::Done && self.status != Status::Done;
        self.status = reply.status;
        if finished && let Some(shape) = &self.schema {
            match shape.read(&reply.text).map_err(NodeError::new)? {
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

#[cfg(test)]
mod tests {
    use super::*;

    /// A `__proto__` key in a shape, which the story can't replay (its request carries an object
    /// with a prototype, which recordings keep as opaque). As in V8 (the same bundle under Node
    /// gives these), the schema's properties take the key's schema as their prototype: it is
    /// required, but `in` always finds it, and it is never checked as a property.
    #[test]
    fn a_proto_key_in_a_shape_becomes_a_prototype() {
        let shape = Shape::new(&Value::from(r#"{"__proto__": {"type": "array"}, "a": 1}"#)).unwrap();
        let read = |text: &str| {
            shape.read(text).unwrap().map(|(v, issues)| (latch_value::json::stringify(&v).unwrap(), issues))
        };
        assert_eq!(read(r#"{"a": 2}"#), Some((r#"{"a":2}"#.into(), vec![])));
        assert_eq!(read(r#"{"a": "x"}"#), Some((r#"{"a":"x"}"#.into(), vec!["a should be number, not string".into()])));
        assert_eq!(read("{}"), Some(("{}".into(), vec!["a is missing".into()])));
        assert_eq!(read("no JSON here"), None);
    }

    /// A shape given up (a new one, or the node gone) leaves the runtime: reading against it
    /// then finds no schema.
    #[test]
    fn a_dropped_shape_is_freed() {
        let held = Shape::new(&Value::from(EXAMPLE)).unwrap();
        let id = held.id.clone();
        assert!(call("read", &[id.clone(), Value::from("{}")]).is_ok());
        drop(held);
        assert!(call("read", &[id, Value::from("{}")]).is_err());
    }
}
