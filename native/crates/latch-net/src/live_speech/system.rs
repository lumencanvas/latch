//! The voice's thread, run by the half written for this system.

// (Its tests, against a server of their own, run on any Unix.)
#[cfg(any(target_os = "linux", all(test, unix)))]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod linux;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(any(test, windows))]
mod said;
#[cfg(any(target_os = "linux", all(test, unix)))]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod ssip;
#[cfg(windows)]
mod windows;

use super::Events;
use latch_core::net::SpeechOptions;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::Duration;

/// How long the thread waits to be asked for something before it looks at how the voice is doing.
#[cfg_attr(not(any(unix, windows)), allow(dead_code))]
const LOOK: Duration = Duration::from_millis(30);

/// What the voice is asked. Its thread ends when no one can ask any more, falling silent.
#[cfg_attr(not(any(target_os = "linux", target_os = "macos", windows)), allow(dead_code))]
enum Ask {
    /// Say this, cutting off what's being said.
    Speak(u64, String, SpeechOptions),
    Cancel,
}

type Run = fn(&Receiver<Ask>, &Events);

/// This system's half.
fn platform() -> Option<Run> {
    #[cfg(target_os = "linux")]
    return Some(linux::run);
    #[cfg(target_os = "macos")]
    return Some(mac::run);
    #[cfg(windows)]
    return Some(windows::run);
    #[allow(unreachable_code)]
    None
}

pub(super) struct Voice {
    asks: Sender<Ask>,
}

/// Whether there is a voice for this system: the node says so where there's none.
pub(super) fn supported() -> bool {
    platform().is_some()
}

impl Voice {
    pub fn start(events: Events) -> Option<Voice> {
        let run = platform()?;
        let (asks, asked) = channel();
        std::thread::Builder::new()
            .name("latch-speech".into())
            .spawn(move || run(&asked, &events))
            .expect("a thread for the system voice");
        Some(Voice { asks })
    }

    pub fn speak(&self, id: u64, text: &str, opts: &SpeechOptions) {
        let _ = self.asks.send(Ask::Speak(id, text.to_owned(), opts.clone()));
    }

    pub fn cancel(&self) {
        let _ = self.asks.send(Ask::Cancel);
    }
}

/// A setting of the Web Speech API's: 1 where it isn't a number, held to what the system takes.
fn setting(v: f64, min: f64, max: f64) -> f64 {
    if v.is_finite() { v.clamp(min, max) } else { 1.0 }
}

/// Whether a voice called `name` is the one asked for: Voice is any part of its name, in any case.
fn is_asked(name: &str, asked: &str) -> bool {
    name.to_lowercase().contains(&asked.trim().to_lowercase())
}
