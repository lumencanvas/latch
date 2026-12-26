//! The page as the nodes' host: [`Net`] by calling the object the page gives
//! (`src/renderer/engine/hybrid/host/`), which calls the services the TypeScript nodes call. A
//! module here for each domain, with the TypeScript file of the same name on the other side; this
//! one hands each of `Net`'s calls to its domain. A call not here keeps `Net`'s default (a host
//! without that service), so a node leaves `nodes.rs`'s list of the page's own only with its calls
//! answered.
//!
//! A page object (a texture, a `<video>`, an audio node) is a handle to the nodes
//! ([`crate::bridge`]); a call that answers one in time gives its ticket, and the node asks for the
//! answer in the frames after.

mod gfx;
mod input;
mod js;
mod store;

use crate::bridge;
use gfx::{GfxHost, PageGfx};
use input::InputHost;
use latch_core::canvas::ImageData;
use latch_core::gfx::Gfx;
use latch_core::input::{KeyEvent, PointerState};
use latch_core::net::{
    Connection, Fetched, Gamepad, GeoEvent, Listener, Message, MotionEvent, Net, Request, Settled, SharedStore,
    SocketEvent, Ticket,
};
use latch_value::Value;
use store::{PageStore, StoreHost};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    /// `PageHost` (host/index.ts).
    pub type PageHost;

    #[wasm_bindgen(method, getter)]
    fn input(this: &PageHost) -> InputHost;
    #[wasm_bindgen(method, getter)]
    fn store(this: &PageHost) -> StoreHost;
    #[wasm_bindgen(method, getter)]
    fn gfx(this: &PageHost) -> GfxHost;
    #[wasm_bindgen(method, getter, js_name = kindOf)]
    fn kind_of(this: &PageHost) -> js_sys::Function;
}

/// The page, held as the engine's [`Net`].
pub struct PageNet {
    input: InputHost,
    store: PageStore,
    gfx: PageGfx,
}

// `Net` is `Send` for hosts with threads. A page's wasm has one: this build is without shared
// memory, so a worker can't have this one's objects.
#[cfg(all(target_arch = "wasm32", not(target_feature = "atomics")))]
unsafe impl Send for PageNet {}
#[cfg(not(target_arch = "wasm32"))]
unsafe impl Send for PageNet {}

impl PageNet {
    pub fn new(host: &PageHost) -> PageNet {
        bridge::set_kinds(host.kind_of());
        PageNet { input: host.input(), store: PageStore::new(host.store()), gfx: PageGfx::new(host.gfx()) }
    }
}

/// An `ImageData` as a node holds one: its number is its handle's (`image-data#<n>`).
fn image_data(js: &JsValue) -> ImageData {
    let rgba = js_sys::Uint8ClampedArray::from(js::get(js, "data")).to_vec();
    let (width, height) = (js::num(js, "width") as u32, js::num(js, "height") as u32);
    ImageData { id: u64::from(bridge::number(js, "image-data")), width, height, rgba }
}

impl Net for PageNet {
    // Input.
    fn pointer(&mut self) -> PointerState {
        self.input.pointer(false)
    }
    fn page_pointer(&mut self) -> PointerState {
        self.input.pointer(true)
    }
    fn hold_page_pointer(&mut self, hold: bool) {
        self.input.hold_page_pointer(hold);
    }
    fn key_events(&mut self) -> Vec<KeyEvent> {
        self.input.key_events()
    }
    fn motion_events(&mut self) -> Vec<MotionEvent> {
        self.input.motion_events()
    }
    fn motion_permission(&mut self) -> String {
        self.input.motion_permission()
    }
    fn geo_watch(&mut self, precise: bool, maximum_age: f64, timeout: f64) -> Option<u32> {
        self.input.geo_watch(precise, maximum_age, timeout)
    }
    fn geo_clear(&mut self, watch: u32) {
        self.input.geo_clear(watch);
    }
    fn geo_events(&mut self, watch: u32) -> Vec<GeoEvent> {
        self.input.geo_events(watch)
    }
    fn gamepads(&mut self) -> Vec<Option<Gamepad>> {
        self.input.gamepads()
    }

    // Store.
    fn store_shared(&mut self) -> Option<&mut dyn SharedStore> {
        Some(&mut self.store)
    }

    // Graphics.
    fn gfx(&mut self) -> Option<&mut dyn Gfx> {
        Some(&mut self.gfx)
    }

    // Connections, fetches and sockets: no node of the browser's asks for one yet.
    fn connection(&mut self, _id: &str) -> Option<&mut dyn Connection> {
        None
    }
    fn listener_connection(&mut self, _listener: Listener) -> Option<&mut dyn Connection> {
        None
    }
    fn take(&mut self, _listener: Listener) -> Vec<Message> {
        Vec::new()
    }
    fn unlisten(&mut self, _listener: Listener) {}
    fn settled(&mut self, _ticket: Ticket) -> Option<Settled> {
        None
    }
    fn fetch(&mut self, _request: Request) -> Ticket {
        0
    }
    fn fetched(&mut self, _ticket: Ticket) -> Option<Fetched> {
        None
    }
    fn cancel(&mut self, _ticket: Ticket) {}
    fn answered(&mut self, _ticket: Ticket) -> Option<Result<Value, String>> {
        None
    }
    fn socket_open(&mut self, _url: &str, _protocol: Option<&str>) -> Ticket {
        0
    }
    fn socket_events(&mut self, _socket: Ticket) -> Vec<SocketEvent> {
        Vec::new()
    }
    fn socket_send(&mut self, _socket: Ticket, _bytes: &[u8]) {}
    fn socket_close(&mut self, _socket: Ticket) {}
}
