//! The live host's game controllers, on `gilrs`: what [`crate::live::LiveNet`] answers for
//! [`latch_core::net::Net::gamepads`].
//!
//! A thread owns gilrs (it isn't `Send` on every platform). It reads its events every few
//! milliseconds and keeps the controllers as `navigator.getGamepads()` lists them: in the
//! Standard Gamepad layout, slot by slot, each keeping its slot while connected and a new one
//! taking the lowest free slot. The thread starts with the first frame that asks.
//!
//! Known differences from Chrome: a controller is listed as soon as it connects (Chrome waits for
//! a button press first), and analog triggers or a D-pad that gilrs's mapping for the controller
//! doesn't know read as 0.

use gilrs::{Axis, Button, Gilrs};
use latch_core::net::Gamepad;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::JoinHandle;
use std::time::Duration;

/// How often the thread reads the controllers.
const POLL: Duration = Duration::from_millis(4);

/// The Standard Gamepad's buttons, by index.
const BUTTONS: [Button; 17] = [
    Button::South,
    Button::East,
    Button::West,
    Button::North,
    Button::LeftTrigger,
    Button::RightTrigger,
    Button::LeftTrigger2,
    Button::RightTrigger2,
    Button::Select,
    Button::Start,
    Button::LeftThumb,
    Button::RightThumb,
    Button::DPadUp,
    Button::DPadDown,
    Button::DPadLeft,
    Button::DPadRight,
    Button::Mode,
];

type List = Arc<Mutex<Vec<Option<Gamepad>>>>;

#[derive(Default)]
pub struct LiveGamepads {
    list: List,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl LiveGamepads {
    /// `navigator.getGamepads()`.
    pub fn list(&mut self) -> Vec<Option<Gamepad>> {
        if self.thread.is_none() {
            let (list, stop) = (self.list.clone(), self.stop.clone());
            self.thread = Some(std::thread::spawn(move || read(&list, &stop)));
        }
        self.list.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }
}

impl Drop for LiveGamepads {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// The thread: gilrs's events taken as they come, the list kept up to date.
fn read(list: &List, stop: &AtomicBool) {
    let mut g = match Gilrs::new() {
        Ok(g) => g,
        Err(e) => {
            eprintln!("latch: gamepads: {e}");
            return;
        }
    };
    let mut slots: Vec<Option<gilrs::GamepadId>> = Vec::new();
    while !stop.load(Ordering::Relaxed) {
        while g.next_event().is_some() {}
        let connected: Vec<gilrs::GamepadId> = g.gamepads().map(|(id, _)| id).collect();
        assign(&mut slots, &connected);
        let now = slots.iter().map(|s| s.and_then(|id| g.connected_gamepad(id)).map(|gp| standard(&gp))).collect();
        *list.lock().unwrap_or_else(PoisonError::into_inner) = now;
        std::thread::sleep(POLL);
    }
}

/// The slots for the controllers connected now: one gone frees its slot, one new takes the
/// lowest free slot, the rest keep theirs.
fn assign<T: PartialEq + Copy>(slots: &mut Vec<Option<T>>, connected: &[T]) {
    for s in slots.iter_mut() {
        if s.is_some_and(|id| !connected.contains(&id)) {
            *s = None;
        }
    }
    for &id in connected {
        if !slots.contains(&Some(id)) {
            match slots.iter().position(Option::is_none) {
                Some(free) => slots[free] = Some(id),
                None => slots.push(Some(id)),
            }
        }
    }
}

/// A controller in the Standard Gamepad layout: Chrome's id, buttons 0..1, sticks with y down.
fn standard(gp: &gilrs::Gamepad<'_>) -> Gamepad {
    let id = match (gp.vendor_id(), gp.product_id()) {
        (Some(v), Some(p)) => format!("{} (STANDARD GAMEPAD Vendor: {v:04x} Product: {p:04x})", gp.name()),
        _ => gp.name().to_owned(),
    };
    let button = |b: Button| match gp.button_data(b) {
        Some(d) => f64::from(d.value()),
        // A D-pad gilrs reads as a hat: its axis, up and right positive.
        None => {
            let hat = |axis, sign: f32| gp.axis_data(axis).is_some_and(|d| d.value() * sign > 0.5);
            let on = match b {
                Button::DPadUp => hat(Axis::DPadY, 1.0),
                Button::DPadDown => hat(Axis::DPadY, -1.0),
                Button::DPadLeft => hat(Axis::DPadX, -1.0),
                Button::DPadRight => hat(Axis::DPadX, 1.0),
                _ => false,
            };
            if on { 1.0 } else { 0.0 }
        }
    };
    // gilrs has y up; the Web has it down (0 - v: never -0).
    let down = |a| 0.0 - f64::from(gp.value(a));
    Gamepad {
        id,
        connected: true,
        buttons: BUTTONS.iter().map(|&b| button(b)).collect(),
        axes: vec![
            f64::from(gp.value(Axis::LeftStickX)),
            down(Axis::LeftStickY),
            f64::from(gp.value(Axis::RightStickX)),
            down(Axis::RightStickY),
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_controller_keeps_its_slot_and_a_new_one_takes_the_lowest_free() {
        let mut slots = Vec::new();
        assign(&mut slots, &[7, 9]);
        assert_eq!(slots, [Some(7), Some(9)]);
        assign(&mut slots, &[9]);
        assert_eq!(slots, [None, Some(9)], "unplugged: its slot empty, the other stays put");
        assign(&mut slots, &[9, 4, 5]);
        assert_eq!(slots, [Some(4), Some(9), Some(5)]);
    }
}
