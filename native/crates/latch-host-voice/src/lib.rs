//! Voices a native host makes itself, as samples: Kokoro 82M, opt in, and ZONOS3 Mini, which also takes a
//! voice from a recording.
//!
//! An engine has a thread of its own ([`latch_core::host::VoiceHost`]), so a sentence being made never
//! holds a frame up. A text is cut into segments there, each made while the one before plays, and
//! what was said lately is kept, as the app's speaker (`@hackbuild/speak`) does it.

mod kokoro;
mod reading;
mod zonos;

use kokoro::Kokoro;
use latch_core::host::{VoiceEvent, VoiceHost, VoiceSay};
use latch_core::net::{Cloning, Ticket, VoiceEngine, VoiceManner};
use reading::Segment;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender, TryRecvError, channel};
use std::sync::{Arc, Mutex, MutexGuard};
use zonos::Zonos;

/// How much of what was said is kept, in seconds: three minutes (`cacheSamples`).
const KEPT: usize = 3 * 60;

/// Who speaks, and how: read as each segment is made, so a change is heard from the next one.
#[derive(Clone, PartialEq)]
struct Manner {
    voice: String,
    language: String,
    mood: String,
    rate: f64,
}

impl Manner {
    fn of(m: &VoiceManner<'_>) -> Manner {
        Manner { voice: m.voice.into(), language: m.language.into(), mood: m.mood.into(), rate: m.rate }
    }

    fn is(&self, m: &VoiceManner<'_>) -> bool {
        self.voice == m.voice && self.language == m.language && self.mood == m.mood && self.rate == m.rate
    }
}

/// A text being said, as the frame and the thread both know it.
struct Saying {
    manner: Mutex<Manner>,
    stopped: AtomicBool,
}

impl Saying {
    fn stopped(&self) -> bool {
        self.stopped.load(Ordering::Relaxed)
    }
}

/// What an engine's thread is asked, in turn.
enum Job {
    Say { text: String, saying: Arc<Saying>, events: Sender<VoiceEvent> },
    Clone { mono: Vec<f32>, tell: Sender<Heard> },
}

/// What comes of a recording being listened to.
enum Heard {
    Loading(f64),
    Ended(Result<Vec<f64>, String>),
}

struct Said {
    saying: Arc<Saying>,
    events: Receiver<VoiceEvent>,
}

/// An engine, on its thread.
trait Engine: Sized {
    /// Its thread's name.
    const NAME: &'static str;
    /// Its samples a second.
    const RATE: u32;
    /// Ready to speak, fetching what isn't kept yet. `report` hears how far it is, in percent.
    fn load(report: &mut dyn FnMut(f64)) -> Result<Self, String>;
    /// `text` in the pieces it's said in.
    fn segments(&self, text: &str) -> Result<Vec<Segment>, String>;
    /// `text` said, each part of it given to `out` as it's made, which answers whether to go on.
    fn say(&mut self, text: &str, manner: &Manner, out: &mut dyn FnMut(&[f32]) -> bool) -> Result<(), String>;
    /// The voice in a recording (at [`Self::RATE`]), as its numbers.
    fn clone_voice(&mut self, _mono: &[f32]) -> Result<Vec<f64>, String> {
        Err("it can't take a voice from a recording".into())
    }
    /// Whether it can still be asked: one that can't is loaded again.
    fn runs(&mut self) -> bool {
        true
    }
}

/// The voices of a run.
#[derive(Default)]
pub struct Voices {
    /// The person agreed to load Kokoro's eSpeak NG.
    kokoro_agreed: bool,
    kokoro: Option<Sender<Job>>,
    zonos: Option<Sender<Job>>,
    said: HashMap<Ticket, Said>,
    clones: HashMap<Ticket, Receiver<Heard>>,
    last: Ticket,
}

impl Voices {
    /// `kokoro`: whether the person agreed to what Kokoro loads.
    pub fn new(kokoro: bool) -> Voices {
        Voices { kokoro_agreed: kokoro, ..Voices::default() }
    }

    /// Asks an engine's thread, started if it isn't running. False when it can't be.
    fn ask(&mut self, engine: VoiceEngine, job: Job) -> bool {
        match engine {
            VoiceEngine::Kokoro => ask::<Kokoro>(&mut self.kokoro, job),
            VoiceEngine::Zonos => ask::<Zonos>(&mut self.zonos, job),
        }
    }
}

fn ask<E: Engine + 'static>(thread: &mut Option<Sender<Job>>, mut job: Job) -> bool {
    // The thread it has, or another if that one died.
    for _ in 0..2 {
        let jobs = thread.get_or_insert_with(|| {
            let (jobs, asked) = channel();
            // (One that can't start drops `asked`, and the send below fails.)
            let _ =
                std::thread::Builder::new().name(format!("latch voice: {}", E::NAME)).spawn(move || work::<E>(&asked));
            jobs
        });
        match jobs.send(job) {
            Ok(()) => return true,
            Err(e) => {
                job = e.0;
                *thread = None;
            }
        }
    }
    false
}

const NO_THREAD: &str = "its thread didn't start";

fn lock(m: &Mutex<Manner>) -> MutexGuard<'_, Manner> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl VoiceHost for Voices {
    fn kokoro_agreed(&mut self) -> bool {
        self.kokoro_agreed
    }

    fn say(&mut self, say: &VoiceSay<'_>) -> Ticket {
        self.last += 1;
        let (tell, events) = channel();
        let saying = Arc::new(Saying { manner: Mutex::new(Manner::of(&say.manner)), stopped: AtomicBool::new(false) });
        let job = Job::Say { text: say.text.to_owned(), saying: Arc::clone(&saying), events: tell.clone() };
        if !self.ask(say.manner.engine, job) {
            let _ = tell.send(VoiceEvent::Failed(NO_THREAD.into()));
        }
        self.said.insert(self.last, Said { saying, events });
        self.last
    }

    fn tune(&mut self, ticket: Ticket, manner: &VoiceManner<'_>) {
        if let Some(s) = self.said.get(&ticket) {
            let mut kept = lock(&s.saying.manner);
            if !kept.is(manner) {
                *kept = Manner::of(manner);
            }
        }
    }

    fn stop(&mut self, ticket: Ticket) {
        if let Some(s) = self.said.remove(&ticket) {
            s.saying.stopped.store(true, Ordering::Relaxed);
        }
    }

    fn events(&mut self, ticket: Ticket) -> Vec<VoiceEvent> {
        let Some(s) = self.said.get(&ticket) else { return vec![VoiceEvent::Done] };
        let mut events: Vec<VoiceEvent> = s.events.try_iter().collect();
        // Its end is the channel's: the thread finished with it, or died.
        if matches!(s.events.try_recv(), Err(TryRecvError::Disconnected)) {
            events.push(VoiceEvent::Done);
            self.said.remove(&ticket);
        }
        events
    }

    /// (After whatever is being said: an engine does one thing at a time.)
    fn clone_voice(&mut self, mono: &[f32]) -> Ticket {
        self.last += 1;
        let (tell, heard) = channel();
        if !self.ask(VoiceEngine::Zonos, Job::Clone { mono: mono.to_vec(), tell: tell.clone() }) {
            let _ = tell.send(Heard::Ended(Err(NO_THREAD.into())));
        }
        self.clones.insert(self.last, heard);
        self.last
    }

    fn cloned(&mut self, ticket: Ticket) -> Cloning {
        let mut now = Cloning::default();
        let Some(heard) = self.clones.get(&ticket) else {
            return Cloning { ended: Some(Err("nobody asked for it".into())), ..now };
        };
        loop {
            match heard.try_recv() {
                Ok(Heard::Loading(percent)) => now.progress = Some(percent),
                Ok(Heard::Ended(r)) => now.ended = Some(r),
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => {
                    now.ended.get_or_insert_with(|| Err("its thread stopped".into()));
                    break;
                }
            }
        }
        if now.ended.is_some() {
            self.clones.remove(&ticket);
        }
        now
    }
}

/// What was said lately, the newest last.
struct Clips {
    /// How many samples of it are kept.
    most: usize,
    clips: Vec<(Manner, String, Arc<[f32]>)>,
}

impl Clips {
    fn get(&mut self, manner: &Manner, text: &str) -> Option<Arc<[f32]>> {
        let i = self.clips.iter().position(|(m, t, _)| m == manner && t == text)?;
        let clip = self.clips.remove(i);
        let samples = Arc::clone(&clip.2);
        self.clips.push(clip);
        Some(samples)
    }

    fn keep(&mut self, manner: Manner, text: String, samples: &Arc<[f32]>) {
        if samples.len() > self.most {
            return;
        }
        self.clips.push((manner, text, Arc::clone(samples)));
        while self.clips.iter().map(|c| c.2.len()).sum::<usize>() > self.most {
            self.clips.remove(0);
        }
    }
}

/// An engine's thread: it loads with the first thing it's asked, and again with the next one if it
/// couldn't, or if it's gone.
fn work<E: Engine>(jobs: &Receiver<Job>) {
    let mut engine: Option<E> = None;
    let mut clips = Clips { most: KEPT * E::RATE as usize, clips: Vec::new() };
    for job in jobs {
        if engine.as_mut().is_some_and(|e| !e.runs()) {
            engine = None;
        }
        match job {
            Job::Say { text, saying, events } => {
                if saying.stopped() {
                    continue;
                }
                if let Err(e) = say(&text, &saying, &events, &mut engine, &mut clips) {
                    let _ = events.send(VoiceEvent::Failed(e));
                }
            }
            Job::Clone { mono, tell } => {
                let made =
                    ready(&mut engine, &mut |p| drop(tell.send(Heard::Loading(p)))).and_then(|e| e.clone_voice(&mono));
                let _ = tell.send(Heard::Ended(made));
            }
        }
    }
}

/// The engine, loaded if it isn't.
fn ready<'a, E: Engine>(engine: &'a mut Option<E>, report: &mut dyn FnMut(f64)) -> Result<&'a mut E, String> {
    if engine.is_none() {
        *engine = Some(E::load(report)?);
    }
    engine.as_mut().ok_or_else(String::new)
}

fn say<E: Engine>(
    text: &str,
    saying: &Saying,
    events: &Sender<VoiceEvent>,
    engine: &mut Option<E>,
    clips: &mut Clips,
) -> Result<(), String> {
    // (Nobody may be listening any more.)
    let tell = |e: VoiceEvent| drop(events.send(e));
    if engine.is_none() {
        tell(VoiceEvent::Loading(None));
    }
    let engine = ready(engine, &mut |p| tell(VoiceEvent::Loading(Some(p))))?;
    tell(VoiceEvent::Ready);
    for segment in engine.segments(text)? {
        if saying.stopped() {
            return Ok(());
        }
        let manner = lock(&saying.manner).clone();
        let mut begins = Some(VoiceEvent::Segment { start: segment.start, end: segment.end, words: segment.words });
        // Its part of the text comes with its first samples.
        let mut hear = |samples: Arc<[f32]>| {
            begins.take().into_iter().for_each(&tell);
            tell(VoiceEvent::Samples { samples, rate: E::RATE });
        };
        if let Some(samples) = clips.get(&manner, &segment.text) {
            hear(samples);
        } else {
            let mut made: Vec<f32> = Vec::new();
            engine.say(&segment.text, &manner, &mut |samples| {
                hear(samples.into());
                made.extend(samples);
                !saying.stopped()
            })?;
            if saying.stopped() {
                return Ok(());
            }
            clips.keep(manner, segment.text, &made.into());
        }
        if begins.is_none() {
            tell(VoiceEvent::SegmentEnd);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    const SAVANNAH: VoiceManner<'static> = VoiceManner {
        engine: VoiceEngine::Zonos,
        voice: "English/Savannah_en-American_F_1",
        language: "en_us",
        mood: "",
        rate: 1.0,
    };

    /// A text said to its end: its samples, its parts' words, and how long the first took.
    fn hear(voices: &mut Voices, text: &str, manner: VoiceManner<'_>) -> (Vec<f32>, Vec<usize>, Duration) {
        let asked = Instant::now();
        let ticket = voices.say(&VoiceSay { text, manner });
        let (mut sound, mut parts, mut first) = (Vec::new(), Vec::new(), None);
        loop {
            for e in voices.events(ticket) {
                match e {
                    VoiceEvent::Samples { samples, rate } => {
                        assert_eq!(rate, 44_100);
                        first.get_or_insert_with(|| asked.elapsed());
                        sound.extend(samples.iter());
                    }
                    VoiceEvent::Segment { start, .. } => parts.push(start),
                    VoiceEvent::Failed(why) => panic!("{why}"),
                    VoiceEvent::Done => return (sound, parts, first.unwrap_or_default()),
                    _ => (),
                }
            }
            std::thread::sleep(Duration::from_millis(2));
        }
    }

    fn likeness(a: &[f64], b: &[f64]) -> f64 {
        let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(a, b)| a * b).sum::<f64>();
        dot(a, b) / (dot(a, a) * dot(b, b)).sqrt()
    }

    /// `cargo test -p latch-host-voice zonos_speaks -- --ignored --nocapture`, with its server
    /// (native/build-zonos.sh); it fetches 1.2 GB the first time.
    #[test]
    #[ignore = "needs ZONOS3 Mini's server and weights"]
    fn zonos_speaks_stops_and_takes_a_voice() {
        let mut voices = Voices::new(false);
        let text = "Hello there, this is the first thing I say. And here is another one, a little longer than it.";
        let (sound, parts, loading) = hear(&mut voices, text, SAVANNAH);
        let seconds = sound.len() as f64 / 44_100.0;
        println!("{seconds:.2} s of sound, the first after {loading:?} with its start");
        assert_eq!(parts, [0, 44]);
        assert!((3.0..15.0).contains(&seconds), "{seconds}");
        let peak = sound.iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!((0.05..=1.0).contains(&peak), "{peak}");
        // Kept: the same samples, at once.
        let (again, _, first) = hear(&mut voices, text, SAVANNAH);
        assert!(again == sound && first < Duration::from_millis(50), "{first:?}");
        let (_, _, first) = hear(&mut voices, "Something new.", VoiceManner { mood: "happy", rate: 1.2, ..SAVANNAH });
        println!("the next one's first sound after {first:?}");

        // Stopped part way, it's soon ready for another.
        let long = "This one goes on for quite some time, with a great many words in it, so that there is plenty left.";
        let ticket = voices.say(&VoiceSay { text: long, manner: SAVANNAH });
        while !voices.events(ticket).iter().any(|e| matches!(e, VoiceEvent::Samples { .. })) {
            std::thread::sleep(Duration::from_millis(2));
        }
        voices.stop(ticket);
        let (_, _, first) = hear(&mut voices, "And now this.", SAVANNAH);
        println!("after a stop, {first:?}");
        assert!(first < Duration::from_secs(2), "{first:?}");

        // A voice from what a preset said is like that preset's, and speaks.
        let mut clone = |mono: &[f32]| {
            let ticket = voices.clone_voice(mono);
            loop {
                if let Some(ended) = voices.cloned(ticket).ended {
                    return ended;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
        };
        let voice = clone(&sound).unwrap();
        let (other, _, _) =
            hear(&mut Voices::new(false), text, VoiceManner { voice: "English/Wyatt_en-American_M_1", ..SAVANNAH });
        let (same, not) = (clone(&again[again.len() / 2..]).unwrap(), clone(&other).unwrap());
        let (near, far) = (likeness(&voice, &same), likeness(&voice, &not));
        println!("likeness: itself {near:.3}, another voice {far:.3}");
        assert!(near > far + 0.2, "{near} {far}");
        let bytes: Vec<u8> = voice.iter().flat_map(|&n| (n as f32).to_le_bytes()).collect();
        let cloned = format!("clone:{}", latch_value::base64::encode(&bytes));
        assert!(!hear(&mut voices, "This is my new voice.", VoiceManner { voice: &cloned, ..SAVANNAH }).0.is_empty());

        // What's wrong is said, and the next one still speaks.
        let ticket = voices.say(&VoiceSay { text: "Hello.", manner: VoiceManner { language: "xx", ..SAVANNAH } });
        let mut why = None;
        while why.is_none() {
            why = voices
                .events(ticket)
                .into_iter()
                .find_map(|e| if let VoiceEvent::Failed(w) = e { Some(w) } else { None });
        }
        assert!(why.as_ref().is_some_and(|w| w.contains("Unsupported language")), "{why:?}");
        assert!(!hear(&mut voices, "Still here.", SAVANNAH).0.is_empty());
    }
}
