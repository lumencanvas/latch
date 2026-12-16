//! The data-format nodes CSV, XML and YAML (`registry/data/{csv,xml,yaml}/node.ts`), on the app's
//! own parsing code: `services/data/formats.ts` and the libraries it loads (papaparse,
//! fast-xml-parser, yaml), bundled into `formats.js` and run in QuickJS. A document reads and
//! writes as it does in the app, the libraries' quirks and error messages included, which no
//! Rust parser would match (YAML's `yes`, papaparse's typing of `1e3` and `0x10`, which entities
//! XML decodes). The executors are ported here; only formats.ts runs as JavaScript.
//!
//! One runtime serves every format node, made the first time one runs, as the app loads each
//! library once and shares it.
//!
//! What differs, on purpose:
//! - **No loading frame.** The app loads a format's library the first time a node needs it, and
//!   the node outputs its defaults until it has (a frame or two). Here the libraries are in the
//!   binary, ready from the first frame.
//! - **A memory limit.** The runtime has [`MEMORY_LIMIT`] of heap; a parse that needs more fails
//!   with QuickJS's out-of-memory message on the error output. Nesting deeper than QuickJS's
//!   stack (about V8's depth, not exactly) fails with its message, not V8's.
//! - `console` is silent: yaml warns there about tags it doesn't know.
//!
//! The bundle holds the libraries' browser builds, as the app's does: YAML's `!!binary` reads into
//! bytes through `atob`. (Under Node, where the vector recorder runs, yaml makes a `Buffer`
//! instead, so the stories leave it out.)
//!
//! formats.js is generated, with the libraries' licences at its top: `npm run native:formats`
//! rebuilds it from `formats.entry.js` (tests/unit/native/formatsBundle.test.ts, which fails
//! while the one checked in is out of date).

use std::sync::{Arc, LazyLock, Mutex, PoisonError};

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::js_trim;
use latch_value::{Map, Value, same_value};
use rquickjs::function::Args;
use rquickjs::{Array, Context, Function, Object, Promise, Runtime};

use crate::js::{bridge, from_js, message, runtime, to_js};

/// The runtime's heap, shared by every format node.
pub const MEMORY_LIMIT: usize = 256 << 20;

const BUNDLE: &str = include_str!("formats.js");

/// The format runtime, or why it couldn't be made.
static FORMATS: LazyLock<Mutex<Result<Formats, String>>> = LazyLock::new(|| Mutex::new(Formats::new()));

struct Formats {
    /// `formatLoadError` for each format that has one.
    load_errors: Map,
    // The runtime after the context (fields drop in order).
    context: Context,
    _runtime: Runtime,
}

impl Formats {
    fn new() -> Result<Formats, String> {
        let (runtime, context) = runtime(MEMORY_LIMIT).map_err(|e| e.to_string())?;
        let load_errors = context.with(|js| {
            let made = (|| -> rquickjs::Result<Map> {
                js.eval::<(), _>(BUNDLE)?;
                js.globals().get::<_, Promise>("__latchFormatsReady")?.finish::<()>()?;
                let api: Object = js.globals().get("__latchFormats")?;
                let mut errors = Map::new();
                for pair in api.get::<_, Function>("loadErrors")?.call::<_, Array>(())?.iter::<Array>() {
                    let pair = pair?;
                    if let Some(e) = pair.get::<Option<String>>(1)? {
                        errors.insert(pair.get(0)?, Value::Str(e));
                    }
                }
                Ok(errors)
            })();
            made.map_err(|e| match e {
                rquickjs::Error::Exception => message(&js.catch()),
                e => e.to_string(),
            })
        })?;
        Ok(Formats { load_errors, context, _runtime: runtime })
    }
}

/// `formatLoadError(kind)`: why a format's library isn't there (never, with it in the binary,
/// unless the runtime couldn't be made).
fn load_error(kind: &str) -> Option<Value> {
    match &*FORMATS.lock().unwrap_or_else(PoisonError::into_inner) {
        Ok(f) => f.load_errors.get(kind).cloned(),
        Err(e) => Some(Value::from(e.as_str())),
    }
}

/// Call one of `formats.entry.js`'s functions.
fn call(name: &str, args: &[Value]) -> Result<Value, NodeError> {
    let formats = FORMATS.lock().unwrap_or_else(PoisonError::into_inner);
    let formats = formats.as_ref().map_err(|e| NodeError::new(e.clone()))?;
    formats.context.with(|js| {
        let called = (|| -> rquickjs::Result<Value> {
            let bridge = bridge(&js)?;
            let f: Function = js.globals().get::<_, Object>("__latchFormats")?.get(name)?;
            let mut call = Args::new(js.clone(), args.len());
            for a in args {
                call.push_arg(to_js(&js, &bridge, a)?)?;
            }
            from_js(&bridge, f.call_arg(call)?)
        })();
        called.map_err(|e| match e {
            rquickjs::Error::Exception => NodeError::new(message(&js.catch())),
            e => NodeError::new(e.to_string()),
        })
    })
}

/// `memo` in formats.ts: the last result, made again only when one of its keys changes
/// (`Object.is` each: text by value, data by identity). Its keys are kept before the result is
/// made, so a frame that throws leaves the result from before.
#[derive(Default)]
struct Memo {
    keys: Option<Vec<Value>>,
    value: Option<Value>,
}

impl Memo {
    fn get(&mut self, keys: Vec<Value>, make: impl FnOnce() -> Result<Value, NodeError>) -> Result<Value, NodeError> {
        if let (Some(prev), Some(value)) = (&self.keys, &self.value)
            && prev.len() == keys.len()
            && prev.iter().zip(&keys).all(|(a, b)| same_value(a, b))
        {
            return Ok(value.clone());
        }
        self.keys = Some(keys);
        let value = make()?;
        self.value = Some(value.clone());
        Ok(value)
    }
}

/// `v[key]` on a result object.
fn field(v: &Value, key: &str) -> Value {
    match v {
        Value::Object(m) => m.get(key).cloned().unwrap_or(Value::Undefined),
        _ => Value::Undefined,
    }
}

/// `r.error ?? ''`.
fn error_of(r: &Value) -> Value {
    let e = field(r, "error");
    if e.is_nullish() { Value::from("") } else { e }
}

fn object(pairs: &[(&str, Value)]) -> Value {
    Value::Object(Arc::new(pairs.iter().map(|(k, v)| ((*k).to_owned(), v.clone())).collect()))
}

/// `ctx.inputs.get('data')`, when it isn't `undefined` or `null`.
fn data_in(ctx: &Ctx<'_>) -> Option<Value> {
    ctx.inputs.get("data").filter(|d| !d.is_nullish()).cloned()
}

/// `csv`: `registry/data/csv/node.ts`.
#[derive(Default)]
pub struct CsvNode {
    read: Memo,
    write: Memo,
}

impl Node for CsvNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let empty = || Value::array(Vec::new());
        let loaded = load_error("csv");
        let failed = loaded.is_some();
        let mut out = outputs([
            ("rows", empty()),
            ("columns", empty()),
            ("count", Value::Num(0.0)),
            ("text", Value::from("")),
            ("error", loaded.unwrap_or_else(|| Value::from(""))),
        ]);
        if failed {
            return Ok(out);
        }
        let header = ctx.bool("header", true);
        let delimiter = ctx.str("delimiter", "");
        let text = ctx.str("text", "");
        let mut error = Value::from("");
        if !text.is_empty() {
            let typed = ctx.bool("typed", true);
            let keys = vec![
                Value::from(text.as_str()),
                Value::Bool(header),
                Value::Bool(typed),
                Value::from(delimiter.as_str()),
            ];
            let r = self.read.get(keys, || {
                let o = object(&[
                    ("header", Value::Bool(header)),
                    ("typed", Value::Bool(typed)),
                    ("delimiter", Value::from(delimiter.as_str())),
                ]);
                call("parseCsv", &[Value::from(text.as_str()), o])
            })?;
            let value = field(&r, "value");
            let rows = field(&value, "rows");
            let count = match &rows {
                Value::Array(a) => Value::Num(a.len() as f64),
                _ => Value::Undefined,
            };
            out.insert("rows".into(), rows);
            out.insert("columns".into(), field(&value, "columns"));
            out.insert("count".into(), count);
            error = error_of(&r);
        }
        if let Some(data) = data_in(ctx) {
            let keys = vec![data.clone(), Value::Bool(header), Value::from(delimiter.as_str())];
            let w = self.write.get(keys, || {
                let o = object(&[("header", Value::Bool(header)), ("delimiter", Value::from(delimiter.as_str()))]);
                call("writeCsv", &[data.clone(), o])
            })?;
            out.insert("text".into(), field(&w, "value"));
            if !error.truthy() {
                error = error_of(&w);
            }
        }
        out.insert("error".into(), error);
        Ok(out)
    }
}

/// XML or YAML.
#[derive(Clone, Copy)]
enum Markup {
    Xml,
    Yaml,
}

/// The executor XML and YAML share: text in, data out, and data in, text out.
#[derive(Default)]
struct MarkupNode {
    read: Memo,
    write: Memo,
}

impl MarkupNode {
    fn run(&mut self, ctx: &Ctx<'_>, kind: Markup) -> Result<Outputs, NodeError> {
        let (name, parse, write) = match kind {
            Markup::Xml => ("xml", "parseXml", "writeXml"),
            Markup::Yaml => ("yaml", "parseYaml", "writeYaml"),
        };
        let loaded = load_error(name);
        let failed = loaded.is_some();
        let mut out = outputs([
            ("data", Value::Null),
            ("text", Value::from("")),
            ("error", loaded.unwrap_or_else(|| Value::from(""))),
        ]);
        if failed {
            return Ok(out);
        }
        let mut error = Value::from("");
        let text = ctx.str("text", "");
        if !js_trim(&text).is_empty() {
            let r = self.read.get(vec![Value::from(text.as_str())], || call(parse, &[Value::from(text.as_str())]))?;
            out.insert("data".into(), field(&r, "value"));
            error = error_of(&r);
        }
        if let Some(data) = data_in(ctx) {
            // XML's Indent Output; YAML has none.
            let args = match kind {
                Markup::Xml => vec![data, Value::Bool(ctx.bool("pretty", true))],
                Markup::Yaml => vec![data],
            };
            let w = self.write.get(args.clone(), || call(write, &args))?;
            out.insert("text".into(), field(&w, "value"));
            if !error.truthy() {
                error = error_of(&w);
            }
        }
        out.insert("error".into(), error);
        Ok(out)
    }
}

/// `xml`: `registry/data/xml/node.ts`.
#[derive(Default)]
pub struct XmlNode(MarkupNode);

impl Node for XmlNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        self.0.run(ctx, Markup::Xml)
    }
}

/// `yaml`: `registry/data/yaml/node.ts`.
#[derive(Default)]
pub struct YamlNode(MarkupNode);

impl Node for YamlNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        self.0.run(ctx, Markup::Yaml)
    }
}

pub const NODES: &[Ported] =
    &[Ported::new::<CsvNode>("csv"), Ported::new::<XmlNode>("xml"), Ported::new::<YamlNode>("yaml")];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{map, run};

    fn obj(pairs: &[(&str, Value)]) -> Value {
        Value::Object(Arc::new(map(pairs)))
    }

    fn s(text: &str) -> Value {
        Value::from(text)
    }

    #[test]
    fn csv_reads_typed_rows_under_a_header_and_writes_them_back() {
        let mut node = CsvNode::default();
        let out = run(&mut node, &[("text", s("name,score\nada,3\n\"Smith, J\",4.5"))], &[]).unwrap();
        let rows = Value::array(vec![
            obj(&[("name", s("ada")), ("score", Value::Num(3.0))]),
            obj(&[("name", s("Smith, J")), ("score", Value::Num(4.5))]),
        ]);
        assert_eq!(out["rows"], rows);
        assert_eq!(out["columns"], Value::array(vec![s("name"), s("score")]));
        assert_eq!((&out["count"], &out["error"]), (&Value::Num(2.0), &s("")));
        let out = run(&mut CsvNode::default(), &[("data", rows)], &[]).unwrap();
        assert_eq!(out["text"], s("name,score\r\nada,3\r\n\"Smith, J\",4.5"));
    }

    #[test]
    fn a_result_is_kept_while_its_input_is_the_same() {
        let mut node = CsvNode::default();
        let text = [("text", s("a\n1"))];
        let (first, again) = (run(&mut node, &text, &[]).unwrap(), run(&mut node, &text, &[]).unwrap());
        assert!(first["rows"].same_ref(&again["rows"]));
        let typed = run(&mut node, &text, &[("typed", Value::Bool(false))]).unwrap();
        assert!(!first["rows"].same_ref(&typed["rows"]));
        assert_eq!(typed["rows"], Value::array(vec![obj(&[("a", s("1"))])]));
    }

    #[test]
    fn yaml_reads_with_its_quirks_and_says_where_it_is_wrong() {
        let mut node = YamlNode::default();
        let out = run(&mut node, &[("text", s("speed: 2\non: yes\ncolors: [red, blue]"))], &[]).unwrap();
        let colors = Value::array(vec![s("red"), s("blue")]);
        // YAML 1.2: `yes` is text.
        assert_eq!(out["data"], obj(&[("speed", Value::Num(2.0)), ("on", s("yes")), ("colors", colors)]));
        let out = run(&mut node, &[("text", s("a: 1\n b: 2"))], &[]).unwrap();
        assert_eq!(out["data"], Value::Null);
        assert_eq!(out["error"], s("line 1: Nested mappings are not allowed in compact mappings at line 1, column 4:"));
        let out = run(&mut YamlNode::default(), &[("data", obj(&[("x", Value::array(vec![]))]))], &[]).unwrap();
        assert_eq!(out["text"], s("x: []\n"));
    }

    #[test]
    fn yaml_binary_is_bytes_as_in_the_browser() {
        let out = run(&mut YamlNode::default(), &[("text", s("!!binary aGVsbG8="))], &[]).unwrap();
        assert_eq!(out["data"], Value::bytes(b"hello".to_vec()));
        let out = run(&mut YamlNode::default(), &[("data", Value::bytes(b"hi".to_vec()))], &[]).unwrap();
        // Writing them is a list of numbers (binary isn't in the core schema's output).
        assert_eq!(out["text"], s("- 104\n- 105\n"));
    }

    #[test]
    fn xml_reads_attributes_and_writes_indented_or_not() {
        let out = run(&mut XmlNode::default(), &[("text", s("<a x=\"1\"><b>hi</b></a>"))], &[]).unwrap();
        assert_eq!(out["data"], obj(&[("a", obj(&[("b", s("hi")), ("@x", Value::Num(1.0))]))]));
        let data = [("data", obj(&[("a", obj(&[("b", s("hi"))]))]))];
        assert_eq!(run(&mut XmlNode::default(), &data, &[]).unwrap()["text"], s("<a>\n  <b>hi</b>\n</a>\n"));
        let flat = run(&mut XmlNode::default(), &data, &[("pretty", Value::Bool(false))]).unwrap();
        assert_eq!(flat["text"], s("<a><b>hi</b></a>"));
        let bad = run(&mut XmlNode::default(), &[("text", s("<a><b></a>"))], &[]).unwrap();
        assert!(matches!(&bad["error"], Value::Str(e) if e.starts_with("line 1: ")), "{:?}", bad["error"]);
    }
}
