//! `latch play`, and `latch run --window`: outputs shown in windows (winit), on the wall clock.
//!
//! The renderer is made for the windows before the flow starts, so its device can draw into them;
//! each shown output's surface ([`latch_core::net::Net::output_surface`]) is presented each frame,
//! letterboxed as the app's output window draws it. Frames run on the event loop: between frames
//! it waits a millisecond at a time and hands what arrived to the flow, as the plain loop does.
//!
//! The first Main Output's window is the editor's page with its fullscreen view: its keys reach
//! Key Input, the page pointer is its, and Escape leaves fullscreen, letting go of what the view
//! held, unheard by Key Input (the view's own capture listener). An Output Window's is the popup
//! its Open button makes (any further Main Output's, its Pop out button's): it opens where its
//! controls say, the cursor hides at rest, and closing it closes only it (its node's `open` goes
//! false). Opened fullscreen, it stays so, as the desktop app's window does; opened in a window,
//! F or a double-click toggles fullscreen and Escape leaves it. Every window's mouse and fingers
//! drive the one output pointer (Mouse & Touch, `iMouse`, handles dragged in edit mode), read by
//! [`latch_core::window_host::WindowHost`] as the browser would deliver them.
//!
//! Known differences from the app: windows named open at the start, not on a click; screens are
//! placed by their whole area, not the part free of menu bars; no "press F" hint; a press before the
//! mouse first moves in a window isn't heard (winit doesn't say where the mouse is until it moves);
//! a pen is a mouse (winit has no pens).
//!
//! Who knows what: this module turns winit's events into the host's state and places windows;
//! the host's state ([`latch_core::window_host`]) is what the flow reads, through `LiveNet`; the
//! renderer only draws, learning each window's state through a [`WindowSlot`]. winit is never
//! called with the host's state locked (a call can deliver an event, which would lock it again).

use crate::{Prepared, RunArgs, begin, finish, icon, kiosk, prepare, step, stopping};
use latch_core::flow::Flow;
use latch_core::input::KeyEvent;
use latch_core::window_host::{MAIN_OUTPUT_AREA, OUTPUT_WINDOW_AREA, SharedWindowHost, TouchPhase, WindowHost};
use latch_gfx::gpu::{Renderer, WindowSlot, WindowState};
use latch_net::awake::Awake;
use latch_value::Value;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use winit::application::ApplicationHandler;
use winit::dpi::{LogicalSize, PhysicalPosition, PhysicalSize};
use winit::event::{ElementState, MouseButton, MouseScrollDelta, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{Key, NamedKey};
use winit::monitor::MonitorHandle;
use winit::window::{Fullscreen, Window, WindowId};

/// An output to show, and how.
#[derive(Debug, Clone, PartialEq)]
enum Want {
    /// The first Main Output named: the editor's page, with its fullscreen view.
    Main(String),
    /// An Output Window, opened as its controls say (`open` in its node file), or a further Main
    /// Output popped out (`openOutputWindow(id)`: in a window, here).
    Popup { id: String, other_screen: bool, fullscreen: bool, awake: bool },
}

impl Want {
    fn id(&self) -> &str {
        match self {
            Want::Main(id) | Want::Popup { id, .. } => id,
        }
    }
}

/// The outputs shown: the nodes named, else the flow's first Main Output.
fn wanted(flow: &Flow, named: &[String]) -> Result<Vec<Want>, String> {
    if named.is_empty() {
        return flow
            .nodes
            .iter()
            .find(|n| n.ty == "main-output")
            .map(|n| vec![Want::Main(n.id.clone())])
            .ok_or_else(|| "--window: the flow has no Main Output to show".into());
    }
    // The app shows one Main Output fullscreen at a time; another pops out.
    let mut page = false;
    named
        .iter()
        .map(|id| match flow.nodes.iter().find(|n| &n.id == id) {
            Some(n) if n.ty == "main-output" && !std::mem::replace(&mut page, true) => Ok(Want::Main(id.clone())),
            Some(n) if n.ty == "main-output" => {
                Ok(Want::Popup { id: id.clone(), other_screen: false, fullscreen: false, awake: false })
            }
            Some(n) if n.ty == "output-window" => Ok(Want::Popup {
                id: id.clone(),
                // `controls.display === 'other'`, `controls.fullscreen !== false`.
                other_screen: matches!(n.controls.get("display"), Some(Value::Str(s)) if s.as_str() == "other"),
                fullscreen: !matches!(n.controls.get("fullscreen"), Some(Value::Bool(false))),
                awake: !matches!(n.controls.get("keepAwake"), Some(Value::Bool(false))),
            }),
            Some(n) => Err(format!("--window: {id} is a {}, not a Main Output or an Output Window", n.ty)),
            None => Err(format!("--window: no node {id} in the flow")),
        })
        .collect()
}

/// A window as the renderer sees it: its size from winit; whether it's closed or hidden, from the
/// host's state; where the picture landed, back to its pointer view.
struct Slot {
    window: Arc<Window>,
    view: usize,
    host: SharedWindowHost,
}

impl WindowSlot for Slot {
    fn state(&self) -> WindowState {
        let (closed, hidden) = {
            let host = self.host.lock().unwrap_or_else(|e| e.into_inner());
            (host.is_closed(self.view), host.is_hidden(self.view))
        };
        match (closed, hidden) {
            (true, _) => WindowState::Closed,
            (false, true) => WindowState::Hidden,
            (false, false) => {
                let s = self.window.inner_size();
                WindowState::Open(s.width, s.height)
            }
        }
    }

    fn drawn(&self, [x, y, w, h]: [u32; 4], (ww, wh): (u32, u32)) {
        let rect = [x, y, w, h].map(f64::from);
        self.host.lock().unwrap_or_else(|e| e.into_inner()).drawn(self.view, rect, [f64::from(ww), f64::from(wh)]);
    }
}

/// What an event asks of its window once the host's state is let go.
enum Then {
    Nothing,
    ToggleFullscreen,
    LeaveFullscreen,
    ShowCursor,
}

/// Two clicks this close in time and place are a double-click (Windows' defaults; a browser asks
/// the system).
const DOUBLE_CLICK: Duration = Duration::from_millis(500);
const DOUBLE_CLICK_SLOP: f64 = 4.0;

/// CSS pixels a browser counts for a wheel's line (`deltaMode` 0, as Chrome sends): a Mac
/// reports lines (`kScrollbarPixelsPerCocoaTick`, 40); elsewhere winit's line is a notch, which
/// Chrome counts as 100. Mouse & Touch's `wheel` then moves 1 a notch, as in the app.
#[cfg(target_os = "macos")]
const PX_PER_LINE: f64 = 40.0;
#[cfg(not(target_os = "macos"))]
const PX_PER_LINE: f64 = 100.0;
/// Shift turns a mouse wheel sideways (`deltaX`): Chrome does it on Windows and Linux, a Mac's
/// system before winit hears it.
const SHIFT_TURNS_WHEEL: bool = cfg!(not(target_os = "macos"));

/// A window on screen.
struct Shown {
    window: Arc<Window>,
    want: Want,
    /// Its pointer view in the host's state.
    view: usize,
    /// Opened fullscreen: the desktop app's window-level fullscreen, which F, a double-click and
    /// Escape don't undo (they toggle the page's own fullscreen inside it). A kiosk's window too.
    pinned: bool,
    /// For an Output Window: where the mouse is, when it last moved (the cursor hides after 2 s),
    /// and its left clicks.
    cursor: Option<[f64; 2]>,
    moved: Instant,
    idle: bool,
    clicks: Clicks,
    /// The display, held awake while the window is open: a kiosk's, and an Output Window's Keep
    /// Screen Awake. (Main Output's is its node's.)
    _awake: Option<Awake>,
}

/// Left clicks in a row (`MouseEvent.detail`), with the last press's time and place.
#[derive(Default)]
struct Clicks {
    count: u32,
    pressed: Option<(Instant, [f64; 2])>,
}

impl Clicks {
    /// The left button pressed or let go at `at` (pixels; `slop` is [`DOUBLE_CLICK_SLOP`] in
    /// them): whether that's a `dblclick`, the second click's release, its press within
    /// [`DOUBLE_CLICK`] and the slop of the one before (a third or fourth quick click makes none).
    fn click(&mut self, pressed: bool, at: Option<[f64; 2]>, now: Instant, slop: f64) -> bool {
        if !pressed {
            return self.count == 2;
        }
        let again = match (self.pressed, at) {
            (Some((t, [px, py])), Some([x, y])) => {
                now - t < DOUBLE_CLICK && (x - px).abs() <= slop && (y - py).abs() <= slop
            }
            _ => false,
        };
        self.count = if again { self.count + 1 } else { 1 };
        self.pressed = at.map(|c| (now, c));
        false
    }
}

impl Shown {
    fn page(&self) -> bool {
        matches!(self.want, Want::Main(_))
    }

    fn toggle_fullscreen(&self) {
        let w = &self.window;
        if self.pinned {
            return;
        }
        w.set_fullscreen(if w.fullscreen().is_some() {
            None
        } else {
            Some(Fullscreen::Borderless(w.current_monitor()))
        });
    }

    fn leave_fullscreen(&self) {
        if !self.pinned && self.window.fullscreen().is_some() {
            self.window.set_fullscreen(None);
        }
    }
}

struct App<'a> {
    flow: &'a Flow,
    subflows: &'a [Flow],
    args: &'a RunArgs,
    wants: Vec<Want>,
    shown: Vec<Shown>,
    /// The running flow, once the event loop is up.
    running: Option<Prepared>,
    host: SharedWindowHost,
    /// Shift is held (it turns a mouse wheel sideways).
    shift: bool,
    /// A kiosk's way out.
    way_out: kiosk::ExitChord,
    began: Instant,
    k: u64,
    result: Result<(), String>,
}

impl App<'_> {
    fn stop(&mut self, event_loop: &ActiveEventLoop) {
        if let Some(mut p) = self.running.take()
            && let Err(e) = finish(&mut p, self.args, self.began)
        {
            self.result = Err(e);
        }
        event_loop.exit();
    }

    /// The screen the editor would be on: the page's, else the primary.
    fn here(&self, event_loop: &ActiveEventLoop) -> Option<MonitorHandle> {
        self.shown
            .iter()
            .find(|s| s.page())
            .and_then(|s| s.window.current_monitor())
            .or_else(|| event_loop.primary_monitor())
            .or_else(|| event_loop.available_monitors().next())
    }

    /// A window for `want`, placed as the app places it.
    fn open(&self, event_loop: &ActiveEventLoop, want: &Want) -> Result<Window, String> {
        let attrs = icon::on(Window::default_attributes().with_inner_size(LogicalSize::new(960.0, 540.0)));
        let attrs = match want {
            Want::Main(_) => {
                let attrs = attrs.with_title(format!("LATCH · {}", self.flow.name));
                let screen = self.args.fullscreen.then(|| kiosk::screen(event_loop, self.args.display)).flatten();
                match screen {
                    // A Mac's kiosk fills the screen its window opens on (`kiosk::fill`).
                    Some(m) if self.args.kiosk && cfg!(target_os = "macos") => attrs.with_position(m.position()),
                    Some(m) => attrs.with_fullscreen(Some(Fullscreen::Borderless(Some(m)))),
                    None => attrs,
                }
            }
            Want::Popup { id, other_screen, fullscreen, .. } => {
                let here = self.here(event_loop);
                // Another screen: the first that isn't the editor's (`screens.others[0]`).
                let other = if *other_screen {
                    let other = event_loop.available_monitors().find(|m| Some(m) != here.as_ref());
                    if other.is_none() {
                        eprintln!("latch: {id}: only one screen found: opened it here");
                    }
                    other
                } else {
                    None
                };
                let attrs = attrs.with_title("LATCH Output");
                match (other, fullscreen) {
                    // Fullscreen on its screen, else the editor's (`getDisplayMatching`).
                    (other, true) => attrs.with_fullscreen(Some(Fullscreen::Borderless(other.or(here)))),
                    // `windowFeatures`: 60 % of the other screen, in its middle.
                    (Some(m), false) => {
                        let (at, size) = (m.position(), m.size());
                        let w = (f64::from(size.width) * 0.6).round() as u32;
                        let h = (f64::from(size.height) * 0.6).round() as u32;
                        attrs.with_inner_size(PhysicalSize::new(w, h)).with_position(PhysicalPosition::new(
                            at.x + ((size.width - w) / 2) as i32,
                            at.y + ((size.height - h) / 2) as i32,
                        ))
                    }
                    // 960 × 540 where the window system puts it.
                    (None, false) => attrs,
                }
            }
        };
        event_loop.create_window(attrs).map_err(|e| format!("couldn't open a window: {e}"))
    }
}

impl ApplicationHandler for App<'_> {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.running.is_some() || !self.shown.is_empty() {
            return;
        }
        let mut renderer = Renderer::default();
        renderer.three_programs(crate::three_programs(true));
        // The page first: popups place themselves by its screen.
        let mut wants = self.wants.clone();
        wants.sort_by_key(|w| !matches!(w, Want::Main(_)));
        for want in wants {
            let window = match self.open(event_loop, &want) {
                Ok(w) => Arc::new(w),
                Err(e) => {
                    self.result = Err(e);
                    event_loop.exit();
                    return;
                }
            };
            let view = {
                let mut host = self.host.lock().unwrap_or_else(|e| e.into_inner());
                match &want {
                    Want::Main(_) => host.add_view(MAIN_OUTPUT_AREA, true),
                    Want::Popup { id, .. } => {
                        host.output_window_opened(id);
                        host.add_view(OUTPUT_WINDOW_AREA, false)
                    }
                }
            };
            let slot = Slot { window: window.clone(), view, host: self.host.clone() };
            renderer.attach(window.clone(), want.id(), slot);
            #[cfg(target_os = "macos")]
            if self.args.kiosk && matches!(want, Want::Main(_)) {
                kiosk::fill(&window);
            }
            let pinned = self.args.kiosk || matches!(want, Want::Popup { fullscreen: true, .. });
            let awake = self.args.kiosk || matches!(want, Want::Popup { awake: true, .. });
            self.shown.push(Shown {
                window,
                want,
                view,
                pinned,
                cursor: None,
                moved: Instant::now(),
                idle: false,
                clicks: Clicks::default(),
                _awake: awake.then(Awake::hold),
            });
        }
        match prepare(self.flow, self.subflows, self.args, Some(Box::new(renderer)), Some(self.host.clone())) {
            Ok(mut p) => {
                self.began = begin(&mut p, self.flow);
                self.running = Some(p);
            }
            Err(e) => {
                self.result = Err(e);
                event_loop.exit();
            }
        }
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, id: WindowId, event: WindowEvent) {
        let Some(at) = self.shown.iter().position(|s| s.window.id() == id) else { return };
        // A resize is read by the renderer as it presents.
        if event == WindowEvent::CloseRequested {
            if self.args.kiosk {
                return;
            }
            // Main Output's window, or the last: the run ends. An Output Window closes alone
            // (`closeEntry`): the renderer lets its surface go at its next frame.
            if self.shown[at].page() || self.shown.len() == 1 {
                self.stop(event_loop);
                return;
            }
            let s = self.shown.remove(at);
            {
                let mut host = self.host.lock().unwrap_or_else(|e| e.into_inner());
                host.close_view(s.view);
                host.output_window_closed(s.want.id());
            }
            s.window.set_visible(false);
            return;
        }
        let scale = self.shown[at].window.scale_factor();
        let (n, page) = (self.shown[at].view, self.shown[at].page());
        let mut host = self.host.lock().unwrap_or_else(|e| e.into_inner());
        let then = match event {
            WindowEvent::CursorMoved { position, .. } => {
                host.cursor_moved(n, position.x, position.y);
                let s = &mut self.shown[at];
                s.cursor = Some([position.x, position.y]);
                s.moved = Instant::now();
                if std::mem::take(&mut s.idle) { Then::ShowCursor } else { Then::Nothing }
            }
            WindowEvent::CursorLeft { .. } => {
                host.cursor_left(n);
                Then::Nothing
            }
            WindowEvent::MouseInput { state, button, .. } => {
                if let Some(bit) = button_bit(button) {
                    host.mouse_button(n, bit, state == ElementState::Pressed);
                }
                // An Output Window's double-click toggles fullscreen.
                let s = &mut self.shown[at];
                let pressed = state == ElementState::Pressed;
                if !page
                    && button == MouseButton::Left
                    && s.clicks.click(pressed, s.cursor, Instant::now(), DOUBLE_CLICK_SLOP * scale)
                {
                    Then::ToggleFullscreen
                } else {
                    Then::Nothing
                }
            }
            WindowEvent::ModifiersChanged(m) => {
                let m = m.state();
                self.shift = m.shift_key();
                self.way_out.modifiers(m.shift_key(), m.control_key(), m.super_key());
                Then::Nothing
            }
            // winit's up is positive, a browser's down; pixels are the window's, a browser's CSS.
            WindowEvent::MouseWheel { delta, .. } => {
                match delta {
                    MouseScrollDelta::LineDelta(_, y) => {
                        let y = if SHIFT_TURNS_WHEEL && self.shift { 0.0 } else { f64::from(y) };
                        host.wheel(n, -y * PX_PER_LINE, 0);
                    }
                    MouseScrollDelta::PixelDelta(p) => host.wheel(n, -p.y / scale, 0),
                }
                Then::Nothing
            }
            WindowEvent::Touch(t) => {
                let phase = match t.phase {
                    winit::event::TouchPhase::Started => TouchPhase::Started,
                    winit::event::TouchPhase::Moved => TouchPhase::Moved,
                    winit::event::TouchPhase::Ended => TouchPhase::Ended,
                    winit::event::TouchPhase::Cancelled => TouchPhase::Cancelled,
                };
                host.touch(n, t.id, phase, t.location.x, t.location.y, t.force.map(|f| f.normalized()));
                Then::Nothing
            }
            // Keys already held when a window takes focus, and those let go as it loses it, come
            // synthetic: a browser sends neither (it sends `blur`).
            WindowEvent::KeyboardInput { event, is_synthetic: false, .. } => {
                let key = key_name(&event.logical_key);
                let down = event.state == ElementState::Pressed;
                self.way_out.key(&key, down, Instant::now());
                if self.args.kiosk && key == "Escape" {
                    // Nothing to leave, and the flow doesn't hear it, as in the app's kiosk mode.
                    Then::Nothing
                } else if page && down && key == "Escape" {
                    // The fullscreen view's: it closes (lets go of the output pointer), and the
                    // page's Key Input never hears the press (its release, yes).
                    host.release_view(n);
                    Then::LeaveFullscreen
                } else if page {
                    host.push_key(if down { KeyEvent::Down(key) } else { KeyEvent::Up(key) });
                    Then::Nothing
                } else if down && (key == "f" || key == "F") {
                    // The popup's own keys: F toggles fullscreen, Escape leaves it; Key Input (the
                    // editor's) hears none of them.
                    Then::ToggleFullscreen
                } else if down && key == "Escape" {
                    Then::LeaveFullscreen
                } else {
                    Then::Nothing
                }
            }
            WindowEvent::Focused(false) if page => {
                self.way_out.lost();
                host.push_key(KeyEvent::Blur);
                Then::Nothing
            }
            WindowEvent::Occluded(hidden) => {
                host.set_hidden(n, hidden);
                Then::Nothing
            }
            _ => Then::Nothing,
        };
        drop(host);
        let s = &self.shown[at];
        match then {
            Then::Nothing => {}
            Then::ToggleFullscreen => s.toggle_fullscreen(),
            Then::LeaveFullscreen => s.leave_fullscreen(),
            Then::ShowCursor => s.window.set_cursor_visible(true),
        }
    }

    fn about_to_wait(&mut self, event_loop: &ActiveEventLoop) {
        if stopping() || (self.args.kiosk && self.way_out.held(Instant::now())) {
            self.stop(event_loop);
            return;
        }
        // An Output Window's cursor hides after resting 2 s, and a kiosk's.
        for s in self.shown.iter_mut().filter(|s| (!s.page() || self.args.kiosk) && !s.idle) {
            if s.moved.elapsed() > Duration::from_secs(2) {
                s.idle = true;
                s.window.set_cursor_visible(false);
            }
        }
        let Some(p) = self.running.as_mut() else { return };
        let period = Duration::from_secs_f64(1.0 / self.args.fps);
        let due = self.began + period.mul_f64((self.k + 1) as f64);
        let now = Instant::now();
        if now < due {
            p.engine.between_frames(self.began.elapsed().as_secs_f64() * 1000.0);
            event_loop.set_control_flow(ControlFlow::WaitUntil(due.min(now + Duration::from_millis(1))));
            return;
        }
        self.k += 1;
        let now_ms = self.began.elapsed().as_secs_f64() * 1000.0;
        let alive = step(p, self.k, now_ms, &mut std::io::stdout().lock());
        if !alive || (self.args.frames != 0 && self.k >= self.args.frames) {
            self.stop(event_loop);
            return;
        }
        event_loop.set_control_flow(ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(1)));
    }
}

/// A mouse button's bit in `PointerEvent.buttons`.
fn button_bit(b: MouseButton) -> Option<u32> {
    match b {
        MouseButton::Left => Some(1),
        MouseButton::Right => Some(2),
        MouseButton::Middle => Some(4),
        MouseButton::Back => Some(8),
        MouseButton::Forward => Some(16),
        MouseButton::Other(_) => None,
    }
}

/// `KeyboardEvent.key` for a key: winit names keys as the W3C list does, but for two.
fn key_name(key: &Key) -> String {
    match key {
        Key::Character(c) => c.to_string(),
        Key::Named(NamedKey::Space) => " ".into(),
        // The ⌘ / Windows key: `Meta` in a browser.
        Key::Named(NamedKey::Super) => "Meta".into(),
        Key::Named(n) => format!("{n:?}"),
        Key::Dead(_) => "Dead".into(),
        Key::Unidentified(_) => "Unidentified".into(),
    }
}

pub fn run(flow: &Flow, subflows: &[Flow], args: &RunArgs) -> Result<ExitCode, String> {
    let wants = wanted(flow, args.window.as_deref().unwrap_or_default())?;
    let mut events = EventLoop::builder();
    // The menu winit makes on a Mac has Quit (⌘Q) in it.
    #[cfg(target_os = "macos")]
    winit::platform::macos::EventLoopBuilderExtMacOS::with_default_menu(&mut events, !args.kiosk);
    let event_loop = events.build().map_err(|e| format!("couldn't start the window system: {e}"))?;
    let mut app = App {
        flow,
        subflows,
        args,
        wants,
        shown: Vec::new(),
        running: None,
        host: Arc::new(Mutex::new(WindowHost::default())),
        shift: false,
        way_out: kiosk::ExitChord::default(),
        began: Instant::now(),
        k: 0,
        result: Ok(()),
    };
    event_loop.run_app(&mut app).map_err(|e| format!("the window stopped: {e}"))?;
    app.result.map(|()| ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::flow::FlowNode;

    fn node(id: &str, ty: &str, controls: &[(&str, Value)]) -> FlowNode {
        FlowNode {
            id: id.into(),
            ty: ty.into(),
            version: 1,
            controls: controls.iter().map(|(k, v)| ((*k).to_owned(), v.clone())).collect(),
            label: None,
            y: 0.0,
        }
    }

    #[test]
    fn outputs_are_the_ones_named_else_the_first_main_output() {
        let flow = Flow {
            id: "f".into(),
            name: "f".into(),
            is_subflow: false,
            inputs: Vec::new(),
            outputs: Vec::new(),
            nodes: vec![
                node("ow", "output-window", &[]),
                node(
                    "ow2",
                    "output-window",
                    &[
                        ("display", Value::Str("other".into())),
                        ("fullscreen", Value::Bool(false)),
                        ("keepAwake", Value::Bool(false)),
                    ],
                ),
                node("mo", "main-output", &[]),
                node("mo2", "main-output", &[]),
                node("sh", "shader", &[]),
            ],
            edges: Vec::new(),
            dropped_edges: Vec::new(),
            scenes: Vec::new(),
        };
        let names = |ids: &[&str]| ids.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(wanted(&flow, &[]), Ok(vec![Want::Main("mo".into())]));
        // An unset Fullscreen is on, as `controls.fullscreen !== false` reads it.
        assert_eq!(
            wanted(&flow, &names(&["ow", "ow2", "mo"])),
            Ok(vec![
                Want::Popup { id: "ow".into(), other_screen: false, fullscreen: true, awake: true },
                Want::Popup { id: "ow2".into(), other_screen: true, fullscreen: false, awake: false },
                Want::Main("mo".into()),
            ])
        );
        // One Main Output is the page; another pops out, in a window.
        assert_eq!(
            wanted(&flow, &names(&["mo2", "mo"])),
            Ok(vec![
                Want::Main("mo2".into()),
                Want::Popup { id: "mo".into(), other_screen: false, fullscreen: false, awake: false },
            ])
        );
        assert!(wanted(&flow, &names(&["sh"])).unwrap_err().contains("is a shader"));
        assert!(wanted(&flow, &names(&["nope"])).unwrap_err().contains("no node nope"));
        let none = Flow { nodes: vec![node("ow", "output-window", &[])], ..flow };
        assert!(wanted(&none, &[]).is_err());
    }

    #[test]
    fn a_double_click_is_the_second_quick_near_click_s_release() {
        // Each run from no clicks: presses and releases at a place, so many ms in.
        let run = |steps: &[(bool, [f64; 2], u64)]| {
            let (t, mut c) = (Instant::now(), Clicks::default());
            steps
                .iter()
                .map(|&(down, at, ms)| c.click(down, Some(at), t + Duration::from_millis(ms), 4.0))
                .collect::<Vec<_>>()
        };
        let (p, near, far) = ([100.0, 100.0], [104.0, 96.0], [105.0, 100.0]);
        // Two quick clicks: the second release; a third and fourth make none.
        assert_eq!(
            run(&[(true, p, 0), (false, p, 50), (true, p, 200), (false, p, 250), (true, p, 400), (false, p, 450)]),
            [false, false, false, true, false, false]
        );
        // Too slow, or too far: two first clicks. Within the slop, a double.
        assert_eq!(run(&[(true, p, 0), (false, p, 10), (true, p, 510), (false, p, 520)]), [false; 4]);
        assert_eq!(run(&[(true, p, 0), (false, p, 10), (true, far, 100), (false, far, 110)]), [false; 4]);
        assert_eq!(
            run(&[(true, p, 0), (false, p, 10), (true, near, 100), (false, near, 110)]),
            [false, false, false, true]
        );
        // No place known (the mouse never moved): never a double.
        let (t, mut c) = (Instant::now(), Clicks::default());
        assert!(!(0..4).any(|i| c.click(i % 2 == 0, None, t + Duration::from_millis(i * 10), 4.0)));
    }

    #[test]
    fn keys_read_as_keyboard_event_key() {
        let keys = [
            (Key::Character("a".into()), "a"),
            (Key::Character("A".into()), "A"),
            (Key::Named(NamedKey::Space), " "),
            (Key::Named(NamedKey::Super), "Meta"),
            (Key::Named(NamedKey::ArrowLeft), "ArrowLeft"),
            (Key::Named(NamedKey::Shift), "Shift"),
            (Key::Named(NamedKey::Escape), "Escape"),
            (Key::Dead(None), "Dead"),
        ];
        for (k, want) in keys {
            assert_eq!(key_name(&k), want);
        }
        assert_eq!(
            [MouseButton::Left, MouseButton::Right, MouseButton::Middle, MouseButton::Other(9)].map(button_bit),
            [Some(1), Some(2), Some(4), None]
        );
    }
}
