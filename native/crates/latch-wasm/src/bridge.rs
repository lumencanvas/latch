//! Values between JavaScript and the engine.
//!
//! Plain data converts: `undefined`, `null`, booleans, numbers, strings, arrays, plain objects
//! (their prototype `Object.prototype` or none), `Uint8Array` and `Float32Array`. Anything else
//! (a texture, an audio node, a class instance, a function, a `Map`, a `Blob`) crosses as a
//! handle, `handle:<kind>#<n>`, the form native hosts give their own (`handle:texture#…`,
//! `handle:video#3`), and comes back as the same object. The page says what kind it is
//! (`host/kinds.ts`; `js` for one the nodes have no name for), and all kinds count together, so
//! `n` alone names one. A kind with a name of its own in it (`ble-device#<its id>`) is the whole
//! name: the nodes know a Bluetooth device by its id.
//!
//! Identity, as JavaScript has it:
//! - an array or object a TypeScript node gives comes back to a TypeScript node as that object (a
//!   node downstream gets `===` what the node upstream gave, as `ExecutionEngine` passes it on);
//! - a Rust value comes back as the same JavaScript object for as long as it is unchanged (a
//!   Constant's list stays `===` itself, frame after frame);
//! - the same object given twice in a frame is the same value to Rust (`same_ref`).
//!
//! A three.js object, material or geometry is neither data nor a handle of these: it is one of the
//! flow's 3D items, `three#<n>`, which [`crate::page_net`]'s mirror keeps in step with the page's.
//!
//! What's kept for that is let go once unused for [`KEEP`] frames. A value the engine holds (on a
//! wire, an override: `Engine::held_values`) is in use whether or not it crossed; one only a node's
//! state holds (a Value Delay's) comes back as an equal copy.
//!
//! A handle's object is held while a value the engine holds has it (an output, an override: see
//! `Engine::held_values`), then [`KEEP`] frames more. After that it is only known: a node whose
//! state alone has the handle (a Frame Delay's, a Snapshot's) still gets the object for as long as
//! the page keeps it, and one nothing else has is collected. Held by time alone, a node making a
//! new 8 MB `ImageData` every frame would have the page hold a minute of them.

use js_sys::{Array, Float32Array, Function, Object, Reflect, Uint8Array, WeakMap, WeakRef};
use latch_core::three;
use latch_value::{Map, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use wasm_bindgen::{JsCast, JsValue};

pub const KEEP: u64 = 2;
/// Frames between looks for handles whose object is gone.
pub const SWEEP: u64 = 600;

struct Kept {
    /// Holds the `Arc` the key points at, so the address stays this value's.
    value: Value,
    js: JsValue,
    seen: u64,
}

/// A page object by its number.
struct Named {
    handle: String,
    /// The object while it's in use; `known` after, for as long as something of the page's has it.
    held: Option<JsValue>,
    known: WeakRef,
    seen: u64,
}

impl Named {
    fn object(&self) -> JsValue {
        self.held.clone().unwrap_or_else(|| self.known.deref().map_or(JsValue::UNDEFINED, JsValue::from))
    }
}

struct Bridge {
    frame: u64,
    /// By the `Arc` an array, object or byte array is held in: its JavaScript object.
    kept: HashMap<usize, Kept>,
    /// A JavaScript object converted this frame → the key of what it became.
    made: WeakMap,
    handles: HashMap<u32, Named>,
    /// Handles with a name of their own → their number.
    names: HashMap<String, u32>,
    /// The page's word for an object's kind (`kindOf`).
    kinds: Option<Function>,
    /// The page's object for one of the flow's 3D items (`ThreeObjects.object`).
    scene: Option<Function>,
    /// A 3D object of the page's came since [`take_crossed`].
    crossed: bool,
    /// An object given a handle → its number.
    numbered: WeakMap,
    next: u32,
    /// Handles of the core's own (a CONDUYT board) the page was given, which it holds as text.
    own: HashSet<String>,
}

thread_local! {
    static BRIDGE: RefCell<Bridge> = RefCell::new(Bridge {
        frame: 0,
        kept: HashMap::new(),
        made: WeakMap::new(),
        handles: HashMap::new(),
        names: HashMap::new(),
        kinds: None,
        scene: None,
        crossed: false,
        numbered: WeakMap::new(),
        next: 0,
        own: HashSet::new(),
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
                    mark_held(v, &mut b.handles, &b.names, now, &mut seen);
                }
            }
        }
        b.kept.retain(|_, k| now - k.seen <= KEEP);
        let sweep = now % SWEEP == 0;
        b.handles.retain(|_, h| {
            if h.held.is_some() && now - h.seen > KEEP {
                h.held = None;
            }
            h.held.is_some() || !sweep || h.known.deref().is_some()
        });
        if sweep {
            b.names.retain(|_, n| b.handles.contains_key(n));
        }
    });
}

fn mark_held(
    v: &Value,
    handles: &mut HashMap<u32, Named>,
    names: &HashMap<String, u32>,
    now: u64,
    looked: &mut HashSet<usize>,
) {
    match v {
        Value::Opaque(s) => {
            if let Some(h) = find(s, names).and_then(|n| handles.get_mut(&n)).filter(|h| h.handle == *s) {
                h.seen = now;
                if h.held.is_none() {
                    h.held = h.known.deref().map(JsValue::from);
                }
            }
        }
        Value::Array(a) if looked.insert(key(v).unwrap_or_default()) => {
            for x in a.iter() {
                mark_held(x, handles, names, now, looked);
            }
        }
        Value::Object(o) if looked.insert(key(v).unwrap_or_default()) => {
            for x in o.values() {
                mark_held(x, handles, names, now, looked);
            }
        }
        _ => {}
    }
}

/// Everything kept let go (Stop). A handle a node still has after it (a recording finishing) names
/// its object for as long as the page has it.
pub fn reset() {
    BRIDGE.with_borrow_mut(|b| {
        b.kept.clear();
        b.made = WeakMap::new();
        b.handles.values_mut().for_each(|h| h.held = None);
    });
}

/// How many values and handles are kept (tests).
pub fn kept() -> (usize, usize) {
    BRIDGE.with_borrow(|b| (b.kept.len(), b.handles.values().filter(|h| h.held.is_some()).count()))
}

/// How the page tells an object's kind (`host/kinds.ts`), for the handles made from here on.
pub fn set_kinds(kinds: Function) {
    BRIDGE.with_borrow_mut(|b| b.kinds = Some(kinds));
}

/// How the page finds its object for a 3D item (`host/three/`).
pub fn set_scene(object: Function) {
    BRIDGE.with_borrow_mut(|b| b.scene = Some(object));
}

/// Whether a 3D object came from the page since this was last asked.
pub fn take_crossed() -> bool {
    BRIDGE.with_borrow_mut(|b| std::mem::take(&mut b.crossed))
}

/// The 3D items in `v`.
pub fn three_in(v: &Value, found: &mut Vec<u32>) {
    match v {
        Value::Opaque(_) => found.extend(three::id_of(v)),
        Value::Array(a) => a.iter().for_each(|x| three_in(x, found)),
        Value::Object(o) => o.values().for_each(|x| three_in(x, found)),
        _ => {}
    }
}

/// A handle's number; `None` for one of another form (`handle:image-data-1-of#texture#a`).
fn find(handle: &str, names: &HashMap<String, u32>) -> Option<u32> {
    names.get(handle).copied().or_else(|| handle.rsplit_once('#')?.1.parse().ok())
}

/// The page object by a handle that names it ([`named`]), whatever object had the name before (the
/// browser gives a device it knows as a new object).
pub fn name(js: &JsValue, handle: &str) {
    let n = number(js, "js");
    BRIDGE.with_borrow_mut(|b| {
        if let Some(h) = b.handles.get_mut(&n)
            && h.handle != handle
        {
            handle.clone_into(&mut h.handle);
        }
        if b.names.get(handle) != Some(&n) {
            b.names.insert(handle.to_owned(), n);
        }
    });
}

/// The page object with this handle, if the page still has it.
pub fn named(handle: &str) -> Option<JsValue> {
    object(handle).filter(|o| !o.is_undefined())
}

/// The page object's number, naming it `handle:<kind>#<n>` if it has none: for a call that answers
/// an object by number (a camera's `<video>`).
pub fn number(js: &JsValue, kind: &str) -> u32 {
    BRIDGE.with_borrow_mut(|b| {
        let seen = b.frame;
        let object = js.dyn_ref::<Object>();
        if let Some(n) = object.and_then(|o| b.numbered.get(o).as_f64()).map(|n| n as u32)
            && let Some(h) = b.handles.get_mut(&n)
        {
            h.seen = seen;
            h.held.get_or_insert_with(|| js.clone());
            return n;
        }
        b.next += 1;
        let n = b.next;
        // A symbol, the one page value that is neither data nor an object: never handed over.
        let Some(o) = object else { return n };
        b.numbered.set(o, &JsValue::from(n));
        let handle = format!("handle:{kind}#{n}");
        b.handles.insert(n, Named { handle, held: Some(js.clone()), known: WeakRef::new(o), seen });
        n
    })
}

fn handle(js: &JsValue) -> Value {
    let known = BRIDGE.with_borrow(|b| {
        let n = b.numbered.get(js.dyn_ref::<Object>()?).as_f64()? as u32;
        Some(b.handles.get(&n)?.handle.clone())
    });
    // Asked outside the borrow: it is the page's code.
    let kinds = if known.is_none() { BRIDGE.with_borrow(|b| b.kinds.clone()) } else { None };
    let kind = kinds.and_then(|k| k.call1(&JsValue::UNDEFINED, js).ok()?.as_string());
    let kind = kind.as_deref().unwrap_or("js");
    if kind.starts_with("three#") {
        BRIDGE.with_borrow_mut(|b| b.crossed = true);
        return Value::Opaque(kind.to_owned());
    }
    if known.is_none() && kind.contains('#') {
        let handle = format!("handle:{kind}");
        name(js, &handle);
        return Value::Opaque(handle);
    }
    let n = number(js, kind);
    Value::Opaque(known.unwrap_or_else(|| format!("handle:{kind}#{n}")))
}

/// The page's object for a 3D item.
fn scene_object(v: &Value) -> Option<JsValue> {
    let n = three::id_of(v)?;
    // Called outside the borrow: it is the page's code.
    let scene = BRIDGE.with_borrow(|b| b.scene.clone())?;
    scene.call1(&JsValue::UNDEFINED, &JsValue::from(n)).ok().filter(|o| !o.is_undefined())
}

/// The page object a handle names; undefined when it's gone, or no page object's.
fn object(handle: &str) -> Option<JsValue> {
    BRIDGE.with_borrow_mut(|b| {
        let n = find(handle, &b.names)?;
        let frame = b.frame;
        let h = b.handles.get_mut(&n).filter(|h| h.handle == handle)?;
        h.seen = frame;
        Some(h.object())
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
        // One of the core's own handles, back through a page node.
        let own = s.starts_with("handle:") && BRIDGE.with_borrow(|b| b.own.contains(&s));
        return if own { Value::Opaque(s) } else { Value::Str(s) };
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
        // Else a native handle or a constructor's name: nothing a page holds.
        Value::Opaque(s) => scene_object(v).or_else(|| object(s)).unwrap_or_else(|| {
            BRIDGE.with_borrow_mut(|b| {
                if !b.own.contains(s) {
                    b.own.insert(s.clone());
                }
            });
            JsValue::from_str(s)
        }),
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

/// `v` as JavaScript has it, made for this once: nothing is kept for it to come back by.
pub fn fresh_js(v: &Value) -> JsValue {
    match v {
        Value::Array(a) => a.iter().map(fresh_js).collect::<Array>().into(),
        Value::Object(m) => {
            let o = Object::new();
            for (k, v) in m.iter() {
                let _ = Reflect::set(&o, &JsValue::from_str(k), &fresh_js(v));
            }
            o.into()
        }
        _ => make_js(v),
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
