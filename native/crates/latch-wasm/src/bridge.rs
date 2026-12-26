//! Values between JavaScript and the engine.
//!
//! Plain data converts: `undefined`, `null`, booleans, numbers, strings, arrays, plain objects
//! (their prototype `Object.prototype` or none), `Uint8Array` and `Float32Array`. Anything else
//! (a texture, an audio node, a class instance, a function, a `Map`, a `Blob`) crosses as a
//! handle, `handle:js#<n>`, the form native hosts give their own (a texture is
//! `handle:texture#<name>`), and comes back as the same object.
//!
//! Identity, as JavaScript has it:
//! - an array or object a TypeScript node gives comes back to a TypeScript node as that object (a
//!   node downstream gets `===` what the node upstream gave, as `ExecutionEngine` passes it on);
//! - a Rust value comes back as the same JavaScript object for as long as it is unchanged (a
//!   Constant's list stays `===` itself, frame after frame);
//! - the same object given twice in a frame is the same value to Rust (`same_ref`).
//!
//! What's kept for that is let go once unused for [`KEEP`] frames. A value the engine holds (on a
//! wire, an override: `Engine::held_values`) is in use whether or not it crossed; one only a node's
//! state holds (a Value Delay's) comes back as an equal copy.
//!
//! A handle is kept while a value the engine holds has it (an output, an override: see
//! `Engine::held_values`), then [`KEEP`] frames more. A page object only a Rust node's state holds
//! past that (a Value Delay of a stream of fresh `ImageData`s) comes back undefined. The same
//! object frame after frame (a texture, a canvas, an audio node) keeps its handle. Kept by time
//! alone, a node making a new 8 MB `ImageData` every frame would have the page hold a minute of them.

use js_sys::{Array, Float32Array, Object, Reflect, Uint8Array, WeakMap};
use latch_value::{Map, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use wasm_bindgen::{JsCast, JsValue};

pub const KEEP: u64 = 2;
const HANDLE: &str = "handle:js#";

struct Kept {
    /// Holds the `Arc` the key points at, so the address stays this value's.
    value: Value,
    js: JsValue,
    seen: u64,
}

struct Bridge {
    frame: u64,
    /// By the `Arc` an array, object or byte array is held in: its JavaScript object.
    kept: HashMap<usize, Kept>,
    /// A JavaScript object converted this frame → the key of what it became.
    made: WeakMap,
    handles: HashMap<u32, (JsValue, u64)>,
    /// An object given a handle → its number.
    numbered: WeakMap,
    next: u32,
}

thread_local! {
    static BRIDGE: RefCell<Bridge> = RefCell::new(Bridge {
        frame: 0,
        kept: HashMap::new(),
        made: WeakMap::new(),
        handles: HashMap::new(),
        numbered: WeakMap::new(),
        next: 0,
    });
}

fn key(v: &Value) -> Option<usize> {
    match v {
        Value::Array(a) => Some(Arc::as_ptr(a) as *const u8 as usize),
        Value::Object(o) => Some(Arc::as_ptr(o) as *const u8 as usize),
        Value::Bytes(b) => Some(Arc::as_ptr(b) as *const u8 as usize),
        Value::F32(f) => Some(Arc::as_ptr(f) as *const u8 as usize),
        Value::Blob(b) => Some(Arc::as_ptr(b) as *const u8 as usize),
        _ => None,
    }
}

/// A frame ended: what the engine holds (`held`), and the handles in it, are in use; what nothing used for
/// [`KEEP`] frames is let go.
pub fn end_frame<'a>(held: impl Iterator<Item = &'a Value>) {
    BRIDGE.with_borrow_mut(|b| {
        b.frame += 1;
        let now = b.frame;
        if !b.handles.is_empty() || !b.kept.is_empty() {
            // A value passed down a wire is the same `Arc` at each node: looked through once.
            let mut seen = HashSet::new();
            for v in held {
                if let Some(k) = key(v).and_then(|k| b.kept.get_mut(&k)) {
                    k.seen = now;
                }
                if !b.handles.is_empty() {
                    mark_held(v, &mut b.handles, now, &mut seen);
                }
            }
        }
        b.kept.retain(|_, k| now - k.seen <= KEEP);
        b.handles.retain(|_, (_, seen)| now - *seen <= KEEP);
    });
}

fn mark_held(v: &Value, handles: &mut HashMap<u32, (JsValue, u64)>, now: u64, looked: &mut HashSet<usize>) {
    match v {
        Value::Opaque(s) => {
            if let Some(h) =
                s.strip_prefix(HANDLE).and_then(|n| n.parse::<u32>().ok()).and_then(|n| handles.get_mut(&n))
            {
                h.1 = now;
            }
        }
        Value::Array(a) if looked.insert(key(v).unwrap_or_default()) => {
            for x in a.iter() {
                mark_held(x, handles, now, looked);
            }
        }
        Value::Object(o) if looked.insert(key(v).unwrap_or_default()) => {
            for x in o.values() {
                mark_held(x, handles, now, looked);
            }
        }
        _ => {}
    }
}

/// Everything kept let go (Stop).
pub fn reset() {
    BRIDGE.with_borrow_mut(|b| {
        b.kept.clear();
        b.made = WeakMap::new();
        b.handles.clear();
        b.numbered = WeakMap::new();
    });
}

/// How many values and handles are kept (tests).
pub fn kept() -> (usize, usize) {
    BRIDGE.with_borrow(|b| (b.kept.len(), b.handles.len()))
}

fn handle(js: &JsValue) -> Value {
    BRIDGE.with_borrow_mut(|b| {
        let frame = b.frame;
        let n = match js.dyn_ref::<Object>().and_then(|o| b.numbered.get(o).as_f64()) {
            Some(n) if b.handles.contains_key(&(n as u32)) => n as u32,
            _ => {
                b.next += 1;
                let n = b.next;
                if let Some(o) = js.dyn_ref::<Object>() {
                    b.numbered.set(o, &JsValue::from(n));
                }
                n
            }
        };
        b.handles.insert(n, (js.clone(), frame));
        Value::Opaque(format!("{HANDLE}{n}"))
    })
}

fn is_plain(o: &Object) -> bool {
    let proto = Object::get_prototype_of(o);
    proto.is_null() || proto == Object::get_prototype_of(&Object::new())
}

/// A JavaScript value as the engine holds it.
pub fn to_value(js: &JsValue) -> Value {
    to_value_in(js, &mut Vec::new())
}

fn to_value_in(js: &JsValue, open: &mut Vec<JsValue>) -> Value {
    if js.is_undefined() {
        return Value::Undefined;
    }
    if js.is_null() {
        return Value::Null;
    }
    if let Some(b) = js.as_bool() {
        return Value::Bool(b);
    }
    if let Some(n) = js.as_f64() {
        return Value::Num(n);
    }
    if let Some(s) = js.as_string() {
        return Value::Str(s);
    }
    let Some(obj) = js.dyn_ref::<Object>() else { return handle(js) };
    if js.is_function() {
        return handle(js);
    }
    // Given already this frame: the same value.
    let again = BRIDGE.with_borrow_mut(|b| {
        let frame = b.frame;
        let k = b.made.get(obj).as_f64()? as usize;
        let kept = b.kept.get_mut(&k).filter(|k| k.seen == frame && k.js == *js)?;
        kept.seen = frame;
        Some(kept.value.clone())
    });
    if let Some(v) = again {
        return v;
    }
    // An object holding itself: the inner one crosses as a handle.
    if open.iter().any(|o| o == js) {
        return handle(js);
    }
    let value = if Array::is_array(js) {
        open.push(js.clone());
        let a: &Array = js.unchecked_ref();
        let items: Vec<Value> = a.iter().map(|x| to_value_in(&x, open)).collect();
        open.pop();
        Value::array(items)
    } else if let Some(u) = js.dyn_ref::<Uint8Array>() {
        Value::Bytes(Arc::new(u.to_vec()))
    } else if let Some(f) = js.dyn_ref::<Float32Array>() {
        Value::F32(Arc::new(f.to_vec()))
    } else if is_plain(obj) {
        open.push(js.clone());
        let mut m = Map::new();
        for k in Object::keys(obj).iter() {
            let v = Reflect::get(obj, &k).unwrap_or(JsValue::UNDEFINED);
            m.insert(k.as_string().unwrap_or_default(), to_value_in(&v, open));
        }
        open.pop();
        Value::Object(Arc::new(m))
    } else {
        return handle(js);
    };
    if let Some(k) = key(&value) {
        BRIDGE.with_borrow_mut(|b| {
            let frame = b.frame;
            // Only the outermost is looked up again this frame (`made`); an inner one comes back as
            // itself when a node passes it on alone.
            if open.is_empty() {
                b.made.set(obj, &JsValue::from(k as f64));
            }
            b.kept.insert(k, Kept { value: value.clone(), js: js.clone(), seen: frame });
        });
    }
    value
}

/// A value of the engine's as JavaScript has it.
pub fn to_js(v: &Value) -> JsValue {
    match v {
        Value::Undefined => JsValue::UNDEFINED,
        Value::Null => JsValue::NULL,
        Value::Bool(b) => JsValue::from(*b),
        Value::Num(n) => JsValue::from(*n),
        Value::Str(s) => JsValue::from_str(s),
        Value::Opaque(s) => match s.strip_prefix(HANDLE).and_then(|n| n.parse::<u32>().ok()) {
            Some(n) => BRIDGE.with_borrow_mut(|b| {
                let frame = b.frame;
                b.handles.get_mut(&n).map_or(JsValue::UNDEFINED, |(js, seen)| {
                    *seen = frame;
                    js.clone()
                })
            }),
            // A native handle or a constructor's name: nothing a page holds.
            None => JsValue::from_str(s),
        },
        _ => {
            let k = key(v).expect("an Arc value");
            let known = BRIDGE.with_borrow_mut(|b| {
                let frame = b.frame;
                b.kept.get_mut(&k).map(|kept| {
                    kept.seen = frame;
                    kept.js.clone()
                })
            });
            if let Some(js) = known {
                return js;
            }
            let js = make_js(v);
            BRIDGE.with_borrow_mut(|b| {
                let frame = b.frame;
                if let Some(o) = js.dyn_ref::<Object>() {
                    b.made.set(o, &JsValue::from(k as f64));
                }
                b.kept.insert(k, Kept { value: v.clone(), js: js.clone(), seen: frame });
            });
            js
        }
    }
}

fn make_js(v: &Value) -> JsValue {
    match v {
        Value::Array(a) => a.iter().map(to_js).collect::<Array>().into(),
        Value::Object(m) => map_to_object(m).into(),
        Value::Bytes(b) => Uint8Array::from(b.as_slice()).into(),
        Value::F32(f) => Float32Array::from(f.as_slice()).into(),
        Value::Blob(b) => {
            let parts = Array::of1(&Uint8Array::from(b.bytes.as_slice()));
            let opts = Object::new();
            let _ = Reflect::set(&opts, &"type".into(), &JsValue::from_str(&b.mime));
            let ctor = Reflect::get(&js_sys::global(), &"Blob".into()).unwrap_or(JsValue::UNDEFINED);
            match ctor.dyn_ref::<js_sys::Function>() {
                Some(c) => Reflect::construct(c, &Array::of2(&parts, &opts)).unwrap_or(JsValue::UNDEFINED),
                None => JsValue::UNDEFINED,
            }
        }
        _ => to_js(v),
    }
}

pub fn map_to_object(m: &Map) -> Object {
    let o = Object::new();
    for (k, v) in m {
        let _ = Reflect::set(&o, &JsValue::from_str(k), &to_js(v));
    }
    o
}

/// A `Map` of port (or control) ids to values, as executors give and take them.
pub fn map_to_js(m: &Map) -> js_sys::Map {
    let out = js_sys::Map::new();
    for (k, v) in m {
        out.set(&JsValue::from_str(k), &to_js(v));
    }
    out
}

/// A `Map` (or a plain object) of ids to values.
pub fn map_from_js(js: &JsValue) -> Map {
    let mut m = Map::new();
    if let Some(map) = js.dyn_ref::<js_sys::Map>() {
        map.for_each(&mut |v, k| {
            if let Some(k) = k.as_string() {
                m.insert(k, to_value(&v));
            }
        });
    } else if let Some(o) = js.dyn_ref::<Object>() {
        for k in Object::keys(o).iter() {
            let v = Reflect::get(o, &k).unwrap_or(JsValue::UNDEFINED);
            m.insert(k.as_string().unwrap_or_default(), to_value(&v));
        }
    }
    m
}
