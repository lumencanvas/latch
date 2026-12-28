//! Voices a native host makes itself, as samples: Kokoro 82M, opt in.
//!
//! A voice has a thread of its own ([`latch_core::host::VoiceHost`]), so a sentence being made never
//! holds a frame up. A text is cut into segments there, each made while the one before plays, and
//! what was said lately is kept, as the app's speaker (`@hackbuild/speak`) does it.

mod kokoro;
mod reading;

use kokoro::Kokoro;
use latch_core::host::{VoiceEvent, VoiceHost, VoiceSay};
use latch_core::net::Ticket;
use reading::Reader;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard};

/// How much of what was said is kept, in samples: three minutes (`cacheSamples`).
const KEPT: usize = 3 * 60 * 24_000;

/// Who speaks, and how fast: read as each segment is made, so a change is heard from the next one.
#[derive(Clone, PartialEq)]
struct Manner {
    voice: String,
    rate: f64,
}

/// A text being said, as the frame and the thread both know it.
struct Saying {
    manner: Mutex<Manner>,
    stopped: AtomicBool,
}

struct Job {
    text: String,
    saying: Arc<Saying>,
    events: Sender<VoiceEvent>,
}

struct Said {
    saying: Arc<Saying>,
    events: Receiver<VoiceEvent>,
}

/// The voices of a run.
pub struct Voices {
    /// The person agreed to load Kokoro's eSpeak NG.
    kokoro: bool,
    jobs: Option<Sender<Job>>,
    said: HashMap<Ticket, Said>,
    last: Ticket,
}

impl Voices {
    /// `kokoro`: whether the person agreed to what Kokoro loads.
    pub fn new(kokoro: bool) -> Voices {
        Voices { kokoro, jobs: None, said: HashMap::new(), last: 0 }
    }
}

fn lock(m: &Mutex<Manner>) -> MutexGuard<'_, Manner> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl VoiceHost for Voices {
    fn agreed(&mut self) -> bool {
        self.kokoro
    }

    fn say(&mut self, say: &VoiceSay<'_>) -> Ticket {
        self.last += 1;
        let (tell, events) = channel();
        let manner = Mutex::new(Manner { voice: say.voice.to_owned(), rate: say.rate });
        let saying = Arc::new(Saying { manner, stopped: AtomicBool::new(false) });
        let mut job = Some(Job { text: say.text.to_owned(), saying: Arc::clone(&saying), events: tell.clone() });
        // The thread it has, or another if that one died.
        for _ in 0..2 {
            let jobs = self.jobs.get_or_insert_with(|| {
                let (jobs, asked) = channel();
                // (One that can't start drops `asked`, and the send below fails.)
                let _ = std::thread::Builder::new().name("latch voice: kokoro".into()).spawn(move || speak(&asked));
                jobs
            });
            match jobs.send(job.take().expect("sent once")) {
                Ok(()) => break,
                Err(e) => {
                    job = Some(e.0);
                    self.jobs = None;
                }
            }
        }
        if job.is_some() {
            let _ = tell.send(VoiceEvent::Failed("its thread didn't start".into()));
        }
        self.said.insert(self.last, Said { saying, events });
        self.last
    }

    fn tune(&mut self, ticket: Ticket, voice: &str, rate: f64) {
        if let Some(s) = self.said.get(&ticket) {
            let mut manner = lock(&s.saying.manner);
            if manner.voice != voice || manner.rate != rate {
                *manner = Manner { voice: voice.to_owned(), rate };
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
        if matches!(s.events.try_recv(), Err(std::sync::mpsc::TryRecvError::Disconnected)) {
            events.push(VoiceEvent::Done);
            self.said.remove(&ticket);
        }
        events
    }
}

/// What was said lately, the newest last.
#[derive(Default)]
struct Clips {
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
        if samples.len() > KEPT {
            return;
        }
        self.clips.push((manner, text, Arc::clone(samples)));
        while self.clips.iter().map(|c| c.2.len()).sum::<usize>() > KEPT {
            self.clips.remove(0);
        }
    }
}

/// Kokoro's thread: its model loads with the first text, and again with the next one if it couldn't.
fn speak(jobs: &Receiver<Job>) {
    let mut voice: Option<(Reader, Kokoro)> = None;
    let mut clips = Clips::default();
    for job in jobs {
        if job.saying.stopped.load(Ordering::Relaxed) {
            continue;
        }
        if let Err(e) = say(&job, &mut voice, &mut clips) {
            let _ = job.events.send(VoiceEvent::Failed(e));
        }
    }
}

fn say(job: &Job, voice: &mut Option<(Reader, Kokoro)>, clips: &mut Clips) -> Result<(), String> {
    // (Nobody may be listening any more.)
    let tell = |e: VoiceEvent| drop(job.events.send(e));
    let (reader, kokoro) = match voice {
        Some(v) => v,
        None => {
            tell(VoiceEvent::Loading(None));
            let reader = Reader::new()?;
            let kokoro = Kokoro::load(&reader, &mut |p| tell(VoiceEvent::Loading(Some(p))))?;
            voice.insert((reader, kokoro))
        }
    };
    tell(VoiceEvent::Ready);
    for segment in reader.segments(&job.text)? {
        if job.saying.stopped.load(Ordering::Relaxed) {
            return Ok(());
        }
        let manner = lock(&job.saying.manner).clone();
        let samples = match clips.get(&manner, &segment.text) {
            Some(samples) => samples,
            None => {
                let made: Arc<[f32]> = kokoro.say(reader, &segment.text, &manner.voice, manner.rate)?.into();
                clips.keep(manner, segment.text, &made);
                made
            }
        };
        tell(VoiceEvent::Segment { start: segment.start, end: segment.end, words: segment.words });
        tell(VoiceEvent::Samples { samples, rate: kokoro::RATE });
        tell(VoiceEvent::SegmentEnd);
    }
    Ok(())
}
