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

/// The area Main Output's window reports, as its fullscreen view does.
pub const MAIN_OUTPUT_AREA: &str = "main-output";
/// The area an Output Window's window reports.
pub const OUTPUT_WINDOW_AREA: &str = "output-window";

/// One window's pointer surface: where its output is drawn, and what its mouse and fingers are
/// doing there. Each window is a page of its own in the app (the fullscreen view, a popup), with
/// one output pointer between them.
#[derive(Debug, Default)]
pub struct View {
    /// The area its pointer reports (`attachPointerSurface(canvas, area)`).
    area: &'static str,
    /// The output's rectangle in the window, `[left, top, width, height]` in pixels (where the
    /// renderer last drew it), and the window's size. Gone once the window closes.
    surface: Option<[f64; 4]>,
    window: [f64; 2],
    /// The mouse in the window, in pixels, and its buttons (`PointerEvent.buttons`).
    cursor: Option<[f64; 2]>,
    buttons: u32,
    /// The mouse is over the output (`pointerenter` came, `pointerleave` not yet), and its press
    /// captured it (`setPointerCapture`).
    over: bool,
    captured: bool,
    /// Fingers that went down on the output: a touch is captured by where it starts.
    fingers: Vec<u64>,
    /// Its window closed.
    closed: bool,
}

/// A window host's input: what its windows' events made of the pointers, and the keys not yet
/// handed to the flow. The module state of `pointer.ts` lives here too, and which Output Windows
/// are open.
#[derive(Debug, Default)]
pub struct HostInput {
    pub output: Tracker,
    pub page: Tracker,
    /// Holds on the page pointer (`acquirePagePointer`); it tracks only while held.
    pub page_holders: u32,
    keys: VecDeque<KeyEvent>,
    frame: PointerFrame,
    views: Vec<View>,
    /// The view that's the editor's page (Main Output's window): the page pointer is its.
    page_view: Option<usize>,
    /// Output Windows showing their surface (`isOutputWindowOpen`), by node id.
    pub open: Vec<String>,
}

/// A finger's stage, as a window has it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TouchPhase {
    Started,
    Moved,
    Ended,
    Cancelled,
}

/// The mouse's pointer id (Chrome's); fingers count from 2.
const MOUSE: u64 = 1;

/// A window host's input, shared by its windows, its host and its renderer.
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

    /// A window's pointer surface, reporting `area`; `page` if it's the editor's page (the page
    /// pointer's window). Its number is what its events and draws name.
    pub fn add_view(&mut self, area: &'static str, page: bool) -> usize {
        self.views.push(View { area, ..View::default() });
        let n = self.views.len() - 1;
        if page {
            self.page_view = Some(n);
        }
        n
    }

    /// The renderer drew view `n`'s output at `rect` (`[left, top, width, height]`) in a window
    /// `size` pixels.
    pub fn drawn(&mut self, n: usize, rect: [f64; 4], size: [f64; 2]) {
        if let Some(v) = self.views.get_mut(n) {
            v.surface = Some(rect);
            v.window = size;
        }
    }

    /// View `n`'s window closed: its pointers let go (`output.releaseAll(area)` as the surface
    /// detaches), and it hears nothing more.
    pub fn close_view(&mut self, n: usize) {
        let Some(v) = self.views.get_mut(n) else { return };
        let area = v.area;
        *v = View { area, closed: true, ..View::default() };
        self.output.release_all(Some(area));
        if self.page_view == Some(n) {
            self.page_view = None;
            self.page.release_all(None);
        }
    }

    /// Whether view `n`'s window closed (the renderer lets its surface go).
    pub fn is_closed(&self, n: usize) -> bool {
        self.views.get(n).is_none_or(|v| v.closed)
    }

    /// Where a window position lands on view `n`'s output (`normalise(el.getBoundingClientRect(),
    /// e)`), if it's drawn yet.
    fn on_output(&self, n: usize, x: f64, y: f64) -> Option<(f64, f64, bool)> {
        self.views[n].surface.map(|r| normalise(r, x, y))
    }

    /// Where it lands on the page, if view `n` is the page and a node holds the page pointer.
    fn on_page(&self, n: usize, x: f64, y: f64) -> Option<(f64, f64, bool)> {
        let [w, h] = self.views[n].window;
        (self.page_view == Some(n) && self.page_holders > 0).then(|| normalise([0.0, 0.0, w, h], x, y))
    }

    fn mouse(&self, n: usize) -> PointerEvent {
        let b = self.views[n].buttons;
        // A mouse's pressure: 0.5 with a button held, else 0 (as browsers report it).
        let pressure = if b == 0 { 0.0 } else { 0.5 };
        PointerEvent {
            id: MOUSE,
            buttons: f64::from(b),
            pressure,
            pointer_type: "mouse".into(),
            tilt_x: 0.0,
            tilt_y: 0.0,
        }
    }

    /// The mouse moved to `x`, `y` in view `n`'s window (pixels, y down): `pointermove`
    /// (`pointerenter` onto the output, `pointerleave` off it unless captured).
    pub fn cursor_moved(&mut self, n: usize, x: f64, y: f64) {
        if n >= self.views.len() {
            return;
        }
        self.views[n].cursor = Some([x, y]);
        let e = self.mouse(n);
        let area = self.views[n].area;
        if let Some((ox, oy, inside)) = self.on_output(n, x, y) {
            let v = &mut self.views[n];
            if inside || v.captured {
                self.output.move_to(&e, ox, oy, inside, area);
            } else if v.over {
                self.output.leave();
            }
            v.over = inside;
        }
        if let Some((px, py, inside)) = self.on_page(n, x, y) {
            self.page.move_to(&e, px, py, inside, "page");
        }
    }

    /// The mouse left view `n`'s window (`pointerleave` on the page; on the output unless
    /// captured).
    pub fn cursor_left(&mut self, n: usize) {
        let Some(v) = self.views.get_mut(n) else { return };
        if v.over && !v.captured {
            v.over = false;
            self.output.leave();
        }
        if self.page_view == Some(n) && self.page_holders > 0 {
            self.page.leave();
        }
    }

    /// A mouse button (`bit` of `PointerEvent.buttons`: 1 left, 2 right, 4 middle, 8 back, 16
    /// forward) went down or up in view `n`'s window. The first down is `pointerdown`, the last
    /// up `pointerup`; any other change is a `pointermove` with the new buttons, as browsers send
    /// chords.
    pub fn mouse_button(&mut self, n: usize, bit: u32, pressed: bool) {
        let Some(v) = self.views.get_mut(n) else { return };
        let Some([x, y]) = v.cursor else { return };
        let before = v.buttons;
        if pressed {
            v.buttons |= bit;
        } else {
            v.buttons &= !bit;
        }
        let after = v.buttons;
        if after == before {
            return;
        }
        let e = self.mouse(n);
        let area = self.views[n].area;
        let output = self.on_output(n, x, y);
        let page = self.on_page(n, x, y);
        if before == 0 {
            // A press counts on the output only over it; it captures the mouse there.
            if let Some((ox, oy, true)) = output {
                self.output.press(&e, ox, oy, area);
                self.views[n].captured = true;
            }
            if let Some((px, py, _)) = page {
                self.page.press(&e, px, py, "page");
            }
        } else if after == 0 {
            let v = &mut self.views[n];
            if let Some((ox, oy, inside)) = output
                && (inside || v.captured)
            {
                self.output.release(&e, ox, oy, inside, area);
                // Capture ends: off the output, that's its `pointerleave`.
                if !inside {
                    self.output.leave();
                }
                v.over = inside;
            }
            v.captured = false;
            if let Some((px, py, inside)) = page {
                self.page.release(&e, px, py, inside, "page");
            }
        } else {
            self.cursor_moved(n, x, y);
        }
    }

    /// A wheel turn under the mouse in view `n`'s window: `delta_y` in `delta_mode`'s units, down
    /// positive (as `WheelEvent.deltaY`). The output hears it only under the mouse; wheels aren't
    /// captured.
    pub fn wheel(&mut self, n: usize, delta_y: f64, delta_mode: u32) {
        let Some([x, y]) = self.views.get(n).and_then(|v| v.cursor) else { return };
        if let Some((_, _, true)) = self.on_output(n, x, y) {
            self.output.scroll(delta_y, delta_mode);
        }
        if self.on_page(n, x, y).is_some() {
            self.page.scroll(delta_y, delta_mode);
        }
    }

    /// A finger `id` at `x`, `y` in view `n`'s window. `force` is its pressure, 0–1, if the
    /// screen measures it (0.5 while down if not, as browsers report it).
    pub fn touch(&mut self, n: usize, id: u64, phase: TouchPhase, x: f64, y: f64, force: Option<f64>) {
        if n >= self.views.len() {
            return;
        }
        let ending = matches!(phase, TouchPhase::Ended | TouchPhase::Cancelled);
        let e = PointerEvent {
            id: id.saturating_add(2),
            buttons: if ending { 0.0 } else { 1.0 },
            pressure: if ending { 0.0 } else { force.unwrap_or(0.5) },
            pointer_type: "touch".into(),
            tilt_x: 0.0,
            tilt_y: 0.0,
        };
        let area = self.views[n].area;
        let output = self.on_output(n, x, y);
        let held = self.views[n].fingers.contains(&id);
        match (phase, output) {
            (TouchPhase::Started, Some((ox, oy, true))) => {
                self.output.press(&e, ox, oy, area);
                self.views[n].fingers.push(id);
            }
            (TouchPhase::Moved, Some((ox, oy, inside))) if held => self.output.move_to(&e, ox, oy, inside, area),
            (TouchPhase::Ended | TouchPhase::Cancelled, Some((ox, oy, inside))) if held => {
                self.output.release(&e, ox, oy, inside, area);
                // A lifted finger leaves.
                self.output.leave();
                self.views[n].fingers.retain(|f| *f != id);
            }
            _ => {}
        }
        if let Some((px, py, inside)) = self.on_page(n, x, y) {
            match phase {
                TouchPhase::Started => self.page.press(&e, px, py, "page"),
                TouchPhase::Moved => self.page.move_to(&e, px, py, inside, "page"),
                TouchPhase::Ended | TouchPhase::Cancelled => self.page.release(&e, px, py, inside, "page"),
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

    /// A 200 × 100 window with the output letterboxed at 50..150 across, all the way down.
    fn window() -> HostInput {
        let mut i = HostInput::default();
        let n = i.add_view(MAIN_OUTPUT_AREA, true);
        i.drawn(n, [50.0, 0.0, 100.0, 100.0], [200.0, 100.0]);
        i
    }

    #[test]
    fn a_press_on_the_output_captures_the_mouse_until_the_last_button_lets_go() {
        let mut i = window();
        // Over the black bar: not the output's.
        i.cursor_moved(0, 10.0, 50.0);
        i.mouse_button(0, 1, true);
        assert_eq!((i.output.state.presses, i.output.state.down), (0.0, false));
        i.mouse_button(0, 1, false);
        // Onto the output: a move, hovering.
        i.cursor_moved(0, 100.0, 25.0);
        assert_eq!((i.output.state.x, i.output.state.y, i.output.state.inside), (0.5, 0.75, true));
        i.mouse_button(0, 1, true);
        assert_eq!((i.output.state.presses, i.output.state.buttons, i.output.state.pressure), (1.0, 1.0, 0.5));
        // A second button is a chord: a move with both, not a press.
        i.mouse_button(0, 2, true);
        assert_eq!((i.output.state.presses, i.output.state.buttons), (1.0, 3.0));
        // Dragged off the output: still its, clamped and outside.
        i.cursor_moved(0, 190.0, 50.0);
        assert_eq!((i.output.state.drag_x, i.output.state.inside, i.output.state.down), (1.0, false, true));
        i.mouse_button(0, 1, false);
        assert_eq!((i.output.state.down, i.output.state.buttons), (true, 2.0));
        i.mouse_button(0, 2, false);
        assert_eq!((i.output.state.down, i.output.state.buttons, i.output.state.inside), (false, 0.0, false));
        // Uncaptured, moves off the output don't reach it.
        i.cursor_moved(0, 195.0, 10.0);
        assert_eq!(i.output.state.y, 0.5);
        i.cursor_moved(0, 60.0, 50.0);
        assert!(i.output.state.inside);
        i.cursor_left(0);
        assert!(!i.output.state.inside);
    }

    #[test]
    fn wheels_and_fingers_land_where_they_are() {
        let mut i = window();
        i.wheel(0, 3.0, 1);
        assert_eq!(i.output.state.wheel, 0.0); // no mouse in the window yet
        i.cursor_moved(0, 10.0, 10.0);
        i.wheel(0, 3.0, 1);
        assert_eq!(i.output.state.wheel, 0.0); // over the bar
        i.cursor_moved(0, 100.0, 10.0);
        i.wheel(0, -100.0, 0);
        assert_eq!(i.output.state.wheel, -1.0);
        // A finger on the bar isn't the output's, even moving onto it; one on the output is.
        i.touch(0, 0, TouchPhase::Started, 10.0, 10.0, None);
        i.touch(0, 0, TouchPhase::Moved, 100.0, 10.0, None);
        assert_eq!(i.output.state.presses, 0.0);
        i.touch(0, 1, TouchPhase::Started, 100.0, 50.0, Some(0.8));
        i.touch(0, 1, TouchPhase::Moved, 199.0, 50.0, Some(0.7));
        assert_eq!(
            (i.output.state.presses, i.output.state.pressure, i.output.state.x, i.output.state.pointer_type.as_str()),
            (1.0, 0.7, 1.0, "touch")
        );
        assert_eq!(i.output.state.touches, vec![[1.0, 0.5]]);
        i.touch(0, 1, TouchPhase::Ended, 199.0, 50.0, None);
        assert_eq!((i.output.state.down, i.output.state.inside, i.output.state.touches.len()), (false, false, 0));
    }

    #[test]
    fn the_page_pointer_tracks_the_whole_window_only_while_held() {
        let mut i = window();
        i.cursor_moved(0, 10.0, 25.0);
        assert_eq!(i.page.state, PointerState::default());
        i.hold_page(true);
        i.hold_page(true);
        i.cursor_moved(0, 20.0, 25.0);
        i.mouse_button(0, 1, true);
        assert_eq!(
            (i.page.state.x, i.page.state.y, i.page.state.down, i.page.state.area.as_str()),
            (0.1, 0.75, true, "page")
        );
        i.hold_page(false);
        assert!(i.page.state.down);
        // The last hold let go: every pointer on it is released.
        i.hold_page(false);
        assert!(!i.page.state.down);
        i.cursor_moved(0, 200.0, 0.0);
        assert_eq!(i.page.state.x, 0.1);
    }

    /// An Output Window and Main Output's window share the output pointer, each over its own
    /// picture; only Main Output's is the page.
    #[test]
    fn windows_share_the_output_pointer_and_only_the_page_has_the_page_pointer() {
        let mut i = window();
        let ow = i.add_view(OUTPUT_WINDOW_AREA, false);
        i.drawn(ow, [0.0, 0.0, 300.0, 300.0], [300.0, 300.0]);
        i.hold_page(true);
        i.cursor_moved(ow, 150.0, 0.0);
        i.mouse_button(ow, 1, true);
        assert_eq!(
            (i.output.state.click_x, i.output.state.click_y, i.output.state.area.as_str()),
            (0.5, 1.0, "output-window")
        );
        assert_eq!(i.page.state.presses, 0.0);
        // The other window's mouse is its own: no button there.
        i.cursor_moved(0, 100.0, 50.0);
        assert_eq!(
            (i.output.state.area.as_str(), i.output.state.buttons, i.output.state.down),
            ("main-output", 0.0, true)
        );
        assert_eq!(i.page.state.x, 0.5);
        // The Output Window closes: its press lets go; Main Output's window still hears.
        i.close_view(ow);
        assert!(i.output.state.down, "releaseAll('output-window') only lets the last area's go");
        i.cursor_moved(ow, 10.0, 10.0);
        i.mouse_button(ow, 1, false);
        i.cursor_moved(0, 100.0, 50.0);
        i.close_view(0);
        assert!(!i.output.state.down && !i.page.state.down);
        i.cursor_moved(0, 120.0, 50.0);
        assert_eq!(i.page.state.x, 0.5);
    }
}
