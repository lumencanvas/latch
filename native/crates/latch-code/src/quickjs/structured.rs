//! LLM → JSON's shape and the reading of its replies in QuickJS: `shape.ts` and
//! `@hackbuild/structured`'s `parseLooseJSON`, bundled into `structured.js`.
//!
//! A node's shape stays in the runtime, by number ([`Shape`]), so its reply is checked against the
//! very object the schema was made into. One runtime serves every LLM → JSON node.
//!
//! What differs, on purpose: nesting deeper than QuickJS's stack fails with its message, not
//! V8's, as in [`super::formats`].

use std::sync::{LazyLock, Mutex, PoisonError};

use latch_core::Ctx;
use latch_value::number::to_js_string;
use latch_value::{Value, object};
use rquickjs::function::Args;
use rquickjs::{Context, Function, Object, Runtime};

use crate::js::{bridge, from_js, message, runtime, to_js};

/// The runtime's heap, shared by every LLM → JSON node.
pub const MEMORY_LIMIT: usize = 64 << 20;

const BUNDLE: &str = include_str!("../structured.js");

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
pub struct Shape {
    id: Value,
    pub schema: Value,
}

impl Shape {
    /// `toSchema(input)`, or the message it threw.
    pub fn new(_ctx: &mut Ctx<'_>, input: &Value) -> Result<Shape, String> {
        Shape::of(input)
    }

    fn of(input: &Value) -> Result<Shape, String> {
        let made = call("shape", std::slice::from_ref(input))?;
        Ok(Shape { id: object::get(&made, "0").into_owned(), schema: object::get(&made, "1").into_owned() })
    }

    /// `parseLooseJSON(text)`, and when it found JSON, what in it doesn't fit (`problems`).
    pub fn read(&self, _ctx: &mut Ctx<'_>, text: &str) -> Result<Option<(Value, Vec<String>)>, String> {
        self.parse(text)
    }

    fn parse(&self, text: &str) -> Result<Option<(Value, Vec<String>)>, String> {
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

#[cfg(test)]
mod tests {
    use super::*;

    /// A `__proto__` key in a shape, which the story can't replay (its request carries an object
    /// with a prototype, which recordings keep as opaque). As in V8 (the same bundle under Node
    /// gives these), the schema's properties take the key's schema as their prototype: it is
    /// required, but `in` always finds it, and it is never checked as a property.
    #[test]
    fn a_proto_key_in_a_shape_becomes_a_prototype() {
        let shape = Shape::of(&Value::from(r#"{"__proto__": {"type": "array"}, "a": 1}"#)).unwrap();
        let read = |text: &str| {
            shape.parse(text).unwrap().map(|(v, issues)| (latch_value::json::stringify(&v).unwrap(), issues))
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
        let held = Shape::of(&Value::from(r#"{"mood": "calm"}"#)).unwrap();
        let id = held.id.clone();
        assert!(call("read", &[id.clone(), Value::from("{}")]).is_ok());
        drop(held);
        assert!(call("read", &[id, Value::from("{}")]).is_err());
    }
}
