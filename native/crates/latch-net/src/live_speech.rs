//! The system voice for Text to Speech (the `speech` feature), on a thread of its own ([`system`]),
//! as `speechSynthesis` is the page's: AVSpeechSynthesizer on macOS, SAPI on Windows, Speech
//! Dispatcher on Linux. An utterance's start is the frame it was asked in; its words, where the
//! system says them (Windows), and its end are polled. Where it doesn't, the node estimates Spoken
//! from the time, as it does for Chrome's network voices. Speaking needs no permission.

mod system;

use latch_core::net::{SpeechEvent, SpeechOptions};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

/// What the utterances have said since they were last asked, by their ids.
#[derive(Clone, Default)]
struct Events(Arc<Mutex<HashMap<u64, Vec<SpeechEvent>>>>);

impl Events {
    fn lock(&self) -> MutexGuard<'_, HashMap<u64, Vec<SpeechEvent>>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// `event` of utterance `id`: nothing to one that was cut off.
    fn push(&self, id: u64, event: SpeechEvent) {
        if let Some(list) = self.lock().get_mut(&id) {
            list.push(event);
        }
    }
}

#[derive(Default)]
pub(crate) struct Speech {
    /// The voice's thread, started with the first utterance.
    voice: Option<system::Voice>,
    next: u64,
    /// The frame's `performance.now()`: when an utterance asked for now starts.
    pub(crate) now_ms: f64,
    events: Events,
}

impl Speech {
    pub(crate) fn supported(&self) -> bool {
        system::supported()
    }

    pub(crate) fn speak(&mut self, text: &str, opts: &SpeechOptions) -> Option<u64> {
        if text.is_empty() {
            return None;
        }
        if self.voice.is_none() {
            self.voice = system::Voice::start(self.events.clone());
        }
        let voice = self.voice.as_ref()?;
        self.next += 1;
        let id = self.next;
        self.events.lock().insert(id, vec![SpeechEvent::Start(self.now_ms)]);
        voice.speak(id, text, opts);
        Some(id)
    }

    pub(crate) fn cancel(&mut self) {
        if let Some(v) = &self.voice {
            v.cancel();
        }
        // A cut-off utterance's late end counts for nothing: the node has moved on from it.
        self.events.lock().clear();
    }

    pub(crate) fn events(&mut self, id: u64) -> Vec<SpeechEvent> {
        let mut events = self.events.lock();
        let taken = events.get_mut(&id).map(std::mem::take).unwrap_or_default();
        if taken.iter().any(|e| matches!(e, SpeechEvent::End | SpeechEvent::Error)) {
            events.remove(&id);
        }
        taken
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Speaks a word at volume 0 and waits for its end. Run by hand:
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
        seen.retain(|e| !matches!(e, SpeechEvent::Boundary(_)));
        assert_eq!(seen, vec![SpeechEvent::Start(5.0), SpeechEvent::End]);
    }
}
