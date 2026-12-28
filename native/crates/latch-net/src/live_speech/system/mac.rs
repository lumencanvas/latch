//! AVSpeechSynthesizer. It's asked whether it's speaking, so there are no word boundaries.

use super::{Ask, Events, LOOK, is_asked, setting};
use latch_core::net::SpeechEvent;
use objc2_avf_audio::{
    AVSpeechBoundary, AVSpeechSynthesisVoice, AVSpeechSynthesizer, AVSpeechUtterance,
    AVSpeechUtteranceDefaultSpeechRate, AVSpeechUtteranceMaximumSpeechRate, AVSpeechUtteranceMinimumSpeechRate,
};
use objc2_foundation::NSString;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

/// Rate 1 is the voice's own pace (AVFoundation's default).
fn rate_for(rate: f64, default: f32, min: f32, max: f32) -> f32 {
    let r = if rate.is_finite() && rate > 0.0 { rate } else { 1.0 };
    ((f64::from(default) * r) as f32).clamp(min, max)
}

/// The utterance being spoken: whether the synthesizer has been seen speaking it yet, and
/// since when it was asked for (one that never starts ends after a while).
struct Current {
    id: u64,
    seen: bool,
    asked: Instant,
}

pub(super) fn run(asked: &Receiver<Ask>, events: &Events) {
    // SAFETY: the synthesizer and its utterances live and are used only on this thread.
    let synth = unsafe { AVSpeechSynthesizer::new() };
    let mut current: Option<Current> = None;
    loop {
        match asked.recv_timeout(LOOK) {
            Ok(Ask::Speak(id, text, opts)) => unsafe {
                synth.stopSpeakingAtBoundary(AVSpeechBoundary::Immediate);
                let u = AVSpeechUtterance::speechUtteranceWithString(&NSString::from_str(&text));
                u.setRate(rate_for(
                    opts.rate,
                    AVSpeechUtteranceDefaultSpeechRate,
                    AVSpeechUtteranceMinimumSpeechRate,
                    AVSpeechUtteranceMaximumSpeechRate,
                ));
                u.setPitchMultiplier(setting(opts.pitch, 0.5, 2.0) as f32);
                u.setVolume(setting(opts.volume, 0.0, 1.0) as f32);
                if !opts.voice.trim().is_empty() {
                    let voices = AVSpeechSynthesisVoice::speechVoices();
                    if let Some(v) = voices.iter().find(|v| is_asked(&v.name().to_string(), &opts.voice)) {
                        u.setVoice(Some(&v));
                    }
                }
                synth.speakUtterance(&u);
                current = Some(Current { id, seen: false, asked: Instant::now() });
            },
            Ok(Ask::Cancel) => {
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
                events.push(c.id, if c.seen { SpeechEvent::End } else { SpeechEvent::Error });
                current = None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::rate_for;

    #[test]
    fn web_rates_read_as_avfoundations() {
        assert_eq!(rate_for(1.0, 0.5, 0.0, 1.0), 0.5);
        assert_eq!(rate_for(2.0, 0.5, 0.0, 1.0), 1.0);
        assert_eq!(rate_for(4.0, 0.5, 0.0, 1.0), 1.0);
        assert_eq!(rate_for(f64::NAN, 0.5, 0.0, 1.0), 0.5);
    }
}
