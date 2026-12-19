//! A window host's shared state (`latch run --window`): how its windows' events reach the
//! pointers as a browser delivers them to the app's listeners (`attachPointerSurface` on each
//! output's canvas, `acquirePagePointer` on the editor's page), the keys for Key Input's window
//! listener, and which Output Windows are open (`isOutputWindowOpen`).
//!
//! Each window is a page of its own in the app (Main Output's fullscreen view in the editor, an
//! Output Window's popup) with its output drawn letterboxed on a canvas the output's shape, so a
//! window position maps onto the output through where the renderer last drew it. There is one
//! output pointer between them all; the page pointer and the keys are the editor page's.

use crate::input::{KeyEvent, PointerEvent, Pointers, normalise};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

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
    /// Its window can't be seen (minimised, covered): nothing is drawn into it, as a browser
    /// stops a hidden page's animation frames.
    hidden: bool,
}

/// What a window host shares between its windows (their events come in here), its
/// [`crate::net::Net`] (nodes read the pointers, the keys and the open Output Windows) and its
/// renderer's window slots (where each output was drawn, whether its window is still there).
#[derive(Debug, Default)]
pub struct WindowHost {
    /// `pointer.ts`'s module state, driven by the windows' events.
    pub pointers: Pointers,
    keys: VecDeque<KeyEvent>,
    views: Vec<View>,
    /// The view that's the editor's page (Main Output's window): the page pointer is its.
    page_view: Option<usize>,
    /// Output Windows showing their surface (`isOutputWindowOpen`), by node id.
    open: Vec<String>,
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

/// A window host's shared state.
pub type SharedWindowHost = Arc<Mutex<WindowHost>>;

impl WindowHost {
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
        self.pointers.hold_page(hold);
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
        self.pointers.output.release_all(Some(area));
        if self.page_view == Some(n) {
            self.page_view = None;
            self.pointers.page.release_all(None);
        }
    }

    /// View `n`'s surface let go and taken again, its window staying: Escape closing the
    /// fullscreen view (`detach`: `output.releaseAll(area)`), which natively is never gone. What it
    /// held is released; what was the old surface's goes (the mouse's capture and hover, fingers
    /// that started on it, whose events went with it). The buttons are the mouse's, not the
    /// surface's: one still down makes another a chord, and its lift over the output is heard.
    pub fn release_view(&mut self, n: usize) {
        let Some(v) = self.views.get_mut(n) else { return };
        let area = v.area;
        (v.over, v.captured) = (false, false);
        v.fingers.clear();
        self.pointers.output.release_all(Some(area));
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
        (self.page_view == Some(n) && self.pointers.page_holders > 0).then(|| normalise([0.0, 0.0, w, h], x, y))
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
                self.pointers.output.move_to(&e, ox, oy, inside, area);
            } else if v.over {
                self.pointers.output.leave();
            }
            v.over = inside;
        }
        if let Some((px, py, inside)) = self.on_page(n, x, y) {
            self.pointers.page.move_to(&e, px, py, inside, "page");
        }
    }

    /// The mouse left view `n`'s window (`pointerleave` on the page; on the output unless
    /// captured).
    pub fn cursor_left(&mut self, n: usize) {
        let Some(v) = self.views.get_mut(n) else { return };
        if v.over && !v.captured {
            v.over = false;
            self.pointers.output.leave();
        }
        if self.page_view == Some(n) && self.pointers.page_holders > 0 {
            self.pointers.page.leave();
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
                self.pointers.output.press(&e, ox, oy, area);
                self.views[n].captured = true;
            }
            if let Some((px, py, _)) = page {
                self.pointers.page.press(&e, px, py, "page");
            }
        } else if after == 0 {
            let v = &mut self.views[n];
            if let Some((ox, oy, inside)) = output
                && (inside || v.captured)
            {
                self.pointers.output.release(&e, ox, oy, inside, area);
                // Capture ends: off the output, that's its `pointerleave`.
                if !inside {
                    self.pointers.output.leave();
                }
                v.over = inside;
            }
            v.captured = false;
            if let Some((px, py, inside)) = page {
                self.pointers.page.release(&e, px, py, inside, "page");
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
            self.pointers.output.scroll(delta_y, delta_mode);
        }
        if self.on_page(n, x, y).is_some() {
            self.pointers.page.scroll(delta_y, delta_mode);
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
                self.pointers.output.press(&e, ox, oy, area);
                self.views[n].fingers.push(id);
            }
            (TouchPhase::Moved, Some((ox, oy, inside))) if held => {
                self.pointers.output.move_to(&e, ox, oy, inside, area)
            }
            (TouchPhase::Ended | TouchPhase::Cancelled, Some((ox, oy, inside))) if held => {
                self.pointers.output.release(&e, ox, oy, inside, area);
                // A lifted finger leaves.
                self.pointers.output.leave();
                self.views[n].fingers.retain(|f| *f != id);
            }
            _ => {}
        }
        if let Some((px, py, inside)) = self.on_page(n, x, y) {
            match phase {
                TouchPhase::Started => self.pointers.page.press(&e, px, py, "page"),
                TouchPhase::Moved => self.pointers.page.move_to(&e, px, py, inside, "page"),
                TouchPhase::Ended | TouchPhase::Cancelled => self.pointers.page.release(&e, px, py, inside, "page"),
            }
        }
    }

    // ── The renderer's window slots ─────────────────────────────────────────────────────────

    /// View `n`'s window can't be seen (minimised, covered), or can again.
    pub fn set_hidden(&mut self, n: usize, hidden: bool) {
        if let Some(v) = self.views.get_mut(n) {
            v.hidden = hidden;
        }
    }

    /// Whether view `n`'s window is hidden.
    pub fn is_hidden(&self, n: usize) -> bool {
        self.views.get(n).is_some_and(|v| v.hidden)
    }

    // ── Output Windows (services/output/windows.ts) ─────────────────────────────────────────

    /// Output Window `id`'s window opened (its Open button).
    pub fn output_window_opened(&mut self, id: &str) {
        if !self.output_window_open(id) {
            self.open.push(id.to_owned());
        }
    }

    /// Its window closed (`closeEntry`).
    pub fn output_window_closed(&mut self, id: &str) {
        self.open.retain(|o| o != id);
    }

    /// `isOutputWindowOpen(id)`.
    pub fn output_window_open(&self, id: &str) -> bool {
        self.open.iter().any(|o| o == id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::input::PointerState;

    #[test]
    fn keys_queue_up_to_a_bound_and_output_windows_open_and_close() {
        let mut h = WindowHost::default();
        for i in 0..(KEY_QUEUE + 5) {
            h.push_key(KeyEvent::Down(i.to_string()));
        }
        let keys = h.take_keys();
        assert_eq!((keys.len(), keys[0].clone()), (KEY_QUEUE, KeyEvent::Down("5".into())));
        assert!(h.take_keys().is_empty());
        h.output_window_opened("ow");
        h.output_window_opened("ow");
        assert!(h.output_window_open("ow") && !h.output_window_open("mo"));
        h.output_window_closed("ow");
        assert!(!h.output_window_open("ow"));
    }

    /// A 200 × 100 window with the output letterboxed at 50..150 across, all the way down.
    fn window() -> WindowHost {
        let mut i = WindowHost::default();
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
        assert_eq!((i.pointers.output.state.presses, i.pointers.output.state.down), (0.0, false));
        i.mouse_button(0, 1, false);
        // Onto the output: a move, hovering.
        i.cursor_moved(0, 100.0, 25.0);
        assert_eq!(
            (i.pointers.output.state.x, i.pointers.output.state.y, i.pointers.output.state.inside),
            (0.5, 0.75, true)
        );
        i.mouse_button(0, 1, true);
        assert_eq!(
            (i.pointers.output.state.presses, i.pointers.output.state.buttons, i.pointers.output.state.pressure),
            (1.0, 1.0, 0.5)
        );
        // A second button is a chord: a move with both, not a press.
        i.mouse_button(0, 2, true);
        assert_eq!((i.pointers.output.state.presses, i.pointers.output.state.buttons), (1.0, 3.0));
        // Dragged off the output: still its, clamped and outside.
        i.cursor_moved(0, 190.0, 50.0);
        assert_eq!(
            (i.pointers.output.state.drag_x, i.pointers.output.state.inside, i.pointers.output.state.down),
            (1.0, false, true)
        );
        i.mouse_button(0, 1, false);
        assert_eq!((i.pointers.output.state.down, i.pointers.output.state.buttons), (true, 2.0));
        i.mouse_button(0, 2, false);
        assert_eq!(
            (i.pointers.output.state.down, i.pointers.output.state.buttons, i.pointers.output.state.inside),
            (false, 0.0, false)
        );
        // Uncaptured, moves off the output don't reach it.
        i.cursor_moved(0, 195.0, 10.0);
        assert_eq!(i.pointers.output.state.y, 0.5);
        i.cursor_moved(0, 60.0, 50.0);
        assert!(i.pointers.output.state.inside);
        i.cursor_left(0);
        assert!(!i.pointers.output.state.inside);
    }

    #[test]
    fn a_released_view_lets_go_of_what_it_held_and_hears_the_mouse_afresh() {
        let mut i = window();
        i.cursor_moved(0, 100.0, 25.0);
        i.mouse_button(0, 1, true);
        i.touch(0, 7, TouchPhase::Started, 60.0, 50.0, None);
        assert!(i.pointers.output.state.down);
        i.release_view(0);
        let at = |i: &WindowHost| (i.pointers.output.state.x, i.pointers.output.state.inside);
        let still = at(&i);
        assert_eq!((i.pointers.output.state.down, i.pointers.output.state.buttons), (false, 0.0));
        // The finger went with the old surface; the mouse is no longer captured or over it.
        i.touch(0, 7, TouchPhase::Moved, 140.0, 50.0, None);
        i.touch(0, 7, TouchPhase::Ended, 140.0, 50.0, None);
        i.cursor_moved(0, 190.0, 50.0);
        assert_eq!(at(&i), still);
        // The left button is still down: the right one is a chord, not a press (two presses so
        // far, the mouse's and the finger's).
        i.cursor_moved(0, 120.0, 25.0);
        i.mouse_button(0, 2, true);
        assert_eq!((i.pointers.output.state.presses, i.pointers.output.state.down), (2.0, false));
        i.mouse_button(0, 2, false);
        i.mouse_button(0, 1, false);
        i.mouse_button(0, 1, true);
        assert_eq!((i.pointers.output.state.presses, i.pointers.output.state.down), (3.0, true));
    }

    #[test]
    fn wheels_and_fingers_land_where_they_are() {
        let mut i = window();
        i.wheel(0, 3.0, 1);
        assert_eq!(i.pointers.output.state.wheel, 0.0); // no mouse in the window yet
        i.cursor_moved(0, 10.0, 10.0);
        i.wheel(0, 3.0, 1);
        assert_eq!(i.pointers.output.state.wheel, 0.0); // over the bar
        i.cursor_moved(0, 100.0, 10.0);
        i.wheel(0, -100.0, 0);
        assert_eq!(i.pointers.output.state.wheel, -1.0);
        // A finger on the bar isn't the output's, even moving onto it; one on the output is.
        i.touch(0, 0, TouchPhase::Started, 10.0, 10.0, None);
        i.touch(0, 0, TouchPhase::Moved, 100.0, 10.0, None);
        assert_eq!(i.pointers.output.state.presses, 0.0);
        i.touch(0, 1, TouchPhase::Started, 100.0, 50.0, Some(0.8));
        i.touch(0, 1, TouchPhase::Moved, 199.0, 50.0, Some(0.7));
        assert_eq!(
            (
                i.pointers.output.state.presses,
                i.pointers.output.state.pressure,
                i.pointers.output.state.x,
                i.pointers.output.state.pointer_type.as_str()
            ),
            (1.0, 0.7, 1.0, "touch")
        );
        assert_eq!(i.pointers.output.state.touches, vec![[1.0, 0.5]]);
        i.touch(0, 1, TouchPhase::Ended, 199.0, 50.0, None);
        assert_eq!(
            (i.pointers.output.state.down, i.pointers.output.state.inside, i.pointers.output.state.touches.len()),
            (false, false, 0)
        );
    }

    #[test]
    fn the_page_pointer_tracks_the_whole_window_only_while_held() {
        let mut i = window();
        i.cursor_moved(0, 10.0, 25.0);
        assert_eq!(i.pointers.page.state, PointerState::default());
        i.hold_page(true);
        i.hold_page(true);
        i.cursor_moved(0, 20.0, 25.0);
        i.mouse_button(0, 1, true);
        assert_eq!(
            (
                i.pointers.page.state.x,
                i.pointers.page.state.y,
                i.pointers.page.state.down,
                i.pointers.page.state.area.as_str()
            ),
            (0.1, 0.75, true, "page")
        );
        i.hold_page(false);
        assert!(i.pointers.page.state.down);
        // The last hold let go: every pointer on it is released.
        i.hold_page(false);
        assert!(!i.pointers.page.state.down);
        i.cursor_moved(0, 200.0, 0.0);
        assert_eq!(i.pointers.page.state.x, 0.1);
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
            (i.pointers.output.state.click_x, i.pointers.output.state.click_y, i.pointers.output.state.area.as_str()),
            (0.5, 1.0, "output-window")
        );
        assert_eq!(i.pointers.page.state.presses, 0.0);
        // The other window's mouse is its own: no button there.
        i.cursor_moved(0, 100.0, 50.0);
        assert_eq!(
            (i.pointers.output.state.area.as_str(), i.pointers.output.state.buttons, i.pointers.output.state.down),
            ("main-output", 0.0, true)
        );
        assert_eq!(i.pointers.page.state.x, 0.5);
        // The Output Window closes: its press lets go; Main Output's window still hears.
        i.close_view(ow);
        assert!(i.pointers.output.state.down, "releaseAll('output-window') only lets the last area's go");
        i.cursor_moved(ow, 10.0, 10.0);
        i.mouse_button(ow, 1, false);
        i.cursor_moved(0, 100.0, 50.0);
        i.close_view(0);
        assert!(!i.pointers.output.state.down && !i.pointers.page.state.down);
        i.cursor_moved(0, 120.0, 50.0);
        assert_eq!(i.pointers.page.state.x, 0.5);
    }
}
