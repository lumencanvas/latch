//! The page's own JavaScript for the nodes that need some (`host/scripts.ts`).

use super::js::{get, items, message, text};
use crate::bridge::{map_from_js, map_to_object, to_js, to_value};
use js_sys::Array;
use latch_core::host::{Collation, ScriptHost};
use latch_value::{Map, Value};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type ScriptsHost;

    #[wasm_bindgen(method, js_name = formatReady)]
    fn js_format_ready(this: &ScriptsHost, kind: &str) -> JsValue;
    #[wasm_bindgen(method, catch, js_name = format)]
    fn js_format(this: &ScriptsHost, name: &str, args: &Array) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = cronNext)]
    fn js_cron_next(this: &ScriptsHost, pattern: &str, from: f64) -> Result<Option<f64>, JsValue>;
    #[wasm_bindgen(method, catch, js_name = shape)]
    fn js_shape(this: &ScriptsHost, node: &str, input: &JsValue) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = readShaped)]
    fn js_read_shaped(this: &ScriptsHost, node: &str, text: &str) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, js_name = function)]
    fn js_function(
        this: &ScriptsHost,
        node: &str,
        code: &str,
        inputs: &JsValue,
        controls: &JsValue,
        total: f64,
        delta: f64,
        count: f64,
    ) -> JsValue;
    #[wasm_bindgen(method, js_name = expression)]
    fn js_expression(
        this: &ScriptsHost,
        node: &str,
        expression: &str,
        inputs: &JsValue,
        total: f64,
        delta: f64,
        count: f64,
    ) -> JsValue;
    #[wasm_bindgen(method, catch, js_name = formatNumber)]
    fn js_format_number(
        this: &ScriptsHost,
        value: f64,
        style: &str,
        currency: &str,
        decimals: f64,
        locale: &str,
    ) -> Result<String, JsValue>;
    #[wasm_bindgen(method, js_name = order)]
    fn js_order(this: &ScriptsHost, texts: &Array, by: &str, descending: bool) -> Vec<u32>;
    #[wasm_bindgen(method, js_name = selectHtml)]
    fn js_select_html(this: &ScriptsHost, html: &str, selector: &str, attribute: &str) -> JsValue;
}

/// Held as the nodes' [`ScriptHost`].
pub struct PageScripts(pub ScriptsHost);

// As `PageNet` is: a page's wasm has one thread.
unsafe impl Send for PageScripts {}

impl ScriptHost for PageScripts {
    fn format_ready(&mut self, kind: &str) -> Result<bool, String> {
        let ready = self.0.js_format_ready(kind);
        ready.as_string().map_or_else(|| Ok(ready.is_truthy()), Err)
    }

    fn format(&mut self, name: &str, args: &[Value]) -> Result<Value, String> {
        let args: Array = args.iter().map(to_js).collect();
        self.0.js_format(name, &args).map(|v| to_value(&v)).map_err(|e| message(&e))
    }

    fn cron_next(&mut self, pattern: &str, from: f64) -> Result<Option<f64>, String> {
        self.0.js_cron_next(pattern, from).map_err(|e| message(&e))
    }

    fn shape(&mut self, node: &str, input: &Value) -> Result<Value, String> {
        self.0.js_shape(node, &to_js(input)).map(|v| to_value(&v)).map_err(|e| message(&e))
    }

    fn read_shaped(&mut self, node: &str, reply: &str) -> Result<Option<(Value, Vec<String>)>, String> {
        let read = self.0.js_read_shaped(node, reply).map_err(|e| message(&e))?;
        let issues = || items(&get(&read, "issues")).filter_map(|i| i.as_string()).collect();
        Ok(read.is_object().then(|| (to_value(&get(&read, "value")), issues())))
    }

    fn function(
        &mut self,
        node: &str,
        code: &str,
        inputs: &Map,
        controls: &Map,
        [total, delta, count]: [f64; 3],
    ) -> Map {
        let controls: Map = controls
            .iter()
            .filter(|(k, _)| *k != "code" && *k != latch_core::trust::CODE_DISABLED_KEY)
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let (inputs, controls) = (map_to_object(inputs), map_to_object(&controls));
        map_from_js(&self.0.js_function(node, code, &inputs, &controls, total, delta, count))
    }

    fn expression(&mut self, node: &str, expression: &str, inputs: &Map, [total, delta, count]: [f64; 3]) -> Map {
        map_from_js(&self.0.js_expression(node, expression, &map_to_object(inputs), total, delta, count))
    }

    fn format_number(
        &mut self,
        value: f64,
        style: &str,
        currency: &str,
        decimals: f64,
        locale: &str,
    ) -> Result<String, String> {
        self.0.js_format_number(value, style, currency, decimals, locale).map_err(|e| message(&e))
    }

    fn order(&mut self, texts: &[&str], by: Collation, descending: bool) -> Vec<usize> {
        let by = match by {
            Collation::Plain => "plain",
            Collation::Natural => "natural",
            Collation::Numeric => "numeric",
        };
        let texts: Array = texts.iter().map(|t| JsValue::from_str(t)).collect();
        self.0.js_order(&texts, by, descending).into_iter().map(|i| i as usize).collect()
    }

    fn select_html(&mut self, html: &str, selector: &str, attribute: &str) -> Result<Vec<String>, String> {
        let found = self.0.js_select_html(html, selector, attribute);
        match text(&found, "error") {
            e if e.is_empty() => Ok(items(&get(&found, "value")).filter_map(|v| v.as_string()).collect()),
            e => Err(e),
        }
    }
}
