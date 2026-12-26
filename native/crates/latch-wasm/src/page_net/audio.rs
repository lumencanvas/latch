//! Sound (`host/audio.ts`): Tone's nodes and the browser's own. A node's name is its handle's number,
//! so an audio wire's value is the node itself on the page.

use super::js::{get, items, message, num};
use crate::bridge::{self, to_js, to_value};
use js_sys::{Float32Array, Uint8Array};
use latch_core::net::{DecodedAudio, Ticket};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type AudioHost;

    #[wasm_bindgen(method, getter)]
    fn worklets(this: &AudioHost) -> Worklets;
    #[wasm_bindgen(method, catch, js_name = create)]
    fn js_create(this: &AudioHost, kind: &str, arg: &JsValue) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch)]
    fn master(this: &AudioHost) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = connect)]
    fn js_connect(this: &AudioHost, from: &JsValue, to: &JsValue, output: u32, input: u32) -> Result<(), JsValue>;
    #[wasm_bindgen(method, js_name = disconnect)]
    fn js_disconnect(this: &AudioHost, from: &JsValue, to: &JsValue);
    #[wasm_bindgen(method, catch, js_name = set)]
    fn js_set(this: &AudioHost, node: &JsValue, what: &str, value: &JsValue) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch, js_name = call)]
    fn js_call(this: &AudioHost, node: &JsValue, method: &str, offset: &JsValue) -> Result<(), JsValue>;
    #[wasm_bindgen(method, js_name = dispose)]
    fn js_dispose(this: &AudioHost, node: &JsValue);
    #[wasm_bindgen(method, js_name = read)]
    fn js_read(this: &AudioHost, node: &JsValue, n: u32) -> JsValue;
    #[wasm_bindgen(method, js_name = readBytes)]
    fn js_read_bytes(this: &AudioHost, node: &JsValue, n: u32) -> Uint8Array;
    #[wasm_bindgen(method, catch, js_name = post)]
    fn js_post(this: &AudioHost, node: &JsValue, message: &JsValue) -> Result<(), JsValue>;
    #[wasm_bindgen(method, js_name = time)]
    fn js_time(this: &AudioHost) -> f64;
    #[wasm_bindgen(method, js_name = heardTime)]
    fn js_heard_time(this: &AudioHost) -> f64;
    #[wasm_bindgen(method, js_name = voiceMouth)]
    fn js_voice_mouth(this: &AudioHost, audio: &JsValue, frame: &JsValue);
    #[wasm_bindgen(method, js_name = workstationPlays)]
    fn js_workstation_plays(this: &AudioHost, node: &str, config: &JsValue);
    #[wasm_bindgen(method, js_name = sampleRate)]
    fn js_sample_rate(this: &AudioHost) -> f64;
    #[wasm_bindgen(method, js_name = decode)]
    fn js_decode(this: &AudioHost, bytes: Uint8Array, rate: f64) -> f64;
    #[wasm_bindgen(method, js_name = takeDecoded)]
    fn js_take_decoded(this: &AudioHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = micLive)]
    fn js_mic_live(this: &AudioHost) -> bool;
    #[wasm_bindgen(method, js_name = mic)]
    fn js_mic(this: &AudioHost) -> JsValue;
    #[wasm_bindgen(method, js_name = micRequest)]
    fn js_mic_request(this: &AudioHost) -> f64;
    #[wasm_bindgen(method, js_name = takeMic)]
    fn js_take_mic(this: &AudioHost, ticket: f64) -> JsValue;

    /// `host/worklets.ts`.
    type Worklets;

    #[wasm_bindgen(method, js_name = ready)]
    fn js_ready(this: &Worklets, name: &str) -> JsValue;
    #[wasm_bindgen(method, js_name = received)]
    fn js_received(this: &Worklets, node: &JsValue) -> JsValue;
}

pub struct PageAudio {
    host: AudioHost,
    worklets: Worklets,
    /// bellows' kernel: there's one at a time.
    kernel: String,
    /// The first call that threw since [`PageAudio::fault`] was asked.
    fault: Option<String>,
}

pub fn floats(v: &JsValue) -> Vec<f32> {
    v.dyn_ref::<Float32Array>().map(Float32Array::to_vec).unwrap_or_default()
}

impl PageAudio {
    pub fn new(host: AudioHost) -> Self {
        PageAudio { worklets: host.worklets(), host, kernel: String::new(), fault: None }
    }

    pub fn fault(&mut self) -> Option<String> {
        self.fault.take()
    }

    /// A call's answer; what it threw is kept as the fault.
    fn heard<T>(&mut self, answer: Result<T, JsValue>) -> Option<T> {
        answer.map_err(|e| self.fault.get_or_insert_with(|| message(&e)).clone()).ok()
    }

    /// What `name` names in the graph.
    fn node(&mut self, name: &str) -> Option<JsValue> {
        if name == "master" {
            let master = self.host.master();
            return self.heard(master);
        }
        // A node's param (a Gain's `gain`), for a signal to drive.
        match name.split_once('.') {
            Some((node, param)) => Self::made(node).map(|node| get(&node, param)),
            None => Self::made(name),
        }
    }

    /// The node numbered `name`; none once the page has let it go.
    pub fn made(name: &str) -> Option<JsValue> {
        let node = to_js(&Value::Opaque(format!("handle:audio#{name}")));
        node.is_object().then_some(node)
    }

    fn name(node: &JsValue) -> String {
        bridge::number(node, "audio").to_string()
    }

    pub fn module(&self, name: &str) -> Result<bool, String> {
        let answer = self.worklets.js_ready(name);
        answer.as_string().map_or(Ok(answer.is_truthy()), Err)
    }

    pub fn create(&mut self, kind: &str, arg: &Value) -> String {
        // A stream or an element is named by its handle.
        let arg = match arg {
            Value::Str(handle) if kind.starts_with("Media") => to_js(&Value::Opaque(format!("handle:{handle}"))),
            arg => to_js(arg),
        };
        let made = self.host.js_create(kind, &arg);
        let Some(node) = self.heard(made) else { return String::new() };
        let name = Self::name(&node);
        if kind == "kernel" {
            self.kernel.clone_from(&name);
        }
        name
    }

    pub fn connect(&mut self, from: &str, to: &str, output: u32, input: u32) {
        let to = if to == "destination" { Some(to.into()) } else { self.node(to) };
        let (Some(from), Some(to)) = (self.node(from), to) else { return };
        let done = self.host.js_connect(&from, &to, output, input);
        self.heard(done);
    }

    pub fn disconnect(&mut self, from: &str, to: Option<&str>) {
        let Some(from) = self.node(from) else { return };
        match to.map(|to| self.node(to)) {
            None => self.host.js_disconnect(&from, &JsValue::NULL),
            Some(Some(to)) => self.host.js_disconnect(&from, &to),
            Some(None) => {}
        }
    }

    pub fn set(&mut self, node: &str, what: &str, value: &Value) {
        let Some(node) = self.node(node) else { return };
        let value = match value {
            Value::Str(wave) if what == "periodicWave" => self.node(wave).unwrap_or(JsValue::UNDEFINED),
            value => to_js(value),
        };
        let done = self.host.js_set(&node, what, &value);
        self.heard(done);
    }

    /// `args`: none, or the offset a player starts from.
    pub fn call(&mut self, node: &str, method: &str, args: &[Value]) {
        let Some(node) = self.node(node) else { return };
        let done = self.host.js_call(&node, method, &args.first().map_or(JsValue::UNDEFINED, to_js));
        self.heard(done);
    }

    pub fn dispose(&mut self, node: &str) {
        if let Some(node) = self.node(node) {
            self.host.js_dispose(&node);
        }
    }

    pub fn read(&mut self, node: &str, n: usize) -> Vec<f64> {
        let Some(node) = self.node(node) else { return vec![f64::NEG_INFINITY; n] };
        let read = self.host.js_read(&node, n as u32);
        read.as_f64().map_or_else(|| floats(&read).into_iter().map(f64::from).collect(), |level| vec![level])
    }

    pub fn read_bytes(&mut self, node: &str, n: usize) -> Vec<f64> {
        let Some(node) = self.node(node) else { return vec![0.0; n] };
        self.host.js_read_bytes(&node, n as u32).to_vec().into_iter().map(f64::from).collect()
    }

    pub fn kernel_post(&mut self, message: &Value) {
        let kernel = self.kernel.clone();
        self.post(&kernel, message);
    }

    pub fn post(&mut self, node: &str, message: &Value) {
        let Some(node) = self.node(node) else { return };
        let done = self.host.js_post(&node, &to_js(message));
        self.heard(done);
    }

    fn posted(&mut self, node: &str) -> std::vec::IntoIter<JsValue> {
        self.node(node).map_or_else(|| Vec::new().into_iter(), |node| items(&self.worklets.js_received(&node)))
    }

    /// A tap's blocks, `[left, right]` each.
    pub fn blocks(&mut self, node: &str) -> Vec<(Vec<f32>, Vec<f32>)> {
        self.posted(node)
            .map(|block| {
                let mut sides = items(&block).map(|side| floats(&side));
                (sides.next().unwrap_or_default(), sides.next().unwrap_or_default())
            })
            .collect()
    }

    pub fn received(&mut self, node: &str) -> Vec<Value> {
        self.posted(node).map(|m| to_value(&m)).collect()
    }

    pub fn time(&self) -> f64 {
        self.host.js_time()
    }

    pub fn heard_time(&self) -> f64 {
        self.host.js_heard_time()
    }

    pub fn voice_mouth(&self, audio: &str, frame: &Value) {
        if let Some(audio) = Self::made(audio) {
            self.host.js_voice_mouth(&audio, &to_js(frame));
        }
    }

    pub fn workstation_plays(&self, node: &str, config: &Value) {
        self.host.js_workstation_plays(node, &to_js(config));
    }

    pub fn sample_rate(&self) -> f64 {
        self.host.js_sample_rate()
    }

    pub fn decode(&self, bytes: &[u8], rate: f64) -> Ticket {
        self.host.js_decode(Uint8Array::from(bytes), rate) as Ticket
    }

    pub fn decoded(&self, ticket: Ticket) -> Option<Result<DecodedAudio, String>> {
        let answer = self.host.js_take_decoded(ticket as f64);
        if !answer.is_object() {
            return None;
        }
        if let Some(failed) = get(&answer, "failed").as_string() {
            return Some(Err(failed));
        }
        let channels = items(&get(&answer, "channels")).map(|c| floats(&c)).collect();
        Some(Ok(DecodedAudio { channels, sample_rate: num(&answer, "sampleRate") }))
    }

    pub fn mic_live(&self) -> bool {
        self.host.js_mic_live()
    }

    pub fn mic_source(&self) -> Option<String> {
        let mic = self.host.js_mic();
        mic.is_object().then(|| Self::name(&mic))
    }

    pub fn mic_request(&self) -> Ticket {
        self.host.js_mic_request() as Ticket
    }

    pub fn mic_opened(&self, ticket: Ticket) -> Option<Result<(), String>> {
        let answer = self.host.js_take_mic(ticket as f64);
        answer.is_object().then(|| get(&answer, "failed").as_string().map_or(Ok(()), Err))
    }
}
