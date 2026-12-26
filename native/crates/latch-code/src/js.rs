//! What every QuickJS runtime of this crate shares: making one, with its limits and `bridge.js`,
//! and moving values in and out of it as the vector recorder writes them (plain data as data,
//! anything else opaque under its class's name).

use std::sync::Arc;

use latch_value::{Map, Value};
use rquickjs::object::Property;
use rquickjs::{Array, Context, Ctx as Js, Function, Object, Runtime, Type};

/// The JavaScript stack.
const STACK_LIMIT: usize = 1 << 20;
/// How deep a value is followed out of a runtime; deeper is opaque, as the recorder has it.
const DEPTH: usize = 32;

const BRIDGE: &str = include_str!("bridge.js");
/// Where a runtime keeps `bridge.js`'s helpers. Read-only.
const BRIDGE_GLOBAL: &str = "__latchBridge";

/// A runtime with `memory` of heap, its context, and the bridge loaded.
pub fn runtime(memory: usize) -> rquickjs::Result<(Runtime, Context)> {
    let runtime = Runtime::new()?;
    runtime.set_memory_limit(memory);
    runtime.set_max_stack_size(STACK_LIMIT);
    let context = Context::full(&runtime)?;
    context.with(|js| -> rquickjs::Result<()> {
        let bridge: Object = js.eval(BRIDGE)?;
        js.globals().prop(BRIDGE_GLOBAL, Property::from(bridge))
    })?;
    Ok((runtime, context))
}

/// The runtime's bridge, which [`to_js`] and [`from_js`] call.
pub fn bridge<'js>(js: &Js<'js>) -> rquickjs::Result<Object<'js>> {
    js.globals().get(BRIDGE_GLOBAL)
}

/// What a thrown value says: an error's message, or the value as text.
pub fn message(thrown: &rquickjs::Value<'_>) -> String {
    if let Some(e) = thrown.as_exception() {
        return e.message().unwrap_or_default();
    }
    if let Some(s) = thrown.as_string() {
        return s.to_string_lossy().unwrap_or_default();
    }
    format!("{thrown:?}")
}

/// A value into the runtime: data as JavaScript data, anything else as an object of its class.
pub fn to_js<'js>(js: &Js<'js>, bridge: &Object<'js>, v: &Value) -> rquickjs::Result<rquickjs::Value<'js>> {
    Ok(match v {
        Value::Undefined => rquickjs::Value::new_undefined(js.clone()),
        Value::Null => rquickjs::Value::new_null(js.clone()),
        Value::Bool(b) => rquickjs::Value::new_bool(js.clone(), *b),
        Value::Num(n) => rquickjs::Value::new_float(js.clone(), *n),
        Value::Str(s) => rquickjs::String::from_str(js.clone(), s)?.into_value(),
        Value::Array(items) => {
            let a = Array::new(js.clone())?;
            for (i, x) in items.iter().enumerate() {
                a.set(i, to_js(js, bridge, x)?)?;
            }
            a.into_value()
        }
        Value::Object(map) => bridge.get::<_, Function>("fromEntries")?.call((pairs(js, bridge, map.iter())?,))?,
        Value::Opaque(name) => bridge.get::<_, Function>("opaque")?.call((name.as_str(),))?,
        // No Blob in QuickJS: an object of its class, as anything else the runtime can't hold.
        Value::Blob(_) => bridge.get::<_, Function>("opaque")?.call(("Blob",))?,
        Value::Bytes(b) => {
            bridge.get::<_, Function>("bytes")?.call((b.iter().map(|n| u32::from(*n)).collect::<Vec<_>>(),))?
        }
        Value::F32(f) => {
            bridge.get::<_, Function>("f32s")?.call((f.iter().map(|x| f64::from(*x)).collect::<Vec<_>>(),))?
        }
    })
}

/// `[[key, value], …]` in the runtime.
pub fn pairs<'a, 'js>(
    js: &Js<'js>,
    bridge: &Object<'js>,
    entries: impl Iterator<Item = (&'a String, &'a Value)>,
) -> rquickjs::Result<Array<'js>> {
    let out = Array::new(js.clone())?;
    for (i, (k, v)) in entries.enumerate() {
        let pair = Array::new(js.clone())?;
        pair.set(0, k.as_str())?;
        pair.set(1, to_js(js, bridge, v)?)?;
        out.set(i, pair)?;
    }
    Ok(out)
}

/// A value out of the runtime, as the recorder writes it: plain data as data, anything else
/// opaque under its constructor's name.
pub fn from_js<'js>(bridge: &Object<'js>, v: rquickjs::Value<'js>) -> rquickjs::Result<Value> {
    from_js_at(bridge, v, 0)
}

fn from_js_at<'js>(bridge: &Object<'js>, v: rquickjs::Value<'js>, depth: usize) -> rquickjs::Result<Value> {
    Ok(match v.type_of() {
        Type::Uninitialized | Type::Undefined => Value::Undefined,
        Type::Null => Value::Null,
        Type::Bool => Value::Bool(v.as_bool().unwrap_or(false)),
        Type::Int | Type::Float => Value::Num(v.as_number().unwrap_or(f64::NAN)),
        Type::String => Value::Str(v.as_string().map(|s| s.to_string_lossy()).transpose()?.unwrap_or_default()),
        Type::Symbol => Value::Opaque("Symbol".into()),
        Type::BigInt => Value::Opaque("BigInt".into()),
        Type::Function | Type::Constructor => Value::Opaque("Function".into()),
        _ if depth > DEPTH => Value::Opaque("object".into()),
        _ if v.is_object() => {
            let kind: String = bridge.get::<_, Function>("kind")?.call((v.clone(),))?;
            match kind.as_str() {
                "array" => {
                    let a = v.as_array().cloned().unwrap_or_else(|| unreachable!("kind() said array"));
                    let mut items = Vec::with_capacity(a.len());
                    for x in a.iter::<rquickjs::Value>() {
                        items.push(from_js_at(bridge, x?, depth + 1)?);
                    }
                    Value::array(items)
                }
                "plain" => {
                    let entries: Array = bridge.get::<_, Function>("entries")?.call((v,))?;
                    let mut map = Map::new();
                    for pair in entries.iter::<Array>() {
                        let pair = pair?;
                        map.insert(pair.get(0)?, from_js_at(bridge, pair.get(1)?, depth + 1)?);
                    }
                    Value::Object(Arc::new(map))
                }
                "bytes" => {
                    let list: Vec<u8> = bridge.get::<_, Function>("byteList")?.call((v,))?;
                    Value::bytes(list)
                }
                "f32" => {
                    let list: Vec<f64> = bridge.get::<_, Function>("byteList")?.call((v,))?;
                    Value::f32s(list.into_iter().map(|x| x as f32).collect())
                }
                _ => Value::Opaque(kind),
            }
        }
        _ => Value::Opaque("object".into()),
    })
}
