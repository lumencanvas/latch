//! `latch run --window`: a Main Output shown in a window (winit), on the wall clock.
//!
//! The renderer is made for the window before the flow starts, so its device can draw into it;
//! the chosen Main Output's surface ([`latch_core::net::Net::output_surface`]) is presented each
//! frame, letterboxed as the app's output window draws it. Frames run on the window's event loop:
//! between frames it waits a millisecond at a time and hands what arrived to the flow, as the
//! plain loop does.
//!
//! The window's pointer and keys are the flow's (Mouse & Touch, Key Input, `iMouse`, handles
//! dragged in edit mode): its events go to [`latch_core::input::HostInput`], which reads them as
//! a browser page with Main Output's fullscreen view would get them.

use crate::{Prepared, RunArgs, finish, prepare, step};
use latch_core::flow::Flow;
use latch_core::input::{HostInput, KeyEvent, SharedInput, TouchPhase};
use latch_gfx::gpu::Renderer;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::{Duration, Instant};
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::{ElementState, MouseButton, MouseScrollDelta, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::keyboard::{Key, NamedKey};
use winit::window::{Fullscreen, Window, WindowId};

/// The output shown: the node named, else the flow's first Main Output.
fn shown_output(flow: &Flow, named: &str) -> Result<String, String> {
    if !named.is_empty() {
        return match flow.nodes.iter().find(|n| n.id == named) {
            Some(n) if n.ty == "main-output" => Ok(named.to_owned()),
            Some(n) => Err(format!("--window: {named} is a {}, not a Main Output", n.ty)),
            None => Err(format!("--window: no node {named} in the flow")),
        };
    }
    flow.nodes
        .iter()
        .find(|n| n.ty == "main-output")
        .map(|n| n.id.clone())
        .ok_or_else(|| "--window: the flow has no Main Output to show".into())
}

struct App<'a> {
    flow: &'a Flow,
    subflows: &'a [Flow],
    args: &'a RunArgs,
    output: String,
    /// The window and the running flow, once the event loop is up.
    running: Option<(Arc<Window>, Prepared)>,
    input: SharedInput,
    began: Instant,
    k: u64,
    result: Result<(), String>,
}

impl App<'_> {
    fn stop(&mut self, event_loop: &ActiveEventLoop) {
        if let Some((_, mut p)) = self.running.take()
            && let Err(e) = finish(&mut p, self.args, self.began)
        {
            self.result = Err(e);
        }
        event_loop.exit();
    }
}

impl ApplicationHandler for App<'_> {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.running.is_some() {
            return;
        }
        let mut attrs = Window::default_attributes()
            .with_title(format!("LATCH · {}", self.flow.name))
            .with_inner_size(LogicalSize::new(960.0, 540.0));
        if self.args.fullscreen {
            attrs = attrs.with_fullscreen(Some(Fullscreen::Borderless(None)));
        }
        let window = match event_loop.create_window(attrs) {
            Ok(w) => Arc::new(w),
            Err(e) => {
                self.result = Err(format!("couldn't open a window: {e}"));
                event_loop.exit();
                return;
            }
        };
        let mut renderer = Renderer::default().with_input(self.input.clone());
        let w = window.clone();
        renderer.attach(window.clone(), &self.output, move || {
            let s = w.inner_size();
            (s.width, s.height)
        });
        match prepare(self.flow, self.subflows, self.args, Some(Box::new(renderer)), Some(self.input.clone())) {
            Ok(mut p) => {
                p.engine.start(0.0);
                self.began = Instant::now();
                self.running = Some((window, p));
            }
            Err(e) => {
                self.result = Err(e);
                event_loop.exit();
            }
        }
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _id: WindowId, event: WindowEvent) {
        // A resize is read by the renderer as it presents.
        if event == WindowEvent::CloseRequested {
            self.stop(event_loop);
            return;
        }
        let scale = self.running.as_ref().map_or(1.0, |(w, _)| w.scale_factor());
        let mut input = self.input.lock().unwrap_or_else(|e| e.into_inner());
        match event {
            WindowEvent::CursorMoved { position, .. } => input.cursor_moved(position.x, position.y),
            WindowEvent::CursorLeft { .. } => input.cursor_left(),
            WindowEvent::MouseInput { state, button, .. } => {
                if let Some(bit) = button_bit(button) {
                    input.mouse_button(bit, state == ElementState::Pressed);
                }
            }
            // winit's up is positive, a browser's down; pixels are the window's, a browser's CSS.
            WindowEvent::MouseWheel { delta, .. } => match delta {
                MouseScrollDelta::LineDelta(_, y) => input.wheel(-f64::from(y), 1),
                MouseScrollDelta::PixelDelta(p) => input.wheel(-p.y / scale, 0),
            },
            WindowEvent::Touch(t) => {
                let phase = match t.phase {
                    winit::event::TouchPhase::Started => TouchPhase::Started,
                    winit::event::TouchPhase::Moved => TouchPhase::Moved,
                    winit::event::TouchPhase::Ended => TouchPhase::Ended,
                    winit::event::TouchPhase::Cancelled => TouchPhase::Cancelled,
                };
                input.touch(t.id, phase, t.location.x, t.location.y, t.force.map(|f| f.normalized()));
            }
            // Keys already held when the window takes focus, and those let go as it loses it,
            // come synthetic: a browser sends neither (it sends `blur`).
            WindowEvent::KeyboardInput { event, is_synthetic: false, .. } => {
                let key = key_name(&event.logical_key);
                input.push_key(match event.state {
                    ElementState::Pressed => KeyEvent::Down(key),
                    ElementState::Released => KeyEvent::Up(key),
                });
            }
            WindowEvent::Focused(false) => input.push_key(KeyEvent::Blur),
            _ => {}
        }
    }

    fn about_to_wait(&mut self, event_loop: &ActiveEventLoop) {
        let Some((_, p)) = self.running.as_mut() else { return };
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
    let output = shown_output(flow, args.window.as_deref().unwrap_or(""))?;
    let event_loop = EventLoop::new().map_err(|e| format!("couldn't start the window system: {e}"))?;
    let mut app = App {
        flow,
        subflows,
        args,
        output,
        running: None,
        input: Arc::new(std::sync::Mutex::new(HostInput::default())),
        began: Instant::now(),
        k: 0,
        result: Ok(()),
    };
    event_loop.run_app(&mut app).map_err(|e| format!("the window stopped: {e}"))?;
    app.result.map(|()| ExitCode::SUCCESS)
}
