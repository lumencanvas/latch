//! Gamepad and Visual Gamepad (`packages/engine-ts/src/executors/gamepad.ts`), on the unified
//! ControllerState (`src/renderer/services/input/controllerState.ts`): named buttons 0..1, sticks
//! -1..1.
//!
//! The Gamepad node polls [`Net::gamepads`] each frame, as the executor polls
//! `navigator.getGamepads()`. The Visual Gamepad only merges what comes in on its wire with its
//! own touches (`node.data.interactive`, which its component writes), so it needs no device.

use latch_core::net::{Gamepad, Net};
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_max, js_min, to_number};
use latch_value::object::get;
use latch_value::{Map, Value};

/// The logical buttons, in Standard Gamepad order: a button's index is its standard one.
const BUTTONS: [&str; 17] =
    ["a", "b", "x", "y", "l1", "r1", "l2", "r2", "select", "start", "l3", "r3", "up", "down", "left", "right", "home"];
const AXES: [&str; 4] = ["lx", "ly", "rx", "ry"];

fn zeros(names: &[&str]) -> Value {
    Value::object(names.iter().map(|n| ((*n).to_owned(), Value::Num(0.0))).collect())
}

/// `emptyControllerState()`.
fn empty_state() -> Map {
    let mut m = Map::new();
    m.insert("connected".into(), Value::Bool(false));
    m.insert("buttons".into(), zeros(&BUTTONS));
    m.insert("axes".into(), zeros(&AXES));
    m
}

/// `Math.sign`.
fn sign(x: f64) -> f64 {
    if x.is_nan() || x == 0.0 { x } else { x.signum() }
}

/// `applyDeadzone(value, deadzone)`: inside it 0, the rest rescaled to still reach ±1.
fn apply_deadzone(value: f64, deadzone: &Value) -> f64 {
    let dz = js_max(0.0, js_min(0.99, to_number(deadzone)));
    let mag = value.abs();
    if mag <= dz {
        return 0.0;
    }
    let scaled = (mag - dz) / (1.0 - dz);
    sign(value) * js_min(1.0, scaled)
}

/// `fromWebGamepad(gp, deadzone)`.
fn from_web_gamepad(gp: Option<&Gamepad>, deadzone: &Value) -> Map {
    let mut state = empty_state();
    let Some(gp) = gp else { return state };
    state.insert("connected".into(), Value::Bool(gp.connected));
    state.insert("id".into(), Value::Str(gp.id.clone()));
    let mut buttons = Map::new();
    for (i, b) in BUTTONS.iter().enumerate() {
        buttons.insert((*b).to_owned(), Value::Num(gp.buttons.get(i).copied().unwrap_or(0.0)));
    }
    state.insert("buttons".into(), Value::object(buttons));
    let axis = |i: usize| Value::Num(apply_deadzone(gp.axes.get(i).copied().unwrap_or(0.0), deadzone));
    state.insert(
        "axes".into(),
        Value::object(AXES.iter().enumerate().map(|(i, a)| ((*a).to_owned(), axis(i))).collect()),
    );
    state
}

/// `pads[Number(sel)] ?? null`: an array index is a whole number in range (-0 included).
fn slot(pads: &[Option<Gamepad>], sel: &Value) -> Option<Gamepad> {
    let n = to_number(sel);
    if n.fract() != 0.0 || n < 0.0 || n >= pads.len() as f64 {
        return None;
    }
    pads[n as usize].clone()
}

/// `gamepad`
#[derive(Default)]
pub struct GamepadNode {
    prev_any_button: bool,
}

impl Node for GamepadNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let pad = ctx.control_or("pad", Value::from("auto"));
        let deadzone = ctx.control_or("deadzone", Value::Num(0.08));
        let pads = ctx.net().map(|n: &mut dyn Net| n.gamepads()).unwrap_or_default();
        let gp =
            if pad.is_str("auto") { pads.iter().flatten().find(|p| p.connected).cloned() } else { slot(&pads, &pad) };
        let state = from_web_gamepad(gp.as_ref(), &deadzone);
        // Any button at half or more, on its rising edge.
        let pressed = BUTTONS.iter().any(|b| to_number(&get(&state["buttons"], b)) >= 0.5);
        let trigger = pressed && !self.prev_any_button;
        self.prev_any_button = pressed;
        let connected = state["connected"].clone();
        let mut out = Outputs::new();
        out.insert("state".into(), Value::object(state));
        out.insert("connected".into(), connected);
        if trigger {
            out.insert("anyButton".into(), Value::Num(1.0));
        }
        Ok(out)
    }
}

/// `asControllerState(v)`: an object with object `buttons` and `axes`, or none.
fn as_controller_state(v: &Value) -> Option<&Map> {
    let Value::Object(m) = v else { return None };
    let shaped = |k: &str| m.get(k).is_some_and(|x| x.truthy() && x.type_of() == "object");
    (shaped("buttons") && shaped("axes")).then_some(m)
}

/// `x ?? 0`.
fn or_zero(x: Value) -> Value {
    if x.is_nullish() { Value::Num(0.0) } else { x }
}

/// `mergeStates(base, overlay)`: buttons the larger, each axis the one further out (the overlay
/// on a tie), values as they are.
fn merge_states(base: Map, overlay: Option<&Map>) -> Map {
    let Some(overlay) = overlay else { return base };
    let field = |m: &Map, k: &str| m.get(k).cloned().unwrap_or(Value::Undefined);
    let mut out = empty_state();
    // `base.connected || overlay.connected`: the first truthy one, else the overlay's as it is.
    let connected = field(&base, "connected");
    out.insert("connected".into(), if connected.truthy() { connected } else { field(overlay, "connected") });
    let id = field(&base, "id");
    out.insert("id".into(), if id.is_nullish() { field(overlay, "id") } else { id });
    let (bb, ob) = (field(&base, "buttons"), field(overlay, "buttons"));
    let mut buttons = Map::new();
    for b in BUTTONS {
        let n = js_max(to_number(&or_zero(get(&bb, b).into_owned())), to_number(&or_zero(get(&ob, b).into_owned())));
        buttons.insert(b.to_owned(), Value::Num(n));
    }
    out.insert("buttons".into(), Value::object(buttons));
    let (ba, oa) = (field(&base, "axes"), field(overlay, "axes"));
    let mut axes = Map::new();
    for a in AXES {
        let (bv, ov) = (or_zero(get(&ba, a).into_owned()), or_zero(get(&oa, a).into_owned()));
        axes.insert(a.to_owned(), if to_number(&ov).abs() >= to_number(&bv).abs() { ov } else { bv });
    }
    out.insert("axes".into(), Value::object(axes));
    out
}

/// `gamepad-visual`
#[derive(Default)]
pub struct GamepadVisual;

impl Node for GamepadVisual {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let input = as_controller_state(ctx.input("state"));
        let interactive = as_controller_state(ctx.control("interactive"));
        // A copy: the incoming state stays as the Gamepad node gave it.
        let base = match input {
            Some(m) => {
                let mut copy = m.clone();
                copy.insert("connected".into(), Value::Bool(true));
                copy
            }
            None => empty_state(),
        };
        let merged = merge_states(base, interactive);
        let connected = merged.get("connected").cloned().unwrap_or(Value::Undefined);
        let mut out = Outputs::new();
        out.insert("state".into(), Value::object(merged));
        out.insert("connected".into(), connected);
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<GamepadNode>("gamepad"), Ported::new::<GamepadVisual>("gamepad-visual")];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deadzone_and_slots() {
        assert_eq!(apply_deadzone(0.05, &Value::Num(0.08)), 0.0);
        assert_eq!(apply_deadzone(-1.0, &Value::Num(0.08)), -1.0);
        assert!(apply_deadzone(0.5, &Value::from("x")).is_nan());
        assert_eq!(apply_deadzone(0.5, &Value::Num(-1.0)), 0.5, "below 0: none");
        let pads = vec![Some(Gamepad { id: "Zero".into(), connected: true, buttons: vec![], axes: vec![] }), None];
        assert_eq!(slot(&pads, &Value::from("-0")).map(|p| p.id), Some("Zero".into()));
        assert_eq!(slot(&pads, &Value::from("")).map(|p| p.id), Some("Zero".into()));
        assert!(slot(&pads, &Value::from("1")).is_none() && slot(&pads, &Value::from("0.5")).is_none());
        assert!(slot(&pads, &Value::Num(f64::NAN)).is_none() && slot(&pads, &Value::Num(9.0)).is_none());
    }
}
