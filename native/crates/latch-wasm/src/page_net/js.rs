//! Reading what the page's host answers with: plain objects and arrays of numbers and strings.

use js_sys::{Array, Object, Reflect};
use wasm_bindgen::JsValue;

pub fn get(o: &JsValue, k: &str) -> JsValue {
    Reflect::get(o, &JsValue::from_str(k)).unwrap_or(JsValue::UNDEFINED)
}

/// A number, or 0.
pub fn num(o: &JsValue, k: &str) -> f64 {
    get(o, k).as_f64().unwrap_or(0.0)
}

pub fn text(o: &JsValue, k: &str) -> String {
    get(o, k).as_string().unwrap_or_default()
}

pub fn on(o: &JsValue, k: &str) -> bool {
    get(o, k).as_bool().unwrap_or(false)
}

/// An array's items; none for anything else.
pub fn items(v: &JsValue) -> std::vec::IntoIter<JsValue> {
    if Array::is_array(v) { Array::from(v).to_vec().into_iter() } else { Vec::new().into_iter() }
}

pub fn numbers(v: &JsValue) -> Vec<f64> {
    items(v).map(|n| n.as_f64().unwrap_or(0.0)).collect()
}

/// `[a, b]`.
pub fn pair(v: &JsValue) -> Option<(f64, f64)> {
    let mut n = items(v).filter_map(|n| n.as_f64());
    Some((n.next()?, n.next()?))
}

/// What a call that threw said.
pub fn message(e: &JsValue) -> String {
    match get(e, "message").as_string() {
        Some(m) => m,
        None => e.as_string().unwrap_or_else(|| format!("{e:?}")),
    }
}

/// What a host's calls threw, where a call can't say so itself: the first since it was last taken. It
/// becomes the error of the node that ran ([`latch_core::net::Net::fault`]). An import that can throw at
/// what a person made (a scene, a picture) is a `catch` one and goes through here: thrown on through the
/// core's own frames, it would leave the core unusable.
#[derive(Default)]
pub struct Faults(Option<String>);

impl Faults {
    /// A call's answer, or none if it threw.
    pub fn answer<T>(&mut self, made: Result<T, JsValue>) -> Option<T> {
        made.map_err(|e| self.0.get_or_insert_with(|| message(&e)).clone()).ok()
    }

    pub fn take(&mut self) -> Option<String> {
        self.0.take()
    }
}

/// A plain object of these fields.
pub fn object<const N: usize>(fields: [(&str, JsValue); N]) -> JsValue {
    let o = Object::new();
    for (k, v) in fields {
        let _ = Reflect::set(&o, &k.into(), &v);
    }
    o.into()
}
