//! The replay vectors' JSON (tests/helpers/vectorRecorder.ts `encodeValue`): plain JSON plus
//! `{"$undef":true}`, `{"$num":"NaN"|"Infinity"|"-Infinity"|"-0"}`, `{"$obj":[[key, value], ...]}`
//! for objects with a key starting `$`, `{"$opaque":"Ctor"}`, and `{"$handle":"kind"}` (read as an
//! opaque `handle:kind`; a native handle adds `#id`), `{"$bytes":[…]}` for a `Uint8Array`, `{"$f32":[…]}` for a
//! `Float32Array` and `{"$blob":{"type":…,"bytes":{"$bytes":[…]}}}` for a `Blob`.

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
                    // A Blob: its type and bytes.
                    ("$blob", J::Object(b)) => {
                        let mime = b.get("type").and_then(J::as_str).ok_or("$blob without a type")?;
                        let bytes = match decode(b.get("bytes").ok_or("$blob without bytes")?)? {
                            Value::Bytes(bytes) => bytes.as_ref().clone(),
                            other => return Err(format!("$blob bytes {other:?}")),
                        };
                        return Ok(Value::blob(mime, bytes));
                    }
                    ("$bytes", J::Array(items)) => {
                        let mut out = Vec::with_capacity(items.len());
                        for n in items {
                            out.push(
                                n.as_u64().and_then(|n| u8::try_from(n).ok()).ok_or_else(|| format!("$bytes {n}"))?,
                            );
                        }
                        return Ok(Value::bytes(out));
                    }
                    // A long buffer of floats between nodes, hashed (GPU Particles' Positions):
                    // what the replay compares a native one's numbers with.
                    ("$f32", J::Object(h)) => {
                        let (Some(J::Number(n)), Some(J::String(hash))) = (h.get("length"), h.get("hash")) else {
                            return Err(format!("$f32 {h:?}"));
                        };
                        return Ok(Value::Opaque(format!("f32:{n}:{hash}")));
                    }
                    ("$f32", J::Array(items)) => {
                        let mut out = Vec::with_capacity(items.len());
                        for n in items {
                            match decode(n)? {
                                Value::Num(x) if f64::from(x as f32).to_bits() == x.to_bits() || x.is_nan() => {
                                    out.push(x as f32)
                                }
                                other => return Err(format!("$f32 {other:?}")),
                            }
                        }
                        return Ok(Value::f32s(out));
                    }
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

/// `v` as JSON [`decode`] reads back as it was, but for what lives only while it runs (an opaque).
pub fn encode(v: &Value) -> J {
    let tag = |name: &str, v: J| J::Object([(name.to_owned(), v)].into_iter().collect());
    match v {
        Value::Undefined => tag("$undef", true.into()),
        Value::Null => J::Null,
        Value::Bool(b) => J::Bool(*b),
        Value::Num(n) => encode_number(*n),
        Value::Str(s) => J::String(s.clone()),
        Value::Array(items) => J::Array(items.iter().map(encode).collect()),
        // A key that could be read as a tag.
        Value::Object(m) if m.keys().any(|k| k.starts_with('$')) => {
            tag("$obj", J::Array(m.iter().map(|(k, v)| J::Array(vec![k.as_str().into(), encode(v)])).collect()))
        }
        Value::Object(m) => J::Object(m.iter().map(|(k, v)| (k.clone(), encode(v))).collect()),
        Value::Opaque(kind) => tag("$opaque", kind.as_str().into()),
        Value::Bytes(b) => encode_bytes(b),
        Value::F32(f) => tag("$f32", J::Array(f.iter().map(|x| encode_number(f64::from(*x))).collect())),
        Value::Blob(b) => tag(
            "$blob",
            J::Object(
                [("type".into(), b.mime.as_str().into()), ("bytes".into(), encode_bytes(&b.bytes))]
                    .into_iter()
                    .collect(),
            ),
        ),
    }
}

fn encode_bytes(bytes: &[u8]) -> J {
    J::Object([("$bytes".to_owned(), J::from(bytes))].into_iter().collect())
}

fn encode_number(n: f64) -> J {
    let special = match n {
        n if n.is_nan() => "NaN",
        f64::INFINITY => "Infinity",
        f64::NEG_INFINITY => "-Infinity",
        n if n == 0.0 && n.is_sign_negative() => "-0",
        // A whole number as a person writes it, `3` and not `3.0`.
        n if n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_992.0 => return J::from(n as i64),
        n => return J::from(n),
    };
    J::Object([("$num".to_owned(), special.into())].into_iter().collect())
}

/// Decode an object of tagged values (a frame's inputs, controls or outputs).
pub fn decode_map(j: &J) -> Result<Map, String> {
    match decode(j)? {
        Value::Object(m) => Ok(std::sync::Arc::unwrap_or_clone(m)),
        other => Err(format!("expected an object, got {other:?}")),
    }
}

#[cfg(test)]
mod bytes_tests {
    use super::*;
    use crate::{json, number, object};

    #[test]
    fn what_is_encoded_reads_back() {
        let mut odd = Map::new();
        odd.insert("$undef".into(), Value::Bool(true));
        let mut plain = Map::new();
        for (k, v) in [
            ("n", Value::Num(3.0)),
            ("half", Value::Num(0.1)),
            ("big", Value::Num(1e300)),
            ("minus", Value::Num(-0.0)),
            ("inf", Value::Num(f64::NEG_INFINITY)),
            ("none", Value::Undefined),
            ("list", Value::array(vec![Value::Null, Value::Str("$num".into()), Value::object(odd)])),
            ("bytes", Value::bytes(vec![0, 255])),
            ("floats", Value::f32s(vec![0.1, -2.0])),
            ("blob", Value::blob("image/png", vec![1, 2])),
        ] {
            plain.insert(k.into(), v);
        }
        let v = Value::object(plain);
        let json = encode(&v);
        assert_eq!(json["n"].to_string(), "3");
        let text = json.to_string();
        let back = decode(&serde_json::from_str(&text).unwrap()).unwrap();
        assert_eq!(back, v);
        assert_eq!(encode(&back), json);
        assert!(matches!(decode(&encode(&Value::Num(f64::NAN))), Ok(Value::Num(n)) if n.is_nan()));
    }

    /// A `Uint8Array` as JavaScript reads it: `String(u8)`, `Number(u8)`, `JSON.stringify(u8)`,
    /// `u8[i]`, `u8.length`.
    #[test]
    fn bytes_read_as_a_uint8array() {
        let b = decode(&serde_json::json!({ "$bytes": [1, 200, 3] })).unwrap();
        assert_eq!(b, Value::bytes(vec![1, 200, 3]));
        assert_eq!(number::to_js_string(&b), "1,200,3");
        assert!(number::to_number(&b).is_nan());
        assert_eq!(number::to_number(&Value::bytes(vec![7])), 7.0);
        assert_eq!(number::to_number(&Value::bytes(vec![])), 0.0);
        assert_eq!(json::stringify(&b).as_deref(), Some(r#"{"0":1,"1":200,"2":3}"#));
        assert_eq!(object::get(&b, "1").into_owned(), Value::Num(200.0));
        assert_eq!(object::get(&b, "length").into_owned(), Value::Num(3.0));
        assert_eq!(object::get(&b, "3").into_owned(), Value::Undefined);
        assert_eq!(b.type_of(), "object");
        assert!(Value::bytes(vec![]).truthy());
        assert!(decode(&serde_json::json!({ "$bytes": [256] })).is_err());
    }

    /// A `Float32Array` likewise; only numbers a float holds decode.
    #[test]
    fn f32s_read_as_a_float32array() {
        let f = decode(&serde_json::json!({ "$f32": [1.5, -0.25, { "$num": "NaN" }] })).unwrap();
        assert_eq!(number::to_js_string(&f), "1.5,-0.25,NaN");
        assert_eq!(json::stringify(&f).as_deref(), Some(r#"{"0":1.5,"1":-0.25,"2":null}"#));
        assert_eq!(object::get(&f, "1").into_owned(), Value::Num(-0.25));
        assert_eq!(object::get(&f, "byteLength").into_owned(), Value::Num(12.0));
        assert_eq!(f.type_of(), "object");
        assert!(decode(&serde_json::json!({ "$f32": [0.1] })).is_err());
        assert_eq!(decode(&serde_json::json!({ "$f32": [f64::from(0.1f32)] })).unwrap(), Value::f32s(vec![0.1]));
    }
}
