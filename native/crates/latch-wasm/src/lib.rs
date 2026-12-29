//! LATCH's engine in the browser app (docs/agents/plans/BROWSER_CORE_2026-12-24.md).
//!
//! `latch-core`'s engine on WebAssembly with the nodes that need no host ([`nodes`]); every other
//! node type is the page's own (its TypeScript executor), handed out to it as a [`Call`] and its
//! outputs taken back. The page (`src/renderer/engine/hybrid/`) drives each frame:
//!
//! ```text
//! core.begin(now)
//! while ((call = core.resume())) core.give(await run(call), error)
//! core.end()
//! ```

pub mod bridge;
pub mod nodes;
pub mod page_net;
pub mod runner;

use bridge::{map_from_js, map_to_js, to_js, to_value};
use js_sys::{Array, Object, Reflect};
use latch_core::engine::{Call, Engine, OverrideChange, Turn};
use latch_core::flow::Flow;
use latch_core::host::SceneHost;
use latch_core::registry::{Executors, Migrate, Registry};
use latch_core::three::Three;
use latch_core::{Clock, Foreign, Node, NodeError, Outputs, RandomSource, TimeZone};
use page_net::{PageHost, PageNet};
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = performance, js_name = now)]
    fn performance_now() -> f64;
    #[wasm_bindgen(js_namespace = console, js_name = error)]
    fn console_error(message: &str);
}

/// A panic's message in the console: the trap that follows says only "unreachable".
fn log_panics() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        std::panic::set_hook(Box::new(|info| console_error(&format!("[LATCH] The Rust core panicked: {info}"))))
    });
}

/// The page's clock: `Date.now()`, `new Date()` and `performance.now()` read when a node reads
/// them (a test's mocks included), in the page's time zone and locale.
struct PageClock {
    zone: TimeZone,
    locale: String,
}

impl Clock for PageClock {
    fn date_now(&mut self) -> f64 {
        js_sys::Date::now()
    }
    fn new_date(&mut self) -> f64 {
        js_sys::Date::new_0().get_time()
    }
    fn performance_now(&mut self) -> f64 {
        performance_now()
    }
    fn time_zone(&self) -> &TimeZone {
        &self.zone
    }
    fn locale(&self) -> &str {
        &self.locale
    }
}

/// The page's clock in its own time zone and locale, as `Intl` names them (UTC and `en-US` for none).
fn page_clock(zone: Option<&str>, locale: Option<String>) -> PageClock {
    PageClock {
        zone: zone.and_then(TimeZone::named).unwrap_or_else(TimeZone::utc),
        locale: locale.unwrap_or_else(|| "en-US".into()),
    }
}

/// `Math.random()`, drawn in run order with the page's own nodes.
struct PageRandom;

impl RandomSource for PageRandom {
    fn next_f64(&mut self) -> f64 {
        js_sys::Math::random()
    }
}

/// The browser's nodes, and a foreign one for each type the page runs (a set it adds to as custom
/// nodes load).
struct Make {
    native: Registry,
    foreign: Arc<Mutex<HashSet<String>>>,
}

impl Executors for Make {
    fn create(&self, ty: &str) -> Option<Box<dyn Node>> {
        if self.foreign.lock().is_ok_and(|f| f.contains(ty)) {
            return Some(Box::new(Foreign));
        }
        self.native.create(ty)
    }
    fn migrate(&self, ty: &str) -> Option<Migrate> {
        self.native.migrate(ty)
    }
}

fn error(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

fn set(o: &Object, k: &str, v: &JsValue) {
    let _ = Reflect::set(o, &JsValue::from_str(k), v);
}

fn call_to_js(c: &Call) -> JsValue {
    let o = Object::new();
    set(&o, "node", &JsValue::from_str(&c.node));
    set(&o, "type", &JsValue::from_str(&c.ty));
    set(&o, "inputs", &map_to_js(&c.inputs));
    set(&o, "controls", &map_to_js(&c.controls));
    set(&o, "overrides", &c.overrides.as_ref().map_or(JsValue::UNDEFINED, |m| map_to_js(m).into()));
    set(&o, "deltaTime", &c.delta_time.into());
    set(&o, "totalTime", &c.total_time.into());
    set(&o, "frameCount", &c.frame_count.into());
    set(&o, "wired", &c.wired.iter().map(|w| JsValue::from_str(w)).collect::<Array>());
    o.into()
}

fn result(outputs: &JsValue, error: Option<String>) -> Result<Outputs, NodeError> {
    match error {
        Some(e) => Err(NodeError(e)),
        None => Ok(map_from_js(outputs)),
    }
}

/// The engine, as the page holds it.
#[wasm_bindgen]
pub struct Core {
    engine: Option<Engine>,
    foreign: Arc<Mutex<HashSet<String>>>,
    zone: Option<String>,
    locale: Option<String>,
    /// The page's services, until the first load hands them to the engine.
    host: Option<PageNet>,
    /// See [`Core::wait_for_answers`].
    patient: bool,
    frames: u64,
}

#[wasm_bindgen]
impl Core {
    /// `zone` and `locale`: the page's (`Intl.DateTimeFormat().resolvedOptions()`), for `Date`'s
    /// local time and `Intl`'s default. `host`: the page's services for the nodes ([`page_net`]).
    #[wasm_bindgen(constructor)]
    pub fn new(zone: Option<String>, locale: Option<String>, host: PageHost) -> Core {
        log_panics();
        Core {
            engine: None,
            foreign: Arc::default(),
            zone,
            locale,
            host: Some(PageNet::new(&host)),
            patient: false,
            frames: 0,
        }
    }

    /// The node types the engine runs itself here.
    pub fn types() -> Vec<String> {
        nodes::native().map(|p| p.id.to_owned()).collect()
    }

    /// The page runs these types (its executors): each a foreign node from the next edit on.
    #[wasm_bindgen(js_name = addForeign)]
    pub fn add_foreign(&mut self, types: Vec<String>) {
        if let Ok(mut f) = self.foreign.lock() {
            f.extend(types);
        }
    }

    /// The page no longer runs this type.
    #[wasm_bindgen(js_name = removeForeign)]
    pub fn remove_foreign(&mut self, ty: &str) {
        if let Ok(mut f) = self.foreign.lock() {
            f.remove(ty);
        }
    }

    /// A custom node's definition, as the app has it: its controls' defaults and its ports' types,
    /// for assembling its controls and coercing its inputs. An edited one takes the earlier one's
    /// place from the next load; a built-in type keeps its own.
    pub fn define(&mut self, definition: &str) -> Result<(), JsError> {
        let j: serde_json::Value = serde_json::from_str(definition).map_err(error)?;
        let def = latch_defs::from_app(&j).map_err(error)?;
        if latch_defs::all().iter().any(|d| d.id == def.id) {
            return Ok(());
        }
        latch_defs::replace(def).map_err(error)
    }

    /// A flow file (`latch-flow` v2, as the app saves it): its active flow runs, its subflows in
    /// its Subflow and Replicator nodes, all as the page's store holds them. The first load makes
    /// the engine; later ones are edits (`updateGraph`), each node's state kept by id.
    pub fn load(&mut self, file: &str) -> Result<(), JsError> {
        let doc = Flow::parse_text(file).map_err(error)?;
        let (flow, subflows) = Flow::from_file(&doc).map_err(error)?;
        // The page's store is the editor's: its flows are in step already (`replace_graph`).
        match self.engine.as_mut() {
            Some(e) => e.replace_graph(&flow, &subflows).map_err(error),
            None => {
                let make = Make { native: nodes::registry(), foreign: self.foreign.clone() };
                let mut e = Engine::with_subflows(&flow, &subflows, make).map_err(error)?;
                e.set_clock(Box::new(page_clock(self.zone.as_deref(), self.locale.clone())));
                e.set_random(Box::new(PageRandom));
                if let Some(host) = self.host.take() {
                    e.set_net(Box::new(host));
                }
                e.keep_journal();
                e.wait_for_answers(self.patient);
                e.replace_graph(&flow, &subflows).map_err(error)?;
                self.engine = Some(e);
                Ok(())
            }
        }
    }

    /// The page's three.js objects with the flow's 3D ones.
    fn scene(&mut self, f: impl FnOnce(&mut dyn SceneHost, &mut Three)) {
        if let Some(e) = self.engine.as_mut() {
            e.scene(f);
        }
    }

    /// The 3D objects among `node`'s outputs as they are now, for the page to read.
    fn show(&mut self, node: &str) {
        let mut ids = Vec::new();
        if let Some(o) = self.engine.as_ref().and_then(|e| e.outputs(node)) {
            o.values().for_each(|v| bridge::three_in(v, &mut ids));
        }
        if !ids.is_empty() {
            self.scene(|page, three| page.show(three));
        }
    }

    /// The page's 3D objects that nothing of the engine's has any more are let go of.
    fn sweep_scene(&mut self) {
        let mut held = Vec::new();
        self.engine.iter().flat_map(Engine::held_values).for_each(|v| bridge::three_in(v, &mut held));
        self.scene(|page, three| page.sweep(three, held));
    }

    fn engine(&mut self) -> Result<&mut Engine, JsError> {
        self.engine.as_mut().ok_or_else(|| JsError::new("no flow loaded"))
    }

    pub fn start(&mut self, now: f64) -> Result<(), JsError> {
        self.engine()?.start(now);
        Ok(())
    }

    pub fn stop(&mut self) {
        if let Some(e) = self.engine.as_mut() {
            e.stop();
        }
        self.scene(|page, three| page.stop(three));
        bridge::reset();
    }

    /// Something came for the nodes between frames (a board's reply), or [`Core::busy`] work goes
    /// on after Stop: it is handled now, at `now`, not a frame later.
    #[wasm_bindgen(js_name = betweenFrames)]
    pub fn between_frames(&mut self, now: f64) {
        if let Some(e) = self.engine.as_mut().filter(|e| !e.in_frame()) {
            e.between_frames(now);
        }
    }

    /// Whether work Stop set going still runs ([`Engine::busy`]): a board's cleanup, before its
    /// port closes.
    pub fn busy(&self) -> bool {
        self.engine.as_ref().is_some_and(Engine::busy)
    }

    /// A frame begins; what the page answered since the last one lands first.
    pub fn begin(&mut self, now: f64) -> Result<(), JsError> {
        self.settle();
        self.engine()?.begin_frame(now);
        Ok(())
    }

    /// What the page answered since the last frame lands now ([`Engine::after_frame`]).
    pub fn settle(&mut self) {
        if let Some(e) = self.engine.as_mut() {
            e.after_frame();
        }
    }

    /// Stop the frame at a node of the core's that is waiting on the page, to run it again
    /// ([`Engine::wait_for_answers`]).
    #[wasm_bindgen(js_name = waitForAnswers)]
    pub fn wait_for_answers(&mut self, on: bool) {
        self.patient = on;
        if let Some(e) = self.engine.as_mut() {
            e.wait_for_answers(on);
        }
    }

    /// The next foreign node's call (`{ node, type, inputs, controls, overrides, deltaTime,
    /// totalTime, frameCount, wired }`), `"waiting"` at a node of the core's to run again (see
    /// [`Core::wait_for_answers`]), or null at the frame's end.
    pub fn resume(&mut self) -> JsValue {
        match self.engine.as_mut().and_then(Engine::resume) {
            Some(Turn::Foreign(c)) => {
                self.scene(|page, three| page.lend(three, &c.inputs));
                call_to_js(&c)
            }
            Some(Turn::Waiting) => JsValue::from_str("waiting"),
            None => JsValue::NULL,
        }
    }

    /// What the call [`Core::resume`] gave returned (a `Map` of outputs), or the message it threw.
    pub fn give(&mut self, outputs: JsValue, error: Option<String>) {
        let given = result(&outputs, error);
        self.scene(|page, three| page.back(three));
        if let Some(e) = self.engine.as_mut() {
            e.give(given);
        }
    }

    /// The call [`Core::resume`] gave isn't run (no executor, or a deferred one in flight): its
    /// outputs and badge stay as they were.
    pub fn skip(&mut self) {
        self.scene(|page, three| page.back(three));
        if let Some(e) = self.engine.as_mut() {
            e.skip();
        }
    }

    /// A deferred node's result, landing between frames.
    pub fn late(&mut self, node: &str, outputs: JsValue, error: Option<String>) -> bool {
        let given = result(&outputs, error);
        self.scene(|page, three| page.back(three));
        self.engine.as_mut().is_some_and(|e| e.late(node, given))
    }

    pub fn end(&mut self) {
        if let Some(e) = self.engine.as_mut() {
            e.end_frame();
        }
        self.scene(|page, three| page.settle(three));
        bridge::end_frame(self.engine.iter().flat_map(Engine::held_values));
        self.frames += 1;
        if self.frames.is_multiple_of(bridge::SWEEP) {
            self.sweep_scene();
        }
    }

    #[wasm_bindgen(js_name = inFrame)]
    pub fn in_frame(&self) -> bool {
        self.engine.as_ref().is_some_and(Engine::in_frame)
    }

    /// A node's outputs (`getNodeOutputs`), a `Map`; undefined for none.
    pub fn outputs(&mut self, node: &str) -> JsValue {
        self.show(node);
        self.engine.as_ref().and_then(|e| e.outputs(node)).map_or(JsValue::UNDEFINED, |o| map_to_js(o).into())
    }

    /// One of a node's outputs (`getOutputValue`); undefined for none.
    pub fn output(&mut self, node: &str, port: &str) -> JsValue {
        self.show(node);
        self.engine.as_ref().and_then(|e| e.outputs(node)).and_then(|o| o.get(port)).map_or(JsValue::UNDEFINED, to_js)
    }

    /// Every badge there is (`lastError`), `[[node, message]]` in [`Core::visible`]'s order: a
    /// frame's few errors in one crossing, not one for each node.
    pub fn errors(&self) -> Array {
        let Some(e) = self.engine.as_ref() else { return Array::new() };
        e.visible()
            .filter_map(|id| {
                e.last_error(id).map(|m| JsValue::from(Array::of2(&JsValue::from_str(id), &JsValue::from_str(m))))
            })
            .collect()
    }

    /// Every node that runs, then each visible subflow instance.
    pub fn visible(&self) -> Vec<String> {
        self.engine.as_ref().map(|e| e.visible().map(str::to_owned).collect()).unwrap_or_default()
    }

    /// Nodes on a wiring loop.
    #[wasm_bindgen(js_name = onALoop)]
    pub fn on_a_loop(&self) -> Vec<String> {
        self.engine.as_ref().map(|e| e.on_a_loop().into_iter().map(str::to_owned).collect()).unwrap_or_default()
    }

    /// The writes to node data since last asked (`[{ flow, node, data }]`, `flow` null for the
    /// running flow's own nodes), for the flows store.
    #[wasm_bindgen(js_name = takeUpdates)]
    pub fn take_updates(&mut self) -> Array {
        let Some(e) = self.engine.as_mut() else { return Array::new() };
        e.take_data_updates()
            .into_iter()
            .map(|u| {
                let o = Object::new();
                set(&o, "flow", &u.flow.map_or(JsValue::NULL, |f| JsValue::from_str(&f)));
                set(&o, "node", &JsValue::from_str(&u.node));
                set(&o, "data", &bridge::map_to_object(&u.data));
                JsValue::from(o)
            })
            .collect()
    }

    /// What the engine's nodes did since last asked that the page mirrors: `{ overrides: [{ node,
    /// control, value? , clear }], thrown: [[node, message]] }`.
    #[wasm_bindgen(js_name = takeJournal)]
    pub fn take_journal(&mut self) -> JsValue {
        let Some(e) = self.engine.as_mut() else { return JsValue::NULL };
        let j = e.take_journal();
        let o = Object::new();
        let overrides: Array = j
            .overrides
            .iter()
            .map(|c| {
                let x = Object::new();
                match c {
                    OverrideChange::Set { node, control, value } => {
                        set(&x, "node", &JsValue::from_str(node));
                        set(&x, "control", &JsValue::from_str(control));
                        set(&x, "value", &to_js(value));
                        set(&x, "clear", &false.into());
                    }
                    OverrideChange::Clear { node, control } => {
                        set(&x, "node", &JsValue::from_str(node));
                        set(&x, "control", &JsValue::from_str(control));
                        set(&x, "clear", &true.into());
                    }
                }
                JsValue::from(x)
            })
            .collect();
        let thrown: Array = j
            .thrown
            .iter()
            .map(|(n, m)| JsValue::from(Array::of2(&JsValue::from_str(n), &JsValue::from_str(m))))
            .collect();
        set(&o, "overrides", &overrides);
        set(&o, "thrown", &thrown);
        o.into()
    }

    #[wasm_bindgen(js_name = setOverride)]
    pub fn set_override(&mut self, node: &str, control: &str, value: JsValue) {
        if let Some(e) = self.engine.as_mut() {
            e.set_override(node, control, to_value(&value));
        }
    }

    #[wasm_bindgen(js_name = clearOverrides)]
    pub fn clear_overrides(&mut self) {
        if let Some(e) = self.engine.as_mut() {
            e.clear_all_overrides();
        }
    }

    /// A node's button pressed (`takePress`).
    pub fn press(&mut self, node: &str, button: &str) -> bool {
        self.engine.as_mut().is_some_and(|e| e.press(node, button))
    }

    /// How many values and handles the bridge keeps (tests).
    pub fn kept() -> Vec<u32> {
        let (v, h) = bridge::kept();
        vec![v as u32, h as u32]
    }
}
