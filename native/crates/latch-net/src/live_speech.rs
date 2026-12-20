//! The system voice for Text to Speech (the `speech` feature): AVSpeechSynthesizer on macOS, on a
//! thread of its own, as `speechSynthesis` is the page's. It reports an utterance's start (at the
//! frame it was asked in) and its end (when the synthesizer stops speaking), polled; no word
//! boundaries, so the node estimates Spoken from the time, as it does for Chrome's network voices.
//! Speaking needs no permission. Elsewhere there's no voice, and the node says so.

use latch_core::net::{SpeechEvent, SpeechOptions};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Default)]
pub(crate) struct Speech {
    /// The voice's thread, started with the first utterance.
    voice: Option<imp::Voice>,
    next: u64,
    /// The frame's `performance.now()`: when an utterance asked for now starts.
    pub(crate) now_ms: f64,
    events: Arc<Mutex<HashMap<u64, Vec<SpeechEvent>>>>,
}

impl Speech {
    pub(crate) fn supported(&self) -> bool {
        imp::SUPPORTED
    }

    pub(crate) fn speak(&mut self, text: &str, opts: &SpeechOptions) -> Option<u64> {
        if !imp::SUPPORTED || text.is_empty() {
            return None;
        }
        self.next += 1;
        let id = self.next;
        self.lock().insert(id, vec![SpeechEvent::Start(self.now_ms)]);
        let events = Arc::clone(&self.events);
        self.voice.get_or_insert_with(|| imp::Voice::start(events)).speak(id, text, opts);
        Some(id)
    }

    pub(crate) fn cancel(&mut self) {
        if let Some(v) = &self.voice {
            v.cancel();
        }
        // A cut-off utterance's late end counts for nothing: the node has moved on from it.
        self.lock().clear();
    }

    pub(crate) fn events(&mut self, id: u64) -> Vec<SpeechEvent> {
        let mut events = self.lock();
        let taken = events.get_mut(&id).map(std::mem::take).unwrap_or_default();
        if taken.iter().any(|e| matches!(e, SpeechEvent::End | SpeechEvent::Error)) {
            events.remove(&id);
        }
        taken
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u64, Vec<SpeechEvent>>> {
        self.events.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// How the Web Speech API's settings read on AVSpeechUtterance: rate 1 is the voice's own pace
/// (AVFoundation's default), pitch 0–2 a multiplier (0.5–2 there), volume 0–1.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn rate_for(rate: f64, default: f32, min: f32, max: f32) -> f32 {
    let r = if rate.is_finite() && rate > 0.0 { rate } else { 1.0 };
    ((f64::from(default) * r) as f32).clamp(min, max)
}

#[cfg(target_os = "macos")]
mod imp {
    use super::{SpeechEvent, SpeechOptions, rate_for};
    use objc2_avf_audio::{
        AVSpeechBoundary, AVSpeechSynthesisVoice, AVSpeechSynthesizer, AVSpeechUtterance,
        AVSpeechUtteranceDefaultSpeechRate, AVSpeechUtteranceMaximumSpeechRate, AVSpeechUtteranceMinimumSpeechRate,
    };
    use objc2_foundation::NSString;
    use std::collections::HashMap;
    use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    pub const SUPPORTED: bool = true;

    enum Cmd {
        Speak(u64, String, SpeechOptions),
        Cancel,
    }

    pub struct Voice {
        tx: Sender<Cmd>,
    }

    impl Voice {
        pub fn start(events: Arc<Mutex<HashMap<u64, Vec<SpeechEvent>>>>) -> Voice {
            let (tx, rx) = channel();
            std::thread::Builder::new()
                .name("latch-speech".into())
                .spawn(move || run(&rx, &events))
                .expect("a thread for the system voice");
            Voice { tx }
        }

        pub fn speak(&self, id: u64, text: &str, opts: &SpeechOptions) {
            let _ = self.tx.send(Cmd::Speak(id, text.to_owned(), opts.clone()));
        }

        pub fn cancel(&self) {
            let _ = self.tx.send(Cmd::Cancel);
        }
    }

    /// The utterance being spoken: whether the synthesizer has been seen speaking it yet, and
    /// since when it was asked for (one that never starts ends after a while).
    struct Current {
        id: u64,
        seen: bool,
        asked: Instant,
    }

    fn run(rx: &Receiver<Cmd>, events: &Mutex<HashMap<u64, Vec<SpeechEvent>>>) {
        // SAFETY: the synthesizer and its utterances live and are used only on this thread.
        let synth = unsafe { AVSpeechSynthesizer::new() };
        let mut current: Option<Current> = None;
        let push = |id: u64, e: SpeechEvent| {
            if let Some(list) = events.lock().unwrap_or_else(|e| e.into_inner()).get_mut(&id) {
                list.push(e);
            }
        };
        loop {
            match rx.recv_timeout(Duration::from_millis(30)) {
                Ok(Cmd::Speak(id, text, opts)) => unsafe {
                    synth.stopSpeakingAtBoundary(AVSpeechBoundary::Immediate);
                    let u = AVSpeechUtterance::speechUtteranceWithString(&NSString::from_str(&text));
                    u.setRate(rate_for(
                        opts.rate,
                        AVSpeechUtteranceDefaultSpeechRate,
                        AVSpeechUtteranceMinimumSpeechRate,
                        AVSpeechUtteranceMaximumSpeechRate,
                    ));
                    let pitch = if opts.pitch.is_finite() { opts.pitch.clamp(0.5, 2.0) } else { 1.0 };
                    u.setPitchMultiplier(pitch as f32);
                    let volume = if opts.volume.is_finite() { opts.volume.clamp(0.0, 1.0) } else { 1.0 };
                    u.setVolume(volume as f32);
                    let want = opts.voice.trim().to_lowercase();
                    if !want.is_empty() {
                        let voices = AVSpeechSynthesisVoice::speechVoices();
                        if let Some(v) = voices.iter().find(|v| v.name().to_string().to_lowercase().contains(&want)) {
                            u.setVoice(Some(&v));
                        }
                    }
                    synth.speakUtterance(&u);
                    current = Some(Current { id, seen: false, asked: Instant::now() });
                },
                Ok(Cmd::Cancel) => {
                    unsafe { synth.stopSpeakingAtBoundary(AVSpeechBoundary::Immediate) };
                    current = None;
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => {
                    unsafe { synth.stopSpeakingAtBoundary(AVSpeechBoundary::Immediate) };
                    return;
                }
            }
            if let Some(c) = &mut current {
                let speaking = unsafe { synth.isSpeaking() };
                if speaking {
                    c.seen = true;
                } else if c.seen || c.asked.elapsed() > Duration::from_secs(3) {
                    push(c.id, if c.seen { SpeechEvent::End } else { SpeechEvent::Error });
                    current = None;
                }
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::{SpeechEvent, SpeechOptions};
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    pub const SUPPORTED: bool = false;

    pub struct Voice;

    impl Voice {
        pub fn start(_events: Arc<Mutex<HashMap<u64, Vec<SpeechEvent>>>>) -> Voice {
            Voice
        }
        pub fn speak(&self, _id: u64, _text: &str, _opts: &SpeechOptions) {}
        pub fn cancel(&self) {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_rates_read_as_avfoundations() {
        assert_eq!(rate_for(1.0, 0.5, 0.0, 1.0), 0.5);
        assert_eq!(rate_for(2.0, 0.5, 0.0, 1.0), 1.0);
        assert_eq!(rate_for(4.0, 0.5, 0.0, 1.0), 1.0);
        assert_eq!(rate_for(f64::NAN, 0.5, 0.0, 1.0), 0.5);
    }

    /// Speaks a word at volume 0 and waits for its end. Run by hand on a Mac:
    /// `cargo test -p latch-net --features speech live_speech -- --ignored`.
    #[test]
    #[ignore = "uses the system voice"]
    fn a_word_starts_and_ends() {
        let mut s = Speech { now_ms: 5.0, ..Speech::default() };
        let opts = SpeechOptions { rate: 1.5, pitch: 1.0, volume: 0.0, voice: String::new() };
        let id = s.speak("test", &opts).expect("a voice");
        let mut seen = s.events(id);
        let t = std::time::Instant::now();
        while !seen.iter().any(|e| matches!(e, SpeechEvent::End | SpeechEvent::Error)) && t.elapsed().as_secs() < 10 {
            std::thread::sleep(std::time::Duration::from_millis(50));
            seen.extend(s.events(id));
        }
        assert_eq!(seen, vec![SpeechEvent::Start(5.0), SpeechEvent::End]);
    }
}
