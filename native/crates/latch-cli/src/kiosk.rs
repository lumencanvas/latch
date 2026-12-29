//! A kiosk's window (`latch play --kiosk`): what a visitor can't do in it, and the one way out.
//!
//! It fills one screen. Closing it, quitting and Escape do nothing; holding Ctrl+Shift+Q (⌘⇧Q on a
//! Mac) for two seconds ends the show, as leaves the desktop app's kiosk mode (`src/main/kiosk.ts`).
//! That's a clean end, exit code 0: a show that comes to any other end is one to start again.

use std::time::{Duration, Instant};
use winit::event_loop::ActiveEventLoop;
use winit::monitor::MonitorHandle;

/// How long the way out is held.
pub const HOLD: Duration = Duration::from_secs(2);

/// Ctrl+Shift+Q or ⌘⇧Q, held.
#[derive(Default)]
pub struct ExitChord {
    /// Shift, and Ctrl or ⌘, are down.
    modified: bool,
    since: Option<Instant>,
}

impl ExitChord {
    pub fn modifiers(&mut self, shift: bool, control: bool, command: bool) {
        self.modified = shift && (control || command);
        if !self.modified {
            self.since = None;
        }
    }

    /// A key pressed (again, while it's held) or let go.
    pub fn key(&mut self, key: &str, down: bool, now: Instant) {
        if !key.eq_ignore_ascii_case("q") {
            return;
        }
        self.since = if down && self.modified { self.since.or(Some(now)) } else { None };
    }

    /// The window lost the keyboard: it won't hear them let go.
    pub fn lost(&mut self) {
        *self = Self::default();
    }

    pub fn held(&self, now: Instant) -> bool {
        self.since.is_some_and(|t| now - t >= HOLD)
    }
}

/// `--display <x>,<y>`: a point of the desktop.
pub fn parse_point(text: &str) -> Option<[f64; 2]> {
    let (x, y) = text.split_once(',')?;
    let point = [x.trim().parse().ok()?, y.trim().parse().ok()?];
    point.iter().all(|v: &f64| v.is_finite()).then_some(point)
}

/// Whether a screen at `at`, `size` big, holds `point`.
fn holds(at: [f64; 2], size: [f64; 2], point: [f64; 2]) -> bool {
    (0..2).all(|i| point[i] >= at[i] && point[i] < at[i] + size[i])
}

/// The screen holding `point`, in the desktop's own units: a Mac's and Linux's are points, Windows'
/// are pixels. The primary one, if none does (it was unplugged) or none is given.
pub fn screen(event_loop: &ActiveEventLoop, point: Option<[f64; 2]>) -> Option<MonitorHandle> {
    let at = |m: &MonitorHandle| {
        let scale = if cfg!(windows) { 1.0 } else { m.scale_factor() };
        let (p, s) = (m.position(), m.size());
        ([f64::from(p.x) / scale, f64::from(p.y) / scale], [f64::from(s.width) / scale, f64::from(s.height) / scale])
    };
    let chosen = point.and_then(|point| {
        event_loop.available_monitors().find(|m| {
            let (at, size) = at(m);
            holds(at, size, point)
        })
    });
    chosen.or_else(|| event_loop.primary_monitor()).or_else(|| event_loop.available_monitors().next())
}

/// Fills `window`'s screen. On a Mac that's no Space of its own (a visitor could swipe away from
/// it), and while it's in front the Dock, the menu bar, ⌘Tab, Force Quit and the power key's panel
/// are off, as Electron's kiosk has them.
#[cfg(target_os = "macos")]
pub fn fill(window: &winit::window::Window) {
    use objc2_app_kit::{NSApplication, NSApplicationPresentationOptions as O};
    use winit::platform::macos::WindowExtMacOS;
    window.set_simple_fullscreen(true);
    if let Some(main) = objc2::MainThreadMarker::new() {
        NSApplication::sharedApplication(main).setPresentationOptions(
            O::HideDock
                | O::HideMenuBar
                | O::DisableAppleMenu
                | O::DisableProcessSwitching
                | O::DisableForceQuit
                | O::DisableSessionTermination
                | O::DisableHideApplication,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_way_out_is_the_chord_held_for_two_seconds() {
        let t = Instant::now();
        let after = |ms| t + Duration::from_millis(ms);
        let mut c = ExitChord::default();
        c.key("Q", true, t);
        assert!(!c.held(after(3000)), "Q alone");
        c.modifiers(true, false, true);
        c.key("Q", true, t);
        c.key("Q", true, after(1500)); // the key repeating
        assert!(!c.held(after(1999)) && c.held(after(2000)));
        // Let go early, of any of them, or the keyboard lost.
        c.key("q", false, after(500));
        assert!(!c.held(after(3000)));
        c.key("q", true, t);
        c.modifiers(true, false, false);
        assert!(!c.held(after(3000)));
        c.modifiers(true, true, false);
        c.key("q", true, t);
        c.lost();
        assert!(!c.held(after(3000)));
        // Another key alongside doesn't stop it.
        c.modifiers(true, true, false);
        c.key("q", true, t);
        c.key("a", true, after(100));
        assert!(c.held(after(2000)));
    }

    #[test]
    fn a_screen_is_named_by_a_point_on_it() {
        assert_eq!(parse_point("1920,0"), Some([1920.0, 0.0]));
        assert_eq!(parse_point(" -640.5, 12 "), Some([-640.5, 12.0]));
        for bad in ["1920", "a,b", "NaN,0", ""] {
            assert_eq!(parse_point(bad), None);
        }
        let right = ([1920.0, 0.0], [1280.0, 800.0]);
        assert!(holds(right.0, right.1, [1920.0, 0.0]) && holds(right.0, right.1, [2560.0, 400.0]));
        assert!(!holds(right.0, right.1, [1919.0, 0.0]) && !holds(right.0, right.1, [3200.0, 0.0]));
    }
}
