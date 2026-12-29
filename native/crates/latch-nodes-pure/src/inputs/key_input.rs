//! `key-input`: src/renderer/registry/inputs/key-input/node.ts. The keyboard as game controls.
//!
//! The node file keeps one window listener for every Key Input node: the keys held, the keys
//! pressed since each node last ran, the last key. That is [`KeyListener`] here, fed the window's
//! key events by the host ([`Net::key_events`]). The browser hands events to the listener as they
//! come, between frames; here the first Key Input to run in a frame hands over what came since,
//! so the state is the same when any of them reads it.

use latch_core::input::KeyEvent;
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::jsstr::to_lower;
use std::collections::HashMap;

/// `TRIGGER` (engine/trigger.ts).
const TRIGGER: f64 = 1.0;

/// `norm(k)`: a one-character key lower-cased (one UTF-16 unit, as `k.length === 1`).
fn norm(k: &str) -> String {
    if k.encode_utf16().count() == 1 { to_lower(k) } else { k.to_owned() }
}

/// `Set.add`: in the order first added.
fn add(set: &mut Vec<String>, k: &str) {
    if !set.iter().any(|x| x == k) {
        set.push(k.to_owned());
    }
}

/// The node file's module state.
#[derive(Default)]
pub struct KeyListener {
    held: Vec<String>,
    /// `pressedSince`: per node, the keys pressed since it last ran.
    pressed_since: Vec<(String, Vec<String>)>,
    last_key: String,
    listening: bool,
    users: Vec<String>,
    axis: HashMap<String, [f64; 2]>,
}

impl KeyListener {
    /// What the listener hears of `events` (nothing while not listening: no listener).
    fn hear(&mut self, events: Vec<KeyEvent>) {
        if !self.listening {
            return;
        }
        for e in events {
            match e {
                KeyEvent::Down(key) => {
                    let k = norm(&key);
                    if !self.held.contains(&k) {
                        for (_, s) in &mut self.pressed_since {
                            add(s, &k);
                        }
                    }
                    add(&mut self.held, &k);
                    self.last_key = if key == " " { "Space".into() } else { key };
                }
                KeyEvent::Up(key) => {
                    let k = norm(&key);
                    self.held.retain(|x| *x != k);
                }
                KeyEvent::Blur => self.held.clear(),
            }
        }
    }

    /// `drop(nodeId)`.
    fn drop_user(&mut self, id: &str) {
        self.users.retain(|u| u != id);
        self.pressed_since.retain(|(u, _)| u != id);
        self.axis.remove(id);
        if self.users.is_empty() && self.listening {
            // `unlisten()`.
            self.listening = false;
            self.held.clear();
        }
    }

    fn has(&self, k: &str) -> bool {
        self.held.iter().any(|x| x == k)
    }
}

impl Shared for KeyListener {
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
        for id in self.users.clone() {
            if !valid(&id) {
                self.drop_user(&id);
            }
        }
    }

    fn dispose_all(&mut self, _net: &mut dyn Net) {
        for id in self.users.clone() {
            self.drop_user(&id);
        }
    }
}

#[derive(Default)]
pub struct KeyInput;

impl Node for KeyInput {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let events = ctx.net().map(|n| n.key_events()).unwrap_or_default();
        let mode = ctx.str("keys", "both");
        // `Math.max(0, Math.min(0.95, ctx.num('smoothing', 0)))`: ctx.num is finite.
        let sm = ctx.num("smoothing", 0.0).clamp(0.0, 0.95);
        let custom = ctx.str("customKey", "e");
        let custom = norm(if custom.is_empty() { "e" } else { &custom });

        let kl = ctx.shared::<KeyListener>();
        kl.hear(events);
        if !kl.users.contains(&id) {
            kl.users.push(id.clone());
            kl.pressed_since.push((id.clone(), Vec::new()));
            kl.listening = true;
        }
        let (arrows, wasd) = (mode != "wasd", mode != "arrows");
        let h = |k: &str| kl.has(k);
        let left = (arrows && h("ArrowLeft")) || (wasd && h("a"));
        let right = (arrows && h("ArrowRight")) || (wasd && h("d"));
        let up = (arrows && h("ArrowUp")) || (wasd && h("w"));
        let down = (arrows && h("ArrowDown")) || (wasd && h("s"));
        let tx = f64::from(u8::from(right)) - f64::from(u8::from(left));
        let ty = f64::from(u8::from(up)) - f64::from(u8::from(down));
        let mut ax = kl.axis.get(&id).copied().unwrap_or([0.0, 0.0]);
        ax[0] = if sm > 0.0 { ax[0] + (tx - ax[0]) * (1.0 - sm) } else { tx };
        ax[1] = if sm > 0.0 { ax[1] + (ty - ax[1]) * (1.0 - sm) } else { ty };
        for a in &mut ax {
            if a.abs() < 1e-3 {
                *a = 0.0;
            }
        }
        kl.axis.insert(id.clone(), ax);

        let (space, shift, held_custom) = (kl.has(" "), kl.has("Shift"), kl.has(&custom));
        let last_key = kl.last_key.clone();
        let pressed = &mut kl.pressed_since.iter_mut().find(|(u, _)| *u == id).expect("registered above").1;
        // The last digit pressed since the node last ran.
        let digit = pressed.iter().rfind(|k| k.len() == 1 && k.as_str() >= "0" && k.as_str() <= "9").cloned();
        let trig = |on: bool| Value::Num(if on { TRIGGER } else { 0.0 });
        let mut out = outputs([
            ("x", Value::Num(ax[0])),
            ("y", Value::Num(ax[1])),
            ("space", Value::Bool(space)),
            ("spacePressed", trig(pressed.iter().any(|k| k == " "))),
            ("shift", Value::Bool(shift)),
            ("custom", Value::Bool(held_custom)),
            ("customPressed", trig(pressed.contains(&custom))),
            ("lastKey", Value::from(last_key.as_str())),
            ("anyPressed", trig(!pressed.is_empty())),
        ]);
        if let Some(d) = digit {
            out.insert("number".into(), Value::Num(f64::from(d.as_bytes()[0] - b'0')));
        }
        pressed.clear();
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<KeyInput>("key-input")];

#[cfg(test)]
mod tests {
    use super::*;

    fn down(k: &str) -> KeyEvent {
        KeyEvent::Down(k.into())
    }

    /// Two Key Input nodes on one listener, as the node file shares it.
    #[test]
    fn nodes_share_one_listener_each_with_its_own_presses() {
        let mut kl = KeyListener::default();
        // No node yet: nothing listens, so nothing is heard.
        kl.hear(vec![down("a")]);
        assert!(kl.held.is_empty());
        for id in ["one", "two"] {
            kl.users.push(id.into());
            kl.pressed_since.push((id.into(), Vec::new()));
        }
        kl.listening = true;
        kl.hear(vec![down("B"), down(" "), down("b")]);
        assert_eq!(kl.held, ["b", " "]);
        assert_eq!(kl.last_key, "b");
        // Each node has every new press, a repeat not again.
        assert_eq!(kl.pressed_since[0].1, ["b", " "]);
        assert_eq!(kl.pressed_since[1].1, ["b", " "]);
        kl.pressed_since[0].1.clear();
        kl.hear(vec![KeyEvent::Up("B".into()), down("b")]);
        assert_eq!(
            (kl.pressed_since[0].1.clone(), kl.pressed_since[1].1.clone()),
            (vec!["b".to_owned()], vec!["b".to_owned(), " ".to_owned()])
        );
        // One goes: the other still listens. The last going stops it and lets every key go; Last
        // Key stays, as the module's does.
        kl.drop_user("one");
        assert!(kl.listening && !kl.held.is_empty());
        kl.drop_user("two");
        assert!(!kl.listening && kl.held.is_empty() && kl.pressed_since.is_empty());
        assert_eq!(kl.last_key, "b");
        kl.hear(vec![down("z")]);
        assert_eq!(kl.last_key, "b");
    }

    #[test]
    fn one_utf16_unit_lowers() {
        assert_eq!(norm("İ"), "i\u{307}");
        assert_eq!(norm("Shift"), "Shift");
        assert_eq!(norm("😀"), "😀");
        assert_eq!(norm("Σ"), "σ");
    }
}
