//! The pointer and the keyboard as a host has them (`services/input/pointer.ts`, and the window
//! listener Key Input keeps): what a window host feeds from its window's events, and what nodes
//! and the renderer read through [`crate::net::Net`].
//!
//! The pointer: an output pointer, driven over the output (Main Output, an output window), and a
//! page pointer, driven over the whole window while a node holds it. Positions are 0–1 with the
//! origin at the bottom left, as shaders expect.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/// `PointerState`.
#[derive(Debug, Clone, PartialEq)]
pub struct PointerState {
    /// Latest position, hover included.
    pub x: f64,
    pub y: f64,
    /// Position while a button is held; stays at the last dragged spot after release.
    pub drag_x: f64,
    pub drag_y: f64,
    /// Where the current or last press started.
    pub click_x: f64,
    pub click_y: f64,
    pub down: bool,
    /// `PointerEvent.buttons`.
    pub buttons: f64,
    pub pressure: f64,
    /// Pen tilt, degrees.
    pub tilt_x: f64,
    pub tilt_y: f64,
    pub pointer_type: String,
    /// Over the area right now.
    pub inside: bool,
    /// The surface last touched (`main-output`, `page`).
    pub area: String,
    /// Wheel scrolled so far, in notches (down positive).
    pub wheel: f64,
    /// Presses so far; a change is a new press.
    pub presses: f64,
    /// Every pointer down, in the order they went down.
    pub touches: Vec<[f64; 2]>,
}

impl Default for PointerState {
    /// `initialState()`.
    fn default() -> Self {
        PointerState {
            x: 0.0,
            y: 0.0,
            drag_x: 0.0,
            drag_y: 0.0,
            click_x: 0.0,
            click_y: 0.0,
            down: false,
            buttons: 0.0,
            pressure: 0.0,
            tilt_x: 0.0,
            tilt_y: 0.0,
            pointer_type: "mouse".into(),
            inside: false,
            area: String::new(),
            wheel: 0.0,
            presses: 0.0,
            touches: Vec::new(),
        }
    }
}

/// What a tracker reads of a `PointerEvent`.
#[derive(Debug, Clone, PartialEq)]
pub struct PointerEvent {
    pub id: u64,
    pub buttons: f64,
    pub pressure: f64,
    /// `pointerType` (`mouse`, `pen`, `touch`); empty reads as `mouse`.
    pub pointer_type: String,
    pub tilt_x: f64,
    pub tilt_y: f64,
}

/// `Tracker`: one pointer's state plus the pointers currently down.
#[derive(Debug, Clone, Default)]
pub struct Tracker {
    pub state: PointerState,
    /// A `Map` keyed by pointer id: in the order they went down, a move keeping its place.
    down: Vec<(u64, [f64; 2])>,
}

impl Tracker {
    fn touches(&self) -> Vec<[f64; 2]> {
        self.down.iter().map(|(_, p)| *p).collect()
    }

    pub fn move_to(&mut self, e: &PointerEvent, x: f64, y: f64, inside: bool, area: &str) {
        let s = &mut self.state;
        (s.x, s.y, s.inside, s.area) = (x, y, inside, area.to_owned());
        (s.buttons, s.pressure) = (e.buttons, e.pressure);
        s.pointer_type = if e.pointer_type.is_empty() { "mouse".into() } else { e.pointer_type.clone() };
        // `e.tiltX || 0`.
        (s.tilt_x, s.tilt_y) = (or_zero(e.tilt_x), or_zero(e.tilt_y));
        if let Some(slot) = self.down.iter_mut().find(|(id, _)| *id == e.id) {
            slot.1 = [x, y];
            self.state.touches = self.touches();
        }
        if self.state.down {
            (self.state.drag_x, self.state.drag_y) = (x, y);
        }
    }

    pub fn press(&mut self, e: &PointerEvent, x: f64, y: f64, area: &str) {
        self.move_to(e, x, y, true, area);
        match self.down.iter_mut().find(|(id, _)| *id == e.id) {
            Some(slot) => slot.1 = [x, y],
            None => self.down.push((e.id, [x, y])),
        }
        let s = &mut self.state;
        s.down = true;
        (s.drag_x, s.drag_y, s.click_x, s.click_y) = (x, y, x, y);
        s.presses += 1.0;
        self.state.touches = self.touches();
    }

    pub fn release(&mut self, e: &PointerEvent, x: f64, y: f64, inside: bool, area: &str) {
        self.move_to(e, x, y, inside, area);
        self.down.retain(|(id, _)| *id != e.id);
        self.state.touches = self.touches();
        if self.down.is_empty() {
            (self.state.down, self.state.buttons, self.state.pressure) = (false, 0.0, 0.0);
        }
    }

    pub fn leave(&mut self) {
        if !self.state.down {
            self.state.inside = false;
        }
    }

    /// A wheel turn: `delta_y` in `delta_mode`'s units (0 pixels, 1 lines, 2 pages).
    pub fn scroll(&mut self, delta_y: f64, delta_mode: u32) {
        // A notch is about 100 px in line mode on most mice; trackpads give smaller steps.
        let px = match delta_mode {
            1 => delta_y * 33.0,
            2 => delta_y * 800.0,
            _ => delta_y,
        };
        self.state.wheel += px / 100.0;
    }

    pub fn release_all(&mut self, area: Option<&str>) {
        if area.is_some_and(|a| self.state.area != a) {
            return;
        }
        self.down.clear();
        (self.state.down, self.state.buttons) = (false, 0.0);
        self.state.touches.clear();
    }
}

/// `v || 0`: NaN and -0 read as 0.
fn or_zero(v: f64) -> f64 {
    if v == 0.0 || v.is_nan() { 0.0 } else { v }
}

/// `normalise(rect, e)`: a position over a `width` × `height` rectangle at `left`, `top` (y
/// down, as the screen has it) in 0–1 from the bottom left, clamped, and whether it's inside.
pub fn normalise(rect: [f64; 4], client_x: f64, client_y: f64) -> (f64, f64, bool) {
    let [left, top, width, height] = rect;
    if width <= 0.0 || height <= 0.0 || width.is_nan() || height.is_nan() {
        return (0.0, 0.0, false);
    }
    let x = (client_x - left) / width;
    let y = 1.0 - (client_y - top) / height;
    // `v < 0 ? 0 : v > 1 ? 1 : v`, which clamp is (NaN and -0 pass through both).
    let clamp01 = |v: f64| v.clamp(0.0, 1.0);
    (clamp01(x), clamp01(y), (0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y))
}

/// `flip(v)`: `v === 0 ? 0 : -v`.
fn flip(v: f64) -> f64 {
    if v == 0.0 { 0.0 } else { -v }
}

/// `shadertoyMouse(p, clicked, width, height)`: Shadertoy's `iMouse` for a render of that size:
/// `xy` the position while dragging, `zw` the press, `z` positive while held, `w` positive only
/// on the frame of the press.
pub fn shadertoy_mouse(p: &PointerState, clicked: bool, width: f64, height: f64) -> [f64; 4] {
    let cx = p.click_x * width;
    let cy = p.click_y * height;
    [p.drag_x * width, p.drag_y * height, if p.down { cx } else { flip(cx) }, if clicked { cy } else { flip(cy) }]
}

/// `beginPointerFrame`'s module state: a press since the previous frame is clicked for exactly
/// this one (Shadertoy's positive `iMouse.w`).
#[derive(Debug, Default, Clone)]
pub struct PointerFrame {
    last_presses: f64,
    clicked: bool,
    last_key: Option<f64>,
}

impl PointerFrame {
    /// `beginPointerFrame(frameKey)` with the output pointer's press count now. Called with a key
    /// that changes once per engine frame (its time).
    pub fn begin(&mut self, presses: f64, frame_key: f64) -> bool {
        if self.last_key != Some(frame_key) {
            self.last_key = Some(frame_key);
            self.clicked = presses != self.last_presses;
            self.last_presses = presses;
        }
        self.clicked
    }
}

/// A key on the window, as Key Input's listener gets it.
#[derive(Debug, Clone, PartialEq)]
pub enum KeyEvent {
    /// `keydown` (repeats too), with `KeyboardEvent.key`.
    Down(String),
    /// `keyup`.
    Up(String),
    /// The window lost focus (`blur`).
    Blur,
}

/// Keys kept for Key Input at most, when nothing reads them (a flow without one).
const KEY_QUEUE: usize = 1024;

/// A window host's input: what its window's events made of the pointers, and the keys not yet
/// handed to the flow. The module state of `pointer.ts` lives here too.
#[derive(Debug, Default)]
pub struct HostInput {
    pub output: Tracker,
    pub page: Tracker,
    /// Holds on the page pointer (`acquirePagePointer`); it tracks only while held.
    pub page_holders: u32,
    keys: VecDeque<KeyEvent>,
    /// The output's rectangle in the window, `[left, top, width, height]` in pixels (where the
    /// renderer last drew it), and the window's size.
    pub surface: Option<[f64; 4]>,
    pub window: [f64; 2],
    frame: PointerFrame,
}

/// A window host's input, shared by its window, its host and its renderer.
pub type SharedInput = Arc<Mutex<HostInput>>;

impl HostInput {
    pub fn push_key(&mut self, e: KeyEvent) {
        if self.keys.len() >= KEY_QUEUE {
            self.keys.pop_front();
        }
        self.keys.push_back(e);
    }

    pub fn take_keys(&mut self) -> Vec<KeyEvent> {
        self.keys.drain(..).collect()
    }

    /// `acquirePagePointer` and its release.
    pub fn hold_page(&mut self, hold: bool) {
        if hold {
            self.page_holders += 1;
        } else if self.page_holders > 0 {
            self.page_holders -= 1;
            if self.page_holders == 0 {
                self.page.release_all(None);
            }
        }
    }

    /// `beginPointerFrame(frameKey)`: a press since the last frame is clicked for this one.
    pub fn begin_pointer_frame(&mut self, frame_key: f64) -> bool {
        self.frame.begin(self.output.state.presses, frame_key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mouse(id: u64, buttons: f64) -> PointerEvent {
        PointerEvent { id, buttons, pressure: 0.5, pointer_type: "mouse".into(), tilt_x: 0.0, tilt_y: 0.0 }
    }

    /// As tests/unit/services/input/pointer.test.ts drives the tracker.
    #[test]
    fn a_tracker_follows_presses_drags_touches_and_wheels() {
        let mut t = Tracker::default();
        t.move_to(&mouse(1, 0.0), 0.2, 0.3, true, "main-output");
        assert_eq!((t.state.x, t.state.drag_x, t.state.down), (0.2, 0.0, false));
        t.press(&mouse(1, 1.0), 0.4, 0.5, "main-output");
        assert_eq!(
            (t.state.click_x, t.state.drag_y, t.state.presses, t.state.touches.clone()),
            (0.4, 0.5, 1.0, vec![[0.4, 0.5]])
        );
        t.press(&PointerEvent { pointer_type: "touch".into(), ..mouse(2, 1.0) }, 0.9, 0.9, "main-output");
        t.move_to(&mouse(1, 1.0), 0.6, 0.6, true, "main-output");
        // The first finger moved keeps its place in the list.
        assert_eq!(t.state.touches, vec![[0.6, 0.6], [0.9, 0.9]]);
        assert_eq!((t.state.drag_x, t.state.pointer_type.as_str()), (0.6, "mouse"));
        t.release(&mouse(1, 0.0), 0.7, 0.1, false, "main-output");
        assert_eq!((t.state.down, t.state.drag_x, t.state.inside), (true, 0.7, false));
        t.release(&mouse(2, 0.0), 0.7, 0.1, true, "main-output");
        assert_eq!((t.state.down, t.state.buttons, t.state.pressure, t.state.touches.len()), (false, 0.0, 0.0, 0));
        t.leave();
        assert!(!t.state.inside);
        t.scroll(3.0, 1);
        t.scroll(-50.0, 0);
        assert_eq!(t.state.wheel, 0.99 - 0.5);
        t.press(&mouse(1, 1.0), 0.1, 0.1, "main-output");
        t.release_all(Some("page"));
        assert!(t.state.down);
        t.release_all(Some("main-output"));
        assert_eq!((t.state.down, t.state.pressure), (false, 0.5));
    }

    #[test]
    fn positions_normalise_and_imouse_reads_as_shadertoy() {
        assert_eq!(normalise([10.0, 20.0, 100.0, 50.0], 60.0, 20.0), (0.5, 1.0, true));
        assert_eq!(normalise([10.0, 20.0, 100.0, 50.0], 0.0, 80.0), (0.0, 0.0, false));
        assert_eq!(normalise([0.0, 0.0, 0.0, 50.0], 1.0, 1.0), (0.0, 0.0, false));
        let mut p =
            PointerState { drag_x: 0.5, drag_y: 0.25, click_x: 0.1, click_y: 0.2, down: true, ..Default::default() };
        assert_eq!(shadertoy_mouse(&p, true, 200.0, 100.0), [100.0, 25.0, 20.0, 20.0]);
        p.down = false;
        assert_eq!(shadertoy_mouse(&p, false, 200.0, 100.0), [100.0, 25.0, -20.0, -20.0]);
        let zero = shadertoy_mouse(&PointerState::default(), false, 8.0, 8.0);
        assert!(zero.iter().all(|v| *v == 0.0 && v.is_sign_positive()));
    }

    #[test]
    fn a_press_is_clicked_for_one_frame_and_the_page_lets_go_when_released() {
        let mut h = HostInput::default();
        assert!(!h.begin_pointer_frame(0.0));
        h.output.press(&mouse(1, 1.0), 0.5, 0.5, "main-output");
        assert!(h.begin_pointer_frame(1.0));
        assert!(h.begin_pointer_frame(1.0), "the same frame asks again");
        assert!(!h.begin_pointer_frame(2.0));
        h.hold_page(true);
        h.hold_page(true);
        h.page.press(&mouse(1, 1.0), 0.5, 0.5, "page");
        h.hold_page(false);
        assert!(h.page.state.down);
        h.hold_page(false);
        h.hold_page(false);
        assert_eq!((h.page.state.down, h.page_holders), (false, 0));
        for i in 0..(KEY_QUEUE + 5) {
            h.push_key(KeyEvent::Down(i.to_string()));
        }
        let keys = h.take_keys();
        assert_eq!((keys.len(), keys[0].clone()), (KEY_QUEUE, KeyEvent::Down("5".into())));
        assert!(h.take_keys().is_empty());
    }
}
