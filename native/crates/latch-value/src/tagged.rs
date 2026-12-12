//! The replay vectors' JSON (tests/helpers/vectorRecorder.ts `encodeValue`): plain JSON plus
//! `{"$undef":true}`, `{"$num":"NaN"|"Infinity"|"-Infinity"|"-0"}`, `{"$obj":[[key, value], ...]}`
//! for objects with a key starting `$`, `{"$opaque":"Ctor"}`, and `{"$handle":"kind"}` (read as an
//! opaque `handle:kind`; a native handle adds `#id`).

use crate::{Map, Value};
use serde_json::Value as J;

pub fn decode(j: &J) -> Result<Value, String> {
    Ok(match j {
        J::Null => Value::Null,
        J::Bool(b) => Value::Bool(*b),
        J::Number(n) => Value::Num(n.as_f64().ok_or_else(|| format!("number {n}"))?),
        J::String(s) => Value::Str(s.clone()),
        J::Array(items) => Value::array(items.iter().map(decode).collect::<Result<_, _>>()?),
        J::Object(m) => {
            if m.len() == 1 {
                let (k, v) = m.iter().next().expect("one entry");
                match (k.as_str(), v) {
                    ("$undef", J::Bool(true)) => return Ok(Value::Undefined),
                    ("$num", J::String(s)) => {
                        return Ok(Value::Num(match s.as_str() {
                            "NaN" => f64::NAN,
                            "Infinity" => f64::INFINITY,
                            "-Infinity" => f64::NEG_INFINITY,
                            "-0" => -0.0,
                            other => return Err(format!("$num {other}")),
                        }));
                    }
                    ("$obj", J::Array(pairs)) => {
                        let mut map = Map::new();
                        for p in pairs {
                            let [J::String(k), v] = p.as_array().map(Vec::as_slice).unwrap_or_default() else {
                                return Err(format!("$obj entry {p}"));
                            };
                            map.insert(k.clone(), decode(v)?);
                        }
                        return Ok(Value::object(map));
                    }
                    ("$opaque", J::String(s)) => return Ok(Value::Opaque(s.clone())),
                    // A live object a native runtime holds as a handle (a CONDUYT board): its kind.
                    ("$handle", J::String(s)) => return Ok(Value::Opaque(format!("handle:{s}"))),
                    _ => {}
                }
            }
            let mut map = Map::new();
            for (k, v) in m {
                map.insert(k.clone(), decode(v)?);
            }
            Value::object(map)
        }
    })
}

/// Decode an object of tagged values (a frame's inputs, controls or outputs).
pub fn decode_map(j: &J) -> Result<Map, String> {
    match decode(j)? {
        Value::Object(m) => Ok(std::sync::Arc::unwrap_or_clone(m)),
        other => Err(format!("expected an object, got {other:?}")),
    }
}
