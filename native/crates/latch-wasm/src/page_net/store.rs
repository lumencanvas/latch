//! Store's values (`host/store.ts`): the page's cache, which its TypeScript Store nodes read too.

use super::js::{get, num, on};
use crate::bridge;
use latch_core::net::{SharedStore, StoreEntry};
use latch_value::Value;
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type StoreHost;

    #[wasm_bindgen(method)]
    fn read(this: &StoreHost, scope: &str, key: &str) -> JsValue;
    #[wasm_bindgen(method)]
    fn write(this: &StoreHost, scope: &str, key: &str, value: &JsValue) -> Option<String>;
    #[wasm_bindgen(method)]
    fn clear(this: &StoreHost, scope: &str, key: &str);
    #[wasm_bindgen(method)]
    fn reload(this: &StoreHost, scope: &str, key: &str);
}

/// Names whose value is kept in both forms; past this they start over.
const MAX_KEPT: usize = 500;

pub struct PageStore {
    host: StoreHost,
    /// Lists and objects as last given, by name: the page's, and the engine's of it. The same one
    /// next frame is then the same value down a wire, and isn't copied again.
    kept: HashMap<(String, String), (JsValue, Value)>,
}

/// Does it hold something of the page's by handle (a Blob)? Handles are let go when unused.
fn holds_handle(v: &Value) -> bool {
    match v {
        Value::Opaque(_) => true,
        Value::Array(a) => a.iter().any(holds_handle),
        Value::Object(o) => o.values().any(holds_handle),
        _ => false,
    }
}

impl PageStore {
    pub fn new(host: StoreHost) -> PageStore {
        PageStore { host, kept: HashMap::new() }
    }

    fn keep(&mut self, scope: &str, key: &str, js: &JsValue, value: &Value) {
        if !js.is_object() || holds_handle(value) {
            return;
        }
        if self.kept.len() >= MAX_KEPT {
            self.kept.clear();
        }
        self.kept.insert((scope.to_owned(), key.to_owned()), (js.clone(), value.clone()));
    }
}

impl SharedStore for PageStore {
    fn read(&mut self, scope: &str, key: &str) -> StoreEntry {
        let e = self.host.read(scope, key);
        let js = get(&e, "value");
        let known = js
            .is_object()
            .then(|| self.kept.get(&(scope.to_owned(), key.to_owned())))
            .flatten()
            .filter(|(was, _)| *was == js)
            .map(|(_, v)| v.clone());
        let value = known.unwrap_or_else(|| {
            let v = bridge::to_value(&js);
            self.keep(scope, key, &js, &v);
            v
        });
        StoreEntry { value, exists: on(&e, "exists"), loaded: on(&e, "loaded"), version: num(&e, "version") }
    }

    fn write(&mut self, scope: &str, key: &str, value: &Value) -> Option<String> {
        let js = bridge::to_js(value);
        let refused = self.host.write(scope, key, &js);
        if refused.is_none() {
            self.keep(scope, key, &js, value);
        }
        refused
    }

    fn clear(&mut self, scope: &str, key: &str) {
        self.host.clear(scope, key);
    }

    fn reload(&mut self, scope: &str, key: &str) {
        self.host.reload(scope, key);
    }
}
