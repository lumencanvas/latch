//! The page's Web Bluetooth (`host/bluetooth.ts`). A device goes down a wire as itself: its handle
//! names it by its id, as a native host's does (`handle:ble-device#<id>`).

use super::js::{get, items, on, text};
use crate::bridge;
use js_sys::{Array, Uint8Array};
use latch_core::net::{BleDevice, BleEvent, BleValue, BleWrite, DomError, Ticket};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type BluetoothHost;

    #[wasm_bindgen(method)]
    pub fn supported(this: &BluetoothHost) -> bool;
    #[wasm_bindgen(method, js_name = request)]
    fn js_request(this: &BluetoothHost, options: JsValue) -> f64;
    #[wasm_bindgen(method, js_name = granted)]
    fn js_granted(this: &BluetoothHost, id: &str) -> f64;
    #[wasm_bindgen(method, js_name = devices)]
    fn js_devices(this: &BluetoothHost) -> f64;
    #[wasm_bindgen(method)]
    fn know(this: &BluetoothHost, device: &JsValue);
    #[wasm_bindgen(method)]
    pub fn name(this: &BluetoothHost, id: &str) -> Option<String>;
    #[wasm_bindgen(method, js_name = connect)]
    fn js_connect(this: &BluetoothHost, id: &str) -> f64;
    #[wasm_bindgen(method)]
    pub fn disconnect(this: &BluetoothHost, id: &str);
    #[wasm_bindgen(method, js_name = service)]
    fn js_service(this: &BluetoothHost, id: &str, name: JsValue) -> f64;
    #[wasm_bindgen(method, js_name = services)]
    fn js_services(this: &BluetoothHost, id: &str) -> f64;
    #[wasm_bindgen(method, js_name = characteristic)]
    fn js_characteristic(this: &BluetoothHost, id: &str, service: &str, name: JsValue) -> f64;
    #[wasm_bindgen(method, js_name = characteristics)]
    fn js_characteristics(this: &BluetoothHost, id: &str, service: &str) -> f64;
    #[wasm_bindgen(method, js_name = notify)]
    fn js_notify(this: &BluetoothHost, id: &str, service: &str, characteristic: &str, on: bool) -> f64;
    #[wasm_bindgen(method, js_name = write)]
    fn js_write(
        this: &BluetoothHost,
        id: &str,
        service: &str,
        characteristic: &str,
        bytes: Uint8Array,
        how: &str,
    ) -> f64;
    #[wasm_bindgen(method, js_name = read)]
    fn js_read(this: &BluetoothHost, id: &str, service: &str, characteristic: &str) -> f64;
    #[wasm_bindgen(method, js_name = answer)]
    fn js_answer(this: &BluetoothHost, ticket: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = ignore)]
    fn js_ignore(this: &BluetoothHost, ticket: f64);
    #[wasm_bindgen(method, js_name = listen)]
    fn js_listen(this: &BluetoothHost, id: &str) -> f64;
    #[wasm_bindgen(method, js_name = heard)]
    fn js_heard(this: &BluetoothHost, listener: f64) -> Array;
    #[wasm_bindgen(method, js_name = unlisten)]
    fn js_unlisten(this: &BluetoothHost, listener: f64);
}

fn handle(id: &str) -> String {
    format!("handle:ble-device#{id}")
}

fn device(js: &JsValue) -> BleDevice {
    let id = text(js, "id");
    bridge::name(js, &handle(&id));
    BleDevice { id, name: get(js, "name").as_string() }
}

fn strings(js: &JsValue) -> Vec<String> {
    items(&Array::from(js)).filter_map(|s| s.as_string()).collect()
}

/// `[uuid, properties]`.
fn characteristic(js: &JsValue) -> (String, Vec<String>) {
    let pair = Array::from(js);
    (pair.get(0).as_string().unwrap_or_default(), strings(&pair.get(1)))
}

fn value(answer: &JsValue) -> Result<BleValue, DomError> {
    if let Some(name) = get(answer, "failed").as_string() {
        return Err(DomError::new(&name, &text(answer, "message")));
    }
    let has = |k: &str| Some(get(answer, k)).filter(|v| !v.is_undefined());
    Ok(if let Some(d) = has("device") {
        BleValue::Device(device(&d))
    } else if let Some(list) = has("devices") {
        BleValue::Devices(items(&Array::from(&list)).map(|d| device(&d)).collect())
    } else if let Some(s) = has("service") {
        BleValue::Service(s.as_string().unwrap_or_default())
    } else if let Some(list) = has("services") {
        BleValue::Services(strings(&list))
    } else if let Some(c) = has("characteristic") {
        BleValue::Characteristic(characteristic(&c).0, characteristic(&c).1)
    } else if let Some(list) = has("characteristics") {
        BleValue::Characteristics(items(&Array::from(&list)).map(|c| characteristic(&c)).collect())
    } else if let Some(b) = has("bytes") {
        BleValue::Bytes(Uint8Array::from(b).to_vec())
    } else {
        BleValue::Done
    })
}

fn event(e: &JsValue) -> BleEvent {
    if on(e, "drop") {
        return BleEvent::Drop;
    }
    BleEvent::Notify { characteristic: text(e, "characteristic"), bytes: Uint8Array::from(get(e, "bytes")).to_vec() }
}

impl BluetoothHost {
    pub fn request(&self, options: &Value) -> Ticket {
        self.js_request(bridge::to_js(options)) as Ticket
    }

    pub fn granted(&self, id: &str) -> Ticket {
        self.js_granted(id) as Ticket
    }

    pub fn devices(&self) -> Ticket {
        self.js_devices() as Ticket
    }

    pub fn connect(&self, id: &str) -> Ticket {
        self.js_connect(id) as Ticket
    }

    pub fn service(&self, id: &str, name: &Value) -> Ticket {
        self.js_service(id, bridge::to_js(name)) as Ticket
    }

    pub fn services(&self, id: &str) -> Ticket {
        self.js_services(id) as Ticket
    }

    pub fn characteristic(&self, id: &str, service: &str, name: &Value) -> Ticket {
        self.js_characteristic(id, service, bridge::to_js(name)) as Ticket
    }

    pub fn characteristics(&self, id: &str, service: &str) -> Ticket {
        self.js_characteristics(id, service) as Ticket
    }

    pub fn notify(&self, id: &str, service: &str, characteristic: &str, on: bool) -> Ticket {
        self.js_notify(id, service, characteristic, on) as Ticket
    }

    pub fn write(&self, id: &str, service: &str, characteristic: &str, bytes: &[u8], kind: BleWrite) -> Ticket {
        let how = match kind {
            BleWrite::Default => "writeValue",
            BleWrite::WithResponse => "writeValueWithResponse",
            BleWrite::WithoutResponse => "writeValueWithoutResponse",
        };
        self.js_write(id, service, characteristic, Uint8Array::from(bytes), how) as Ticket
    }

    pub fn read(&self, id: &str, service: &str, characteristic: &str) -> Ticket {
        self.js_read(id, service, characteristic) as Ticket
    }

    pub fn answer(&self, ticket: Ticket) -> Option<Result<BleValue, DomError>> {
        let answer = self.js_answer(ticket as f64);
        (!answer.is_undefined()).then(|| value(&answer))
    }

    pub fn ignore(&self, ticket: Ticket) {
        self.js_ignore(ticket as f64);
    }

    /// The device may be one a page node chose: the host learns of it here, where a node's use of a
    /// device begins.
    pub fn listen(&self, id: &str) -> Ticket {
        if let Some(d) = bridge::named(&handle(id)) {
            self.know(&d);
        }
        self.js_listen(id) as Ticket
    }

    pub fn heard(&self, listener: Ticket) -> Vec<BleEvent> {
        items(&self.js_heard(listener as f64)).map(|e| event(&e)).collect()
    }

    pub fn unlisten(&self, listener: Ticket) {
        self.js_unlisten(listener as f64);
    }
}
