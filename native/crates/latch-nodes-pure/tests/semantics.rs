//! Replay the JavaScript value-semantics table (tests/unit/vectors/semantics.test.ts) through
//! latch-value and the context accessors: `Number(v)`, `parseFloat`, `String(v)`,
//! `JSON.stringify`, `+`, `ctx.num/bool/str`, `isHigh`, `toStr`. All exact.

mod common;

use common::{Cmp, compare, vectors_dir};
use latch_core::{Ctx, EdgeState};
use latch_nodes_pure::string::to_str;
use latch_value::json::stringify;
use latch_value::number::{parse_float, to_js_string, to_number};
use latch_value::tagged::decode;
use latch_value::{Map, Value, is_high, js_add};
use serde_json::Value as J;
use std::fs;

#[test]
fn value_semantics() {
    let Some(dir) = vectors_dir() else { return };
    let path = dir.join("_semantics/values.json");
    let doc: J =
        serde_json::from_str(&fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))).unwrap();
    let rows = doc["rows"].as_array().unwrap();
    let mut failures = Vec::new();
    let mut checks = 0;
    for row in rows {
        let v = decode(&row["v"]).unwrap();
        let mut check = |what: &str, expected: Value, got: Value| {
            checks += 1;
            if !matches!(compare(&expected, &got, 0), Cmp::Exact) {
                failures.push(format!("{what}({v:?}): expected {expected:?}, got {got:?}"));
            }
        };
        let d = |k: &str| decode(&row[k]).unwrap();
        check("Number", d("num"), Value::Num(to_number(&v)));
        if let (Some(_), Value::Str(s)) = (row.get("parseFloat"), &v) {
            check("parseFloat", d("parseFloat"), Value::Num(parse_float(s)));
        }
        check("String", d("str"), Value::Str(to_js_string(&v)));
        check("JSON.stringify", d("json"), stringify(&v).map_or(Value::Undefined, Value::Str));
        check("v + 1", d("add1"), js_add(&v, &Value::Num(1.0)));
        check("1 + v", d("oneAdd"), js_add(&Value::Num(1.0), &v));
        check("v + 'x'", d("addS"), js_add(&v, &Value::from("x")));
        check("toStr", d("toStr"), Value::Str(to_str(&v)));
        check("isHigh", d("high"), Value::Bool(is_high(&v)));

        let mut inputs = Map::new();
        inputs.insert("v".into(), v.clone());
        let controls = Map::new();
        let mut edges = EdgeState::default();
        let ctx = Ctx::new(&inputs, &controls, &mut edges);
        check("ctx.num", d("ctxNum"), Value::Num(ctx.num("v", 7.0)));
        check("ctx.bool", d("ctxBool"), Value::Bool(ctx.bool("v", true)));
        check("ctx.str", d("ctxStr"), Value::Str(ctx.str("v", "fb")));
    }
    println!("value semantics: {} rows, {checks} checks, {} differ", rows.len(), failures.len());
    assert!(failures.is_empty(), "{} differ from JavaScript:\n{}", failures.len(), failures.join("\n"));
}
