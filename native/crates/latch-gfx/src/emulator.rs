//! Emulator (`registry/emulation/emulator/node.ts`, `services/emulation/emulators.ts`): drives the
//! emulator the node's own surface runs ([`Net::emulator`]; the app's is its Vue component's
//! EmulatorJS loader). Start, Stop and Reset act on their rises; each player's pad is mapped to
//! the system's inputs (`services/emulation/coreMap.ts`) and only changes are injected; the game's
//! canvas is copied into a 2D canvas and uploaded (a new texture at each new size); its sound
//! becomes a Gain once.
//!
//! What a node keeps lives with its registration ([`Emulators`]), as the module's map does: Stop
//! tears the game down and frees the texture and sound but keeps what the triggers and pads last
//! were; deletion lets the surface go too.

use std::collections::HashMap;

use latch_core::canvas::{CanvasId, Op};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_round, js_trim, to_number};
use latch_value::{Map, Value, js_gt};

pub const NODES: &[Ported] = &[Ported::new::<EmulatorNode>("emulator").migrate(migrate)];

/// Version 2: EmulatorJS pinned to a release. A saved path on its CDN (the old default, `stable`,
/// `latest` or another release) becomes the pinned one (the control's default); a same-origin
/// path stays.
pub fn migrate(data: &Map, from: u32) -> Map {
    let Some(Value::Str(p)) = data.get("pathToData") else { return data.clone() };
    const CDN: &[u8] = b"https://cdn.emulatorjs.org/";
    let t = js_trim(p).as_bytes();
    if from >= 2 || t.len() < CDN.len() || !t[..CDN.len()].eq_ignore_ascii_case(CDN) {
        return data.clone();
    }
    let def = latch_defs::get("emulator").expect("emulator's definition");
    let pinned = def.control("pathToData").expect("emulator has pathToData").default.clone();
    let mut out = data.clone();
    out.insert("pathToData".into(), pinned);
    out
}

/// A fully deflected analog axis (`ANALOG_FULL`).
const ANALOG_FULL: f64 = 32767.0;
const UP: u32 = 4;
const DOWN: u32 = 5;
const LEFT: u32 = 6;
const RIGHT: u32 = 7;

#[derive(Clone, Copy, PartialEq)]
enum Left {
    Analog,
    Dpad,
}

#[derive(Clone, Copy, PartialEq)]
enum Right {
    Analog2,
    Cbtns,
    None,
}

/// `EmuCoreSpec`, what the executor reads of one.
struct Spec {
    key: &'static str,
    label: &'static str,
    max_players: u32,
    left: Left,
    right: Right,
    touch_index: &'static [(&'static str, u32)],
    pad_alias: &'static [(&'static str, &'static str)],
}

/// A table of pairs, written `key: value` as the TypeScript's are.
macro_rules! table {
    ($($k:literal: $v:expr),*) => { &[$(($k, $v)),*] };
}

/// `EMU_CORES` (the d-pad entries spelled out: `...DIRS`, `...PAD_DIRS`).
const CORES: &[Spec] = &[
    Spec {
        key: "nes",
        label: "NES",
        max_players: 2,
        left: Left::Dpad,
        right: Right::None,
        touch_index: table!("b": 0, "a": 8, "select": 2, "start": 3, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "a", "b": "b", "select": "select", "start": "start", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "snes",
        label: "SNES",
        max_players: 2,
        left: Left::Dpad,
        right: Right::None,
        touch_index: table!("b": 0, "y": 1, "select": 2, "start": 3, "a": 8, "x": 9, "l": 10, "r": 11, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "a", "b": "b", "x": "x", "y": "y", "l": "l", "r": "r", "select": "select", "start": "start", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "n64",
        label: "N64",
        max_players: 4,
        left: Left::Analog,
        right: Right::Cbtns,
        touch_index: table!("a": 0, "b": 1, "start": 3, "l": 10, "r": 11, "z": 12, "cRight": 20, "cLeft": 21, "cDown": 22, "cUp": 23, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "a", "b": "b", "l": "l", "r": "r", "l2": "z", "start": "start", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "gb",
        label: "Game Boy",
        max_players: 1,
        left: Left::Dpad,
        right: Right::None,
        touch_index: table!("b": 0, "a": 8, "select": 2, "start": 3, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "a", "b": "b", "select": "select", "start": "start", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "gbc",
        label: "Game Boy Color",
        max_players: 1,
        left: Left::Dpad,
        right: Right::None,
        touch_index: table!("b": 0, "a": 8, "select": 2, "start": 3, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "a", "b": "b", "select": "select", "start": "start", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "gba",
        label: "GBA",
        max_players: 1,
        left: Left::Dpad,
        right: Right::None,
        touch_index: table!("b": 0, "a": 8, "select": 2, "start": 3, "l": 10, "r": 11, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "a", "b": "b", "l": "l", "r": "r", "select": "select", "start": "start", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "genesis",
        label: "Genesis",
        max_players: 2,
        left: Left::Dpad,
        right: Right::None,
        touch_index: table!("b": 0, "a": 1, "select": 2, "start": 3, "c": 8, "y": 9, "x": 10, "z": 11, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "a", "b": "b", "x": "x", "y": "y", "l": "z", "r": "c", "select": "select", "start": "start", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "sms",
        label: "Master System",
        max_players: 2,
        left: Left::Dpad,
        right: Right::None,
        touch_index: table!("b1": 0, "b2": 8, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "b1", "b": "b2", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "psx",
        label: "PlayStation",
        max_players: 2,
        left: Left::Analog,
        right: Right::Analog2,
        touch_index: table!("cross": 0, "square": 1, "select": 2, "start": 3, "circle": 8, "triangle": 9, "l": 10, "r": 11, "l2": 12, "r2": 13, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "cross", "b": "circle", "x": "square", "y": "triangle", "l": "l", "r": "r", "l2": "l2", "r2": "r2", "select": "select", "start": "start", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "pce",
        label: "PC Engine",
        max_players: 2,
        left: Left::Dpad,
        right: Right::None,
        touch_index: table!("two": 0, "one": 8, "select": 2, "start": 3, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "one", "b": "two", "select": "select", "start": "start", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
    Spec {
        key: "atari2600",
        label: "Atari 2600",
        max_players: 2,
        left: Left::Dpad,
        right: Right::None,
        touch_index: table!("fire": 0, "select": 2, "reset": 3, "up": UP, "down": DOWN, "left": LEFT, "right": RIGHT),
        pad_alias: table!("a": "fire", "select": "select", "start": "reset", "up": "up", "down": "down", "left": "left", "right": "right"),
    },
];

/// `coreSpec(key)`: NES for a key it doesn't know.
fn core_spec(key: &str) -> &'static Spec {
    CORES.iter().find(|s| s.key == key).unwrap_or(&CORES[0])
}

fn lookup<T: Copy>(table: &[(&str, T)], key: &str) -> Option<T> {
    table.iter().find(|(k, _)| *k == key).map(|(_, v)| *v)
}

/// The digital buttons in order, each with its Standard-Gamepad id (`STD_FROM_LOGICAL`).
const DIGITAL: [(&str, &str); 14] = [
    ("a", "a"),
    ("b", "b"),
    ("x", "x"),
    ("y", "y"),
    ("l1", "l"),
    ("r1", "r"),
    ("l2", "l2"),
    ("r2", "r2"),
    ("select", "select"),
    ("start", "start"),
    ("up", "up"),
    ("down", "down"),
    ("left", "left"),
    ("right", "right"),
];

/// `simValueFor(index, pressed)`: full scale on an analog axis's index, else 1.
fn sim_value(index: u32, pressed: bool) -> f64 {
    match (pressed, (16..=23).contains(&index)) {
        (false, _) => 0.0,
        (true, true) => ANALOG_FULL,
        (true, false) => 1.0,
    }
}

/// A property read as JavaScript makes it: `undefined` off anything but an object, a throw off
/// `null` or `undefined`.
fn prop(v: &Value, key: &str) -> Result<Value, NodeError> {
    match v {
        Value::Undefined | Value::Null => {
            let what = if matches!(v, Value::Null) { "null" } else { "undefined" };
            Err(NodeError::new(format!("Cannot read properties of {what} (reading '{key}')")))
        }
        Value::Object(o) => Ok(o.get(key).cloned().unwrap_or(Value::Undefined)),
        _ => Ok(Value::Undefined),
    }
}

/// `x ?? 0`.
fn or_zero(v: Value) -> Value {
    if v.is_nullish() { Value::Num(0.0) } else { v }
}

/// What a pad maps to, in the order the map was filled (the order inputs are injected in).
#[derive(Default, Clone)]
struct Inputs(Vec<(u32, f64)>);

impl Inputs {
    fn get(&self, idx: u32) -> Option<f64> {
        self.0.iter().find(|(i, _)| *i == idx).map(|(_, v)| *v)
    }

    /// `setMax`: the larger of what's there (0 if nothing) and `val`.
    fn set_max(&mut self, idx: u32, val: f64) {
        match self.0.iter_mut().find(|(i, _)| *i == idx) {
            Some((_, v)) => *v = js_max(*v, val),
            None => self.0.push((idx, js_max(0.0, val))),
        }
    }
}

/// `analogToEmu(x, y, base)`: right, left, down, up from `base`, signed full-scale magnitudes.
fn analog(out: &mut Inputs, x: f64, y: f64, base: u32) {
    let m = ANALOG_FULL;
    out.set_max(base, if x > 0.0 { js_round(m * x) } else { 0.0 });
    out.set_max(base + 1, if x < 0.0 { js_round(-m * x) } else { 0.0 });
    out.set_max(base + 2, if y < 0.0 { js_round(-m * y) } else { 0.0 });
    out.set_max(base + 3, if y > 0.0 { js_round(m * y) } else { 0.0 });
}

/// `axisToDirections(x, y)`: up, down, left, right past half way.
fn directions(x: f64, y: f64) -> [bool; 4] {
    [y > 0.5, y < -0.5, x < -0.5, x > 0.5]
}

/// `controllerStateToEmuInputs(spec, state)`.
fn pad_inputs(spec: &Spec, state: &Value) -> Result<Inputs, NodeError> {
    let mut out = Inputs::default();
    let buttons = prop(state, "buttons")?;
    for (logical, pos) in DIGITAL {
        let Some(idx) = lookup(spec.pad_alias, pos).and_then(|touch| lookup(spec.touch_index, touch)) else {
            continue;
        };
        let pressed = js_gt(&or_zero(prop(&buttons, logical)?), &Value::Num(0.5));
        out.set_max(idx, sim_value(idx, pressed));
    }
    let axes = prop(state, "axes")?;
    let lx = to_number(&or_zero(prop(&axes, "lx")?));
    let ly_up = -to_number(&or_zero(prop(&axes, "ly")?));
    if spec.left == Left::Analog {
        analog(&mut out, lx, ly_up, 16);
    } else {
        for (on, idx) in directions(lx, ly_up).into_iter().zip([UP, DOWN, LEFT, RIGHT]) {
            if on {
                out.set_max(idx, 1.0);
            }
        }
    }
    let rx = to_number(&or_zero(prop(&axes, "rx")?));
    let ry_up = -to_number(&or_zero(prop(&axes, "ry")?));
    match spec.right {
        Right::Analog2 => analog(&mut out, rx, ry_up, 20),
        Right::Cbtns => {
            let cbtns = ["cUp", "cDown", "cLeft", "cRight"];
            for (on, name) in directions(rx, ry_up).into_iter().zip(cbtns) {
                if on && let Some(idx) = lookup(spec.touch_index, name) {
                    out.set_max(idx, sim_value(idx, true));
                }
            }
        }
        Right::None => {}
    }
    Ok(out)
}

/// `EmulatorEntry`: what the executor keeps for a registered node.
#[derive(Default)]
struct Entry {
    prev_inputs: HashMap<u32, Inputs>,
    /// Start, Stop and Reset as last seen (`prevTrigger`).
    prev: [bool; 3],
    /// The texture and the size it was made at (`texW` × `texH`).
    texture: Option<(Value, f64, f64)>,
    /// The 2D canvas the game's frame is copied into, and its size as set.
    capture: Option<(CanvasId, f64, f64)>,
    /// `audioSource` and `audioGain`.
    audio: Option<(String, String)>,
}

impl Entry {
    /// The game torn down, as the app does it (and with `remove` its surface gone); then the
    /// node's own: the texture freed, the sound let go of.
    fn cleanup(&mut self, net: &mut dyn Net, node: &str, remove: bool) {
        net.emulator_teardown(node, remove);
        self.texture = None;
        if let (Some((c, _, _)), Some(g)) = (self.capture.take(), net.gfx()) {
            g.canvas_free(c);
        }
        if let Some((source, gain)) = self.audio.take() {
            net.audio_dispose(&gain);
            net.audio_disconnect(&source, None);
        }
    }
}

/// The registered nodes' entries (`emulators`).
#[derive(Default)]
pub struct Emulators {
    by_node: HashMap<String, Entry>,
}

impl Shared for Emulators {
    /// `disposeAllEmulationNodes`: every game torn down, the registrations kept.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        let mut ids: Vec<&String> = self.by_node.keys().collect();
        ids.sort();
        let ids: Vec<String> = ids.into_iter().cloned().collect();
        for id in ids {
            if let Some(e) = self.by_node.get_mut(&id) {
                e.cleanup(net, &id, false);
            }
        }
    }

    /// `gcEmulationState`: a deleted node's game torn down and its surface let go of.
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, net: &mut dyn Net) {
        let mut gone: Vec<String> = self.by_node.keys().filter(|id| !valid(id)).cloned().collect();
        gone.sort();
        for id in gone {
            if let Some(mut e) = self.by_node.remove(&id) {
                e.cleanup(net, &id, true);
            }
        }
    }
}

/// `isTrigger(v)`.
fn is_trigger(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Num(n) => *n > 0.0,
        _ => false,
    }
}

#[derive(Default)]
pub struct EmulatorNode;

impl Node for EmulatorNode {
    fn run(&mut self, ctx: &mut Ctx) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let triggers = [is_trigger(ctx.input("start")), is_trigger(ctx.input("stop")), is_trigger(ctx.input("reset"))];
        let pads: Vec<Value> = (0..4).map(|s| ctx.input(&format!("controller{s}")).clone()).collect();
        let (emulators, net, _) = ctx.shared_net::<Emulators>();
        let Some(net) = net else { return Ok(Outputs::new()) };
        let Some(emulator) = net.emulator(&id) else {
            let mut out = Outputs::new();
            out.insert("running".into(), Value::Bool(false));
            out.insert("texture".into(), Value::Null);
            out.insert("audio".into(), Value::Null);
            out.insert("system".into(), Value::Str(String::new()));
            return Ok(out);
        };
        let entry = emulators.by_node.entry(id.clone()).or_default();
        let spec = core_spec(&emulator.core);

        for (i, what) in ["start", "stop", "reset"].into_iter().enumerate() {
            if triggers[i] && !entry.prev[i] {
                net.emulator_call(&id, what);
            }
        }
        entry.prev = triggers;
        // `loader.isReady()`, after the calls (a Stop may have ended the game).
        let ready = net.emulator(&id).is_some_and(|e| e.ready);

        if ready {
            for seat in 0..spec.max_players {
                let cs = &pads[seat as usize];
                if !cs.truthy() || !prop(cs, "buttons")?.truthy() {
                    continue;
                }
                let next = pad_inputs(spec, cs)?;
                let prev = entry.prev_inputs.get(&seat).cloned().unwrap_or_default();
                let mut indices: Vec<u32> = next.0.iter().map(|(i, _)| *i).collect();
                for (i, _) in &prev.0 {
                    if !indices.contains(i) {
                        indices.push(*i);
                    }
                }
                for idx in indices {
                    let nv = next.get(idx).unwrap_or(0.0);
                    if nv != prev.get(idx).unwrap_or(0.0) {
                        net.emulator_input(&id, seat, idx, nv);
                    }
                }
                entry.prev_inputs.insert(seat, next);
            }
        }

        let canvas = if ready { net.emulator_canvas(&id) } else { None };
        if let Some((source, w, h)) = canvas.filter(|(_, w, h)| *w > 0.0 && *h > 0.0)
            && let Some(g) = net.gfx()
        {
            // `blitToCaptureCanvas`: the game's WebGL canvas copied into a 2D one (a WebGL canvas
            // isn't a dependable texture source across contexts).
            if entry.capture.is_none() {
                entry.capture = g.canvas_new("").map(|c| (c, 300.0, 150.0));
            }
            if let Some((c, cw, ch)) = entry.capture.as_mut() {
                let mut ops = Vec::new();
                if *cw != w {
                    ops.push(Op::Width(w));
                    *cw = w;
                }
                if *ch != h {
                    ops.push(Op::Height(h));
                    *ch = h;
                }
                ops.push(Op::DrawImageAt(source, 0.0, 0.0));
                g.canvas_draw(*c, &ops);
                let (wu, hu) = (w as u32, h as u32);
                let texture = match &entry.texture {
                    None => g.canvas_publish(*c, wu, hu),
                    Some((_, tw, th)) if *tw != w || *th != h => g.canvas_republish(*c, wu, hu),
                    Some(_) => g.canvas_publish(*c, wu, hu),
                };
                if let Some(t) = texture {
                    entry.texture = Some((t, w, h));
                }
            }
        }
        let texture = entry.texture.as_ref().map_or(Value::Null, |(t, _, _)| t.clone());

        if ready
            && entry.audio.is_none()
            && let Some(stream) = net.emulator_audio(&id)
        {
            let source = net.audio_new("MediaStreamSource", &Value::Str(stream));
            if !source.is_empty() {
                let gain = net.audio_new("Gain", &Value::Num(1.0));
                net.audio_connect(&source, &gain, 0, 0);
                entry.audio = Some((source, gain));
            }
        }
        let audio = entry.audio.as_ref().map_or(Value::Null, |(_, g)| Value::Opaque(format!("handle:audio#{g}")));

        let mut out = Outputs::new();
        out.insert("texture".into(), texture);
        out.insert("audio".into(), audio);
        out.insert("running".into(), Value::Bool(ready));
        out.insert("system".into(), Value::Str(spec.label.into()));
        Ok(out)
    }
}
