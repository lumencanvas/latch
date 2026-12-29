//! Voices made as samples ([`latch_core::host::VoiceHost`]), played through the audio graph into the
//! master, as the app's are (registry/ai/text-to-speech/madeVoice.ts over `@hackbuild/speak`'s
//! speaker): a text's parts back to back, and Speaking and Spoken by the
//! context's clock, so they follow what's heard rather than what's made.

use crate::live_audio::Audio;
use crate::throws::caught;
use latch_core::host::{VoiceEvent, VoiceHost, VoiceSay};
use latch_core::net::{Ticket, VoiceAsk, VoiceEngine, VoiceManner, VoiceNow};
use latch_value::number::js_trim_end;
use std::collections::HashMap;
use std::sync::Arc;
use web_audio_api::AudioBuffer;
use web_audio_api::context::BaseAudioContext;
use web_audio_api::node::{AnalyserNode, AudioBufferSourceNode, AudioNode, AudioScheduledSourceNode, GainNode};

/// How far ahead of the clock a chunk is put, in seconds, when nothing is playing.
const LEAD: f64 = 0.04;
/// A part of a text fades in and out over this many samples.
const FADE: usize = 96;
/// The analyser's window ([`Player::level`]).
const WINDOW: usize = 1024;

/// `GaplessPlayer`: chunks scheduled back to back through one gain and one analyser.
struct Player {
    gain: GainNode,
    analyser: AnalyserNode,
    /// The node's volume, on the way to the master.
    out: GainNode,
    volume: f64,
    /// What's scheduled, with when it ends.
    live: Vec<(AudioBufferSourceNode, f64)>,
    /// When the last of it ends.
    end: f64,
}

impl Player {
    fn new(audio: &mut Audio) -> Option<Player> {
        let (ctx, master) = audio.master()?;
        caught(|| {
            let (gain, out) = (ctx.create_gain(), ctx.create_gain());
            let mut analyser = ctx.create_analyser();
            analyser.set_fft_size(WINDOW);
            gain.connect(&analyser);
            analyser.connect(&out);
            out.connect(master);
            Player { gain, analyser, out, volume: 1.0, live: Vec::new(), end: 0.0 }
        })
    }

    /// Plays `samples` after what's scheduled: when they start and end.
    fn schedule(&mut self, audio: &mut Audio, chunk: &Chunk, fade_in: bool, fade_out: bool) -> Option<(f64, f64)> {
        let (ctx, _) = audio.master()?;
        let mut x = chunk.samples.to_vec();
        let n = FADE.min(x.len() / 2);
        let last = x.len().saturating_sub(1);
        for i in 0..n {
            let g = i as f32 / n as f32;
            if fade_in {
                x[i] *= g;
            }
            if fade_out {
                x[last - i] *= g;
            }
        }
        let now = ctx.current_time();
        let start = self.end.max(now + LEAD);
        let end = start + x.len() as f64 / f64::from(chunk.rate);
        let source = caught(|| {
            let mut s = ctx.create_buffer_source();
            s.set_buffer(AudioBuffer::from(vec![x], chunk.rate as f32));
            s.connect(&self.gain);
            s.start_at(start);
            s
        })?;
        self.live.retain(|(_, end)| *end > now);
        self.live.push((source, end));
        self.end = end;
        Some((start, end))
    }

    fn stop(&mut self) {
        for (mut s, _) in self.live.drain(..) {
            let _ = caught(|| s.stop());
        }
        self.end = 0.0;
    }

    /// The RMS of what's just been heard.
    fn level(&mut self) -> f64 {
        let mut buf = [0f32; WINDOW];
        self.analyser.get_float_time_domain_data(&mut buf);
        (buf.iter().map(|&v| f64::from(v) * f64::from(v)).sum::<f64>() / WINDOW as f64).sqrt()
    }
}

struct Chunk {
    samples: Arc<[f32]>,
    rate: u32,
}

/// The part of the text whose samples are coming.
struct Part {
    start: usize,
    end: usize,
    words: Vec<(usize, f64)>,
    /// When its first chunk starts, and its last so far ends.
    span: Option<(f64, f64)>,
    /// Its newest chunk, held back so the last one gets its fade out.
    held: Option<Chunk>,
}

/// What happens once the clock gets there.
enum Cue {
    /// A part begins, at this place in the text.
    Begin(usize),
    /// A word there.
    Word(usize),
    /// A part ends there.
    End(usize),
}

/// What the node calls it (`NAMES`).
fn name(engine: VoiceEngine) -> &'static str {
    match engine {
        VoiceEngine::Kokoro => "Kokoro",
        VoiceEngine::Zonos => "Zonos3 mini",
    }
}

/// A node's voice.
struct Voice {
    engine: VoiceEngine,
    player: Player,
    /// The text being made.
    making: Option<Ticket>,
    part: Option<Part>,
    cues: Vec<(f64, Cue)>,
    speaking: bool,
    /// Something was asked for, and its end not seen yet.
    said: bool,
    status: String,
    error: Option<String>,
    spoken: usize,
    /// The text's length, and its length without the space at its end (UTF-16 units).
    length: usize,
    trimmed: usize,
}

impl Voice {
    fn stop(&mut self, host: &mut dyn VoiceHost) {
        if let Some(t) = self.making.take() {
            host.stop(t);
        }
        self.part = None;
        self.cues.clear();
        self.player.stop();
        self.speaking = false;
        self.said = false;
    }

    /// Plays the part's held chunk, `last` of it or not.
    fn place(&mut self, audio: &mut Audio, last: bool) {
        let Some(part) = &mut self.part else { return };
        let Some(chunk) = part.held.take() else { return };
        let first = part.span.is_none();
        let Some((start, end)) = self.player.schedule(audio, &chunk, first, last) else { return };
        if first {
            self.cues.push((start, Cue::Begin(part.start)));
        }
        part.span = Some((part.span.map_or(start, |s| s.0), end));
    }

    fn event(&mut self, e: VoiceEvent, audio: &mut Audio) {
        match e {
            VoiceEvent::Loading(None) => self.status = format!("Loading {}…", name(self.engine)),
            VoiceEvent::Loading(Some(p)) => self.status = format!("Loading {} {}%", name(self.engine), p.round()),
            VoiceEvent::Ready => self.status = format!("{} ready", name(self.engine)),
            VoiceEvent::Segment { start, end, words } => {
                self.part = Some(Part { start, end, words, span: None, held: None });
            }
            VoiceEvent::Samples { samples, rate } => {
                self.place(audio, false);
                if let Some(part) = &mut self.part
                    && !samples.is_empty()
                {
                    part.held = Some(Chunk { samples, rate });
                }
            }
            VoiceEvent::SegmentEnd => {
                self.place(audio, true);
                let Some(part) = self.part.take() else { return };
                let Some((start, end)) = part.span else { return };
                self.cues.extend(part.words.iter().map(|&(at, t)| (start + t * (end - start), Cue::Word(at))));
                self.cues.push((end, Cue::End(part.end)));
            }
            VoiceEvent::Failed(why) => {
                self.error = Some(format!("{}: {why}", name(self.engine)));
                self.part = None;
            }
            VoiceEvent::Done => self.making = None,
        }
    }

    /// What the clock has reached.
    fn tick(&mut self, now: f64) {
        // (Stable: cues at one time stay in the order they were made.)
        self.cues.sort_by(|a, b| a.0.total_cmp(&b.0));
        let due = self.cues.partition_point(|c| c.0 <= now);
        for (_, cue) in self.cues.drain(..due) {
            let at = match cue {
                Cue::Begin(at) => {
                    self.speaking = true;
                    at
                }
                Cue::Word(at) => at,
                // The last part ends before any space after it: that's the whole text.
                Cue::End(at) if at >= self.trimmed => self.length,
                Cue::End(at) => at,
            };
            self.spoken = self.spoken.max(at);
        }
        if self.said && self.making.is_none() && self.cues.is_empty() && now >= self.player.end {
            self.said = false;
            self.speaking = false;
            // The end too when nothing told of it: a last part with nothing to say, such as an emoji.
            if self.error.is_none() {
                self.spoken = self.length;
            }
        }
    }
}

/// The nodes' voices.
#[derive(Default)]
pub(crate) struct Voices(HashMap<String, Voice>);

impl Voices {
    /// `node`'s frame of its voice. None when there's no sound to play it through.
    pub(crate) fn frame(
        &mut self,
        node: &str,
        ask: &VoiceAsk<'_>,
        host: &mut dyn VoiceHost,
        audio: &mut Audio,
    ) -> Option<VoiceNow> {
        let engine = ask.manner.engine;
        if self.0.get(node).is_some_and(|v| v.engine != engine) {
            self.drop_node(node, host); // another engine's: silent from here
        }
        if !self.0.contains_key(node) {
            let voice = Voice {
                engine,
                player: Player::new(audio)?,
                making: None,
                part: None,
                cues: Vec::new(),
                speaking: false,
                said: false,
                status: String::new(),
                error: None,
                spoken: 0,
                length: 0,
                trimmed: 0,
            };
            self.0.insert(node.to_owned(), voice);
        }
        let v = self.0.get_mut(node)?;
        // Only on a change: each write puts another event on the param's timeline.
        if ask.volume.is_finite() && ask.volume != v.player.volume {
            v.player.volume = ask.volume;
            v.player.out.gain().set_value(ask.volume as f32);
        }
        // Not a number, or not a pace: its own.
        let rate = if ask.manner.rate.is_finite() && ask.manner.rate > 0.0 { ask.manner.rate } else { 1.0 };
        let manner = VoiceManner { rate, ..ask.manner };
        if ask.stop {
            v.stop(host);
        }
        if let Some(text) = ask.say {
            v.stop(host);
            v.error = None;
            v.spoken = 0;
            v.length = text.encode_utf16().count();
            v.trimmed = js_trim_end(text).encode_utf16().count();
            v.said = true;
            v.making = Some(host.say(&VoiceSay { text, manner }));
        } else if let Some(t) = v.making {
            host.tune(t, &manner);
        }
        if let Some(t) = v.making {
            for e in host.events(t) {
                v.event(e, audio);
            }
        }
        v.tick(audio.time());
        Some(VoiceNow {
            speaking: v.speaking,
            level: v.player.level(),
            status: v.error.clone().unwrap_or_else(|| v.status.clone()),
            spoken: v.spoken as f64,
            error: v.error.clone(),
        })
    }

    /// `node`'s voice falls silent and goes.
    pub(crate) fn drop_node(&mut self, node: &str, host: &mut dyn VoiceHost) {
        if let Some(mut v) = self.0.remove(node) {
            v.stop(host);
            let _ = caught(|| {
                v.player.gain.disconnect();
                v.player.analyser.disconnect();
                v.player.out.disconnect();
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A voice that says each text as two parts of a quarter of a second, the first in two chunks.
    #[derive(Default)]
    struct Stub {
        asked: Vec<(String, String, f64)>,
        tuned: Vec<(String, f64)>,
        stopped: Vec<Ticket>,
        events: HashMap<Ticket, Vec<VoiceEvent>>,
    }

    impl VoiceHost for Stub {
        fn say(&mut self, say: &VoiceSay<'_>) -> Ticket {
            self.asked.push((say.text.into(), say.manner.voice.into(), say.manner.rate));
            let ticket = self.asked.len() as Ticket;
            let half = || VoiceEvent::Samples { samples: vec![0.5; 3000].into(), rate: 24_000 };
            let words = |a, b| vec![(a, 0.0), (b, 0.5)];
            self.events.insert(
                ticket,
                vec![
                    VoiceEvent::Loading(Some(41.6)),
                    VoiceEvent::Ready,
                    VoiceEvent::Segment { start: 0, end: 7, words: words(0, 4) },
                    half(),
                    half(),
                    VoiceEvent::SegmentEnd,
                    VoiceEvent::Segment { start: 8, end: 15, words: words(8, 12) },
                    half(),
                    half(),
                    VoiceEvent::SegmentEnd,
                    VoiceEvent::Done,
                ],
            );
            ticket
        }
        fn tune(&mut self, _ticket: Ticket, manner: &VoiceManner<'_>) {
            self.tuned.push((manner.voice.into(), manner.rate));
        }
        fn stop(&mut self, ticket: Ticket) {
            self.stopped.push(ticket);
        }
        fn events(&mut self, ticket: Ticket) -> Vec<VoiceEvent> {
            self.events.remove(&ticket).unwrap_or_default()
        }
    }

    const HEART: VoiceManner<'static> =
        VoiceManner { engine: VoiceEngine::Kokoro, voice: "af_heart", language: "", mood: "", rate: 1.0 };

    fn ask(say: Option<&str>) -> VoiceAsk<'_> {
        VoiceAsk { manner: HEART, volume: 0.5, stop: false, say }
    }

    /// Plays to no device: what the master played goes to a file, once the audio is dropped.
    fn silent(name: &str) -> (Audio, std::path::PathBuf) {
        let path = std::env::temp_dir().join(format!("latch-voice-{name}-{}.wav", std::process::id()));
        let mut audio = Audio::default();
        audio.record_to(Some(path.clone()));
        (audio, path)
    }

    #[test]
    fn a_text_is_said_and_followed_by_the_audio_clock() {
        let (mut audio, path) = silent("said");
        let (mut voices, mut host) = (Voices::default(), Stub::default());
        let text = "One two three four ";
        let first = voices.frame("n", &ask(Some(text)), &mut host, &mut audio).unwrap();
        // It's scheduled, a little ahead: not heard yet.
        assert_eq!((first.speaking, first.spoken, first.status.as_str()), (false, 0.0, "Kokoro ready"));
        let began = std::time::Instant::now();
        let mut seen = Vec::new();
        let mut loudest = 0.0f64;
        loop {
            assert!(began.elapsed().as_secs() < 20, "it never ended: {seen:?}");
            std::thread::sleep(std::time::Duration::from_millis(5));
            let now = voices.frame("n", &ask(None), &mut host, &mut audio).unwrap();
            loudest = loudest.max(now.level);
            if seen.last() != Some(&(now.speaking, now.spoken)) {
                seen.push((now.speaking, now.spoken));
            }
            if seen.len() > 1 && !now.speaking {
                break;
            }
        }
        let spoken: Vec<f64> = seen.iter().map(|s| s.1).collect();
        assert!(spoken.is_sorted(), "{seen:?}");
        // The words it reached, and the space at the end once it was all said.
        for at in [4.0, 12.0, 19.0] {
            assert!(spoken.contains(&at), "{at} in {seen:?}");
        }
        // The analyser hears it before the node's volume.
        assert!((loudest - 0.5).abs() < 0.02, "{loudest}");
        assert_eq!(host.asked, [(text.to_owned(), "af_heart".to_owned(), 1.0)]);
        assert!(host.stopped.is_empty());

        drop(voices);
        drop(audio);
        let wav = std::fs::read(&path).unwrap();
        std::fs::remove_file(&path).unwrap();
        let rate = u32::from_le_bytes(wav[24..28].try_into().unwrap());
        let left: Vec<f32> =
            wav[44..].chunks_exact(8).map(|f| f32::from_le_bytes(f[..4].try_into().unwrap())).collect();
        // 0.5 of the voice, at half volume, through the master's 0.8.
        let peak = left.iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!((peak - 0.2).abs() < 0.005, "{peak}");
        // Half a second of it, with no gap where the chunks meet inside a part.
        let loud = left.iter().filter(|v| v.abs() > 0.19).count() as f64 / f64::from(rate);
        assert!((loud - 0.5).abs() < 0.03, "{loud} s");
        let begins = left.iter().position(|v| v.abs() > 0.19).unwrap();
        let part = &left[begins..begins + (rate as usize * 22 / 100)];
        assert!(part.iter().all(|v| *v > 0.19), "a gap inside a part");
    }

    #[test]
    fn stop_a_new_text_and_a_new_manner_reach_the_voice() {
        let (mut audio, path) = silent("stopped");
        let (mut voices, mut host) = (Voices::default(), Stub::default());
        voices.frame("n", &ask(Some("One two three four")), &mut host, &mut audio).unwrap();
        // (The stub said it's done with the first already: there's nothing to stop but its sound.)
        host.events.clear();
        voices.frame("n", &ask(Some("Again and again")), &mut host, &mut audio).unwrap();
        host.events.clear();
        let v = voices.0.get_mut("n").unwrap();
        (v.making, v.part) = (Some(2), None);
        voices.frame(
            "n",
            &VoiceAsk { manner: VoiceManner { rate: f64::NAN, voice: "bf_emma", ..HEART }, ..ask(None) },
            &mut host,
            &mut audio,
        );
        assert_eq!(host.tuned, [("bf_emma".to_owned(), 1.0)]);
        let now = voices.frame("n", &VoiceAsk { stop: true, ..ask(None) }, &mut host, &mut audio).unwrap();
        assert_eq!((now.speaking, host.stopped.as_slice()), (false, [2].as_slice()));
        assert!(voices.0["n"].cues.is_empty() && voices.0["n"].player.live.is_empty());
        // Another engine: the one before is silent, and the new one says so by its own name.
        let zonos = |say| VoiceAsk { manner: VoiceManner { engine: VoiceEngine::Zonos, ..HEART }, ..ask(say) };
        let v = voices.0.get_mut("n").unwrap();
        v.making = Some(3);
        let now = voices.frame("n", &zonos(Some("Again and again")), &mut host, &mut audio).unwrap();
        assert_eq!((now.status.as_str(), host.stopped.as_slice()), ("Zonos3 mini ready", [2, 3].as_slice()));
        voices.drop_node("n", &mut host);
        assert!(voices.0.is_empty());
        drop(audio);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_voice_that_fails_says_why_and_leaves_spoken_where_it_was() {
        let (mut audio, path) = silent("failed");
        let (mut voices, mut host) = (Voices::default(), Stub::default());
        voices.frame("n", &ask(None), &mut host, &mut audio).unwrap();
        let v = voices.0.get_mut("n").unwrap();
        (v.making, v.said, v.length) = (Some(9), true, 5);
        host.events.insert(9, vec![VoiceEvent::Failed("no network".into()), VoiceEvent::Done]);
        let now = voices.frame("n", &ask(None), &mut host, &mut audio).unwrap();
        assert_eq!(now.error.as_deref(), Some("Kokoro: no network"));
        assert_eq!((now.status.as_str(), now.speaking, now.spoken), ("Kokoro: no network", false, 0.0));
        drop(audio);
        let _ = std::fs::remove_file(path);
    }
}
