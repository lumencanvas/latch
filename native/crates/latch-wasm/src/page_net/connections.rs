//! The app's connections (`host/connections.ts`).

use super::js::{get, items, num};
use crate::bridge::{to_js, to_value};
use js_sys::{Array, Object, Reflect};
use latch_core::net::{AiEndpoint, Connection, Http, Listener, Message, Mqtt, Settled, Socket, Status, Ticket};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type ConnectionsHost;

    #[wasm_bindgen(method, js_name = find)]
    fn js_find(this: &ConnectionsHost, id: &str) -> Option<PageConnection>;
    #[wasm_bindgen(method, js_name = listenerOn)]
    fn js_listener_on(this: &ConnectionsHost, listener: f64) -> Option<PageConnection>;
    #[wasm_bindgen(method, js_name = received)]
    fn js_received(this: &ConnectionsHost, listener: f64) -> Array;
    #[wasm_bindgen(method, js_name = unlisten)]
    fn js_unlisten(this: &ConnectionsHost, listener: f64);
    #[wasm_bindgen(method, js_name = takeSettled)]
    fn js_take_settled(this: &ConnectionsHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = takeAnswer)]
    fn js_take_answer(this: &ConnectionsHost, ticket: f64) -> JsValue;

    /// One of them (`PageConnection`).
    pub type PageConnection;

    #[wasm_bindgen(method, js_name = config)]
    fn js_config(this: &PageConnection) -> JsValue;
    #[wasm_bindgen(method, js_name = protocol)]
    fn js_protocol(this: &PageConnection) -> String;
    #[wasm_bindgen(method, js_name = status)]
    fn js_status(this: &PageConnection) -> String;
    #[wasm_bindgen(method, js_name = canConnect)]
    fn js_can_connect(this: &PageConnection) -> bool;
    #[wasm_bindgen(method, js_name = dial)]
    fn js_dial(this: &PageConnection);
    #[wasm_bindgen(method, js_name = subscribe)]
    fn js_subscribe(this: &PageConnection, topic: &JsValue, qos: &JsValue);
    #[wasm_bindgen(method, js_name = unsubscribe)]
    fn js_unsubscribe(this: &PageConnection, topic: &JsValue);
    #[wasm_bindgen(method, js_name = listen)]
    fn js_listen(this: &PageConnection) -> f64;
    #[wasm_bindgen(method, js_name = publish)]
    fn js_publish(this: &PageConnection, topic: &JsValue, data: &JsValue, qos: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = send)]
    fn js_send(this: &PageConnection, data: &JsValue);
    #[wasm_bindgen(method, js_name = request)]
    fn js_request(this: &PageConnection, opts: &Object) -> f64;
    #[wasm_bindgen(method, js_name = executeTemplate)]
    fn js_execute_template(this: &PageConnection, template: &JsValue, params: &JsValue, opts: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = stream)]
    fn js_stream(this: &PageConnection, messages: &JsValue, opts: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = ask)]
    fn js_ask(this: &PageConnection, image_url: &str, question: &str, opts: &JsValue) -> f64;
}

/// The connections, and the one looked up last: the engine borrows it for a call.
pub struct PageConnections {
    host: ConnectionsHost,
    found: Option<Found>,
}

struct Found {
    js: PageConnection,
    protocol: String,
}

impl PageConnections {
    pub fn new(host: ConnectionsHost) -> PageConnections {
        PageConnections { host, found: None }
    }

    fn lend(&mut self, js: Option<PageConnection>) -> Option<&mut dyn Connection> {
        self.found = js.map(|js| Found { protocol: js.js_protocol(), js });
        self.found.as_mut().map(|c| c as &mut dyn Connection)
    }

    pub fn find(&mut self, id: &str) -> Option<&mut dyn Connection> {
        let js = self.host.js_find(id);
        self.lend(js)
    }

    pub fn listener_on(&mut self, listener: Listener) -> Option<&mut dyn Connection> {
        let js = self.host.js_listener_on(listener as f64);
        self.lend(js)
    }

    pub fn received(&self, listener: Listener) -> Vec<Message> {
        items(&self.host.js_received(listener as f64))
            .map(|m| Message { topic: get(&m, "topic").as_string(), data: to_value(&get(&m, "data")) })
            .collect()
    }

    pub fn unlisten(&self, listener: Listener) {
        self.host.js_unlisten(listener as f64);
    }

    pub fn settled(&self, ticket: Ticket) -> Option<Settled> {
        let s = self.host.js_take_settled(ticket as f64);
        s.is_object()
            .then(|| Settled { seq: num(&s, "seq") as u64, result: get(&s, "failed").as_string().map_or(Ok(()), Err) })
    }

    pub fn answered(&self, ticket: Ticket) -> Option<Result<Value, String>> {
        let a = self.host.js_take_answer(ticket as f64);
        a.is_object().then(|| get(&a, "failed").as_string().map_or_else(|| Ok(to_value(&get(&a, "value"))), Err))
    }
}

impl Connection for Found {
    fn protocol(&self) -> &str {
        &self.protocol
    }
    fn config(&self) -> Value {
        to_value(&self.js.js_config())
    }
    fn status(&self) -> Status {
        match self.js.js_status().as_str() {
            "connected" => Status::Connected,
            "connecting" => Status::Connecting,
            "reconnecting" => Status::Reconnecting,
            "error" => Status::Error,
            _ => Status::Disconnected,
        }
    }
    fn can_connect(&self) -> bool {
        self.js.js_can_connect()
    }
    fn dial(&mut self) {
        self.js.js_dial();
    }
    fn mqtt(&mut self) -> Option<&mut dyn Mqtt> {
        (self.protocol == "mqtt").then_some(self as &mut dyn Mqtt)
    }
    fn http(&mut self) -> Option<&mut dyn Http> {
        (self.protocol == "http").then_some(self as &mut dyn Http)
    }
    fn socket(&mut self) -> Option<&mut dyn Socket> {
        (self.protocol == "websocket").then_some(self as &mut dyn Socket)
    }
    fn ai_endpoint(&mut self) -> Option<&mut dyn AiEndpoint> {
        (self.protocol == "ai-endpoint").then_some(self as &mut dyn AiEndpoint)
    }
}

impl Mqtt for Found {
    fn subscribe(&mut self, topic: &Value, qos: &Value) {
        self.js.js_subscribe(&to_js(topic), &to_js(qos));
    }
    fn unsubscribe(&mut self, topic: &Value) {
        self.js.js_unsubscribe(&to_js(topic));
    }
    fn listen(&mut self) -> Listener {
        self.js.js_listen() as Listener
    }
    fn publish(&mut self, topic: &Value, data: &Value, qos: &Value) -> Ticket {
        self.js.js_publish(&to_js(topic), &to_js(data), &to_js(qos)) as Ticket
    }
}

impl Socket for Found {
    fn listen(&mut self) -> Listener {
        self.js.js_listen() as Listener
    }
    fn send(&mut self, data: &Value) {
        self.js.js_send(&to_js(data));
    }
}

impl Http for Found {
    fn request(&mut self, method: &Value, path: &Value, headers: &Value, body: &Value) -> Ticket {
        let opts = Object::new();
        for (k, v) in [("method", method), ("path", path), ("headers", headers), ("body", body)] {
            let _ = Reflect::set(&opts, &k.into(), &to_js(v));
        }
        self.js.js_request(&opts) as Ticket
    }
    fn execute_template(&mut self, template: &Value, params: &Value, opts: &Value) -> Ticket {
        self.js.js_execute_template(&to_js(template), &to_js(params), &to_js(opts)) as Ticket
    }
}

impl AiEndpoint for Found {
    fn stream(&mut self, messages: &Value, opts: &Value) -> Ticket {
        self.js.js_stream(&to_js(messages), &to_js(opts)) as Ticket
    }
    fn ask(&mut self, image_url: &str, question: &str, opts: &Value) -> Ticket {
        self.js.js_ask(image_url, question, &to_js(opts)) as Ticket
    }
}
