//! The service as a host runs it: vision on a thread of its own, as the browser's runs in a worker
//! (`services/ai/mediapipe/besideThePage.ts`). A look is asked for with a video's newest picture and
//! answered some milliseconds later, so what a node is told at once is what the last look saw, a
//! frame or two behind the picture, and drawing never waits for it.

use crate::audio::{AudioAnswer, Ears};
use crate::tasks::Tasks;
use latch_core::host::{Frame, MediaPipeHost, Saw, Sight};
use latch_core::net::Ticket;
use std::collections::HashMap;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::time::{Duration, Instant};

/// Between looks for several people, at least: each costs far more than one for a single person.
const GROUP_PACE: Duration = Duration::from_micros(66_667);
/// A load that failed is told to whoever asks for this long, then tried again.
const RETRY: Duration = Duration::from_secs(5);
/// A video nobody has asked about for this long is forgotten.
const FORGET: Duration = Duration::from_secs(10);
/// How long a stop waits for the look under way: the library's statics are gone once the process ends,
/// and a task still in it then aborts. A thread still fetching a model isn't in the library.
const STOP: Duration = Duration::from_secs(2);
/// As much as the main thread has, where the library was first tried.
const STACK: usize = 8 << 20;

/// The vision tasks the library has.
const TASKS: [&str; 5] = ["pose", "face", "hand", "gesture", "object"];

fn task(kind: &str) -> Option<&'static str> {
    TASKS.into_iter().find(|t| *t == kind)
}

/// What does the looking: MediaPipe's tasks, or a test's.
trait Looks {
    fn load(&mut self, task: &'static str, people: u32) -> Result<(), String>;
    fn look(&mut self, task: &'static str, picture: &Frame, at_ms: f64, people: u32) -> Result<Saw, String>;
}

impl Looks for Tasks {
    fn load(&mut self, task: &'static str, people: u32) -> Result<(), String> {
        Tasks::load(self, task, people)
    }
    fn look(&mut self, task: &'static str, picture: &Frame, at_ms: f64, people: u32) -> Result<Saw, String> {
        Tasks::look(self, task, picture, at_ms, people)
    }
}

enum Ask {
    Load { task: &'static str, people: u32 },
    Look { task: &'static str, picture: Frame, sight: Sight },
}

enum Answer {
    Loaded { task: &'static str, how: Result<(), String> },
    Saw { task: &'static str, video: u32, took: Duration, saw: Result<Saw, String> },
}

/// The vision thread: where it's asked, where it answers, and its end.
struct Thread {
    asks: Option<Sender<Ask>>,
    answers: Receiver<Answer>,
    ended: Receiver<()>,
}

impl Thread {
    fn start(make: fn() -> Box<dyn Looks>) -> Result<Thread, String> {
        let (ask, asks) = channel();
        let (say, answers) = channel();
        let (end, ended) = channel();
        let run = move || {
            // Made, used and closed on this thread alone.
            let mut looks = make();
            for ask in asks {
                let answer = match ask {
                    Ask::Load { task, people } => Answer::Loaded { task, how: looks.load(task, people) },
                    Ask::Look { task, picture, sight } => {
                        let began = Instant::now();
                        let saw = looks.look(task, &picture, sight.at_ms, sight.people);
                        Answer::Saw { task, video: sight.video, took: began.elapsed(), saw }
                    }
                };
                if say.send(answer).is_err() {
                    break;
                }
            }
            drop(looks);
            let _ = end.send(());
        };
        std::thread::Builder::new()
            .name("latch-mediapipe".into())
            .stack_size(STACK)
            .spawn(run)
            .map_err(|e| format!("MediaPipe's thread couldn't start: {e}"))?;
        Ok(Thread { asks: Some(ask), answers, ended })
    }
}

impl Drop for Thread {
    /// Let finish, and close its tasks.
    fn drop(&mut self) {
        self.asks = None;
        let _ = self.ended.recv_timeout(STOP);
    }
}

enum Load {
    Loading,
    Loaded,
    Failed(String, Instant),
}

/// One task's looks at one video: two cameras' hands aren't each other's.
struct Eye {
    saw: Result<Option<Saw>, String>,
    looking: bool,
    /// The picture last looked at (the video's clock), and for how many people.
    time: Option<f64>,
    people: u32,
    began: Instant,
    /// Not before this.
    next: Instant,
    asked: Instant,
}

/// The browser's MediaPipe service, natively.
pub struct MediaPipe {
    make: fn() -> Box<dyn Looks>,
    /// Made when a task is first asked for.
    thread: Option<Thread>,
    loads: HashMap<&'static str, Load>,
    eyes: HashMap<(&'static str, u32), Eye>,
    ears: Ears,
}

impl Default for MediaPipe {
    fn default() -> Self {
        MediaPipe::looking_with(|| Box::new(Tasks::default()))
    }
}

impl MediaPipe {
    pub fn new() -> Self {
        Self::default()
    }

    fn looking_with(make: fn() -> Box<dyn Looks>) -> Self {
        MediaPipe { make, thread: None, loads: HashMap::new(), eyes: HashMap::new(), ears: Ears::default() }
    }

    /// The thread's answers so far, taken in.
    fn hear(&mut self) {
        let Some(thread) = &self.thread else { return };
        for answer in thread.answers.try_iter() {
            match answer {
                Answer::Loaded { task, how } => {
                    let load = how.map_or_else(|why| Load::Failed(why, Instant::now()), |()| Load::Loaded);
                    self.loads.insert(task, load);
                }
                Answer::Saw { task, video, took, saw } => {
                    let Some(eye) = self.eyes.get_mut(&(task, video)) else { continue };
                    eye.looking = false;
                    eye.saw = saw.map(Some);
                    // Several people: at most half the time, so the picture has the other half.
                    if eye.people > 1 {
                        eye.next = eye.began + GROUP_PACE.max(2 * took);
                    }
                }
            }
        }
    }

    /// `ask` sent to the thread, started if it isn't running.
    fn ask(&mut self, ask: Ask) -> Result<(), String> {
        if self.thread.is_none() {
            self.thread = Some(Thread::start(self.make)?);
        }
        let asks = self.thread.as_ref().and_then(|t| t.asks.as_ref());
        match asks.map(|a| a.send(ask)) {
            Some(Ok(())) => Ok(()),
            // It died (a panic, printed where it happened): everything it had went with it.
            _ => {
                self.thread = None;
                self.loads.clear();
                self.eyes.clear();
                Err("MediaPipe stopped".into())
            }
        }
    }
}

impl MediaPipeHost for MediaPipe {
    fn loading(&mut self, kind: &str) -> bool {
        self.hear();
        if kind == "audio" { self.ears.loading } else { matches!(self.loads.get(kind), Some(Load::Loading)) }
    }

    fn ready(&mut self, kind: &str, max_people: u32) -> Result<bool, String> {
        let Some(task) = task(kind) else { return Ok(true) };
        self.hear();
        match self.loads.get(task) {
            Some(Load::Loaded) => return Ok(true),
            Some(Load::Loading) => return Ok(false),
            Some(Load::Failed(why, at)) if at.elapsed() < RETRY => return Err(why.clone()),
            _ => {}
        }
        self.ask(Ask::Load { task, people: max_people })?;
        self.loads.insert(task, Load::Loading);
        Ok(false)
    }

    fn paces_itself(&mut self, kind: &str) -> bool {
        task(kind).is_some()
    }

    /// Unless it's busy with the last one, resting, or has seen this one. A video with no clock is
    /// looked at every time: nothing says its picture is the same.
    fn wants(&mut self, kind: &str, sight: &Sight) -> bool {
        self.hear();
        let Some(task) = task(kind) else { return false };
        let Some(eye) = self.eyes.get(&(task, sight.video)) else { return true };
        let seen = eye.people == sight.people && sight.time.is_some() && eye.time == sight.time;
        !eye.looking && !seen && Instant::now() >= eye.next
    }

    fn look(&mut self, kind: &str, sight: &Sight, picture: Option<&Frame>) -> Result<Option<Saw>, String> {
        let task = task(kind).ok_or_else(|| format!("MediaPipe has no {kind} task here"))?;
        let now = Instant::now();
        self.eyes.retain(|_, e| now.duration_since(e.asked) < FORGET);
        if let Some(picture) = picture {
            self.ask(Ask::Look { task, picture: picture.clone(), sight: sight.clone() })?;
        }
        let eye = self.eyes.entry((task, sight.video)).or_insert_with(|| Eye {
            saw: Ok(None),
            looking: false,
            time: None,
            people: sight.people,
            began: now,
            next: now,
            asked: now,
        });
        eye.asked = now;
        if picture.is_some() {
            (eye.looking, eye.time, eye.people, eye.began) = (true, sight.time, sight.people, now);
        }
        eye.saw.clone()
    }

    fn classify_audio(&mut self, samples: &[f32], rate: f64) -> Ticket {
        self.ears.classify(samples, rate)
    }

    fn audio_answer(&mut self, ticket: Ticket) -> Option<AudioAnswer> {
        self.ears.answer(ticket)
    }

    fn frame_start(&mut self) {
        self.ears.frame_start();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::net::PoseResult;

    const SLOW: Duration = Duration::from_millis(40);

    /// Takes its time, and sees as many bodies as the picture is wide.
    struct Slow;
    impl Looks for Slow {
        fn load(&mut self, task: &'static str, _: u32) -> Result<(), String> {
            if task == "face" { Err("no model".into()) } else { Ok(()) }
        }
        fn look(&mut self, _: &'static str, picture: &Frame, _: f64, _: u32) -> Result<Saw, String> {
            std::thread::sleep(SLOW);
            Ok(Saw::Pose(PoseResult { landmarks: vec![Vec::new(); picture.width as usize], ..Default::default() }))
        }
    }

    fn slow() -> MediaPipe {
        MediaPipe::looking_with(|| Box::new(Slow))
    }

    fn loaded(kind: &str) -> MediaPipe {
        let mut mp = slow();
        while mp.ready(kind, 1) != Ok(true) {
            std::thread::sleep(Duration::from_millis(1));
        }
        mp
    }

    fn sight(video: u32, time: f64, people: u32) -> Sight {
        Sight { video, time: Some(time), at_ms: time * 1000.0, people }
    }

    fn picture(wide: u32) -> Frame {
        Frame::new(wide, 1, vec![0; wide as usize * 4]).unwrap()
    }

    /// A node's ask, as `Net::mp_detect_pose` puts it: how many bodies it's told of.
    fn asked(mp: &mut MediaPipe, sight: &Sight, wide: u32) -> Option<usize> {
        let picture = mp.wants("pose", sight).then(|| picture(wide));
        match mp.look("pose", sight, picture.as_ref()).unwrap() {
            Some(Saw::Pose(p)) => Some(p.landmarks.len()),
            None => None,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_look_is_never_waited_for_and_the_last_answer_stands_until_the_next() {
        let mut mp = loaded("pose");
        let began = Instant::now();
        assert_eq!(asked(&mut mp, &sight(1, 0.1, 1), 2), None, "nothing seen yet");
        assert!(!mp.wants("pose", &sight(1, 0.2, 1)), "busy");
        assert_eq!(asked(&mut mp, &sight(1, 0.2, 1), 3), None);
        assert!(began.elapsed() < SLOW, "it didn't wait");
        std::thread::sleep(2 * SLOW);
        assert!(!mp.wants("pose", &sight(1, 0.1, 1)), "it has seen that picture");
        assert_eq!(asked(&mut mp, &sight(1, 0.3, 1), 3), Some(2), "what the first look saw");
        std::thread::sleep(2 * SLOW);
        assert_eq!(asked(&mut mp, &sight(1, 0.3, 1), 9), Some(3));
        // Another camera's bodies aren't this one's.
        assert_eq!(asked(&mut mp, &sight(2, 0.3, 1), 5), None);
    }

    #[test]
    fn several_people_are_looked_for_at_most_half_the_time() {
        let mut mp = loaded("pose");
        asked(&mut mp, &sight(1, 0.1, 4), 1);
        std::thread::sleep(SLOW + SLOW / 2);
        assert!(!mp.wants("pose", &sight(1, 0.2, 4)), "resting");
        std::thread::sleep(SLOW);
        assert!(mp.wants("pose", &sight(1, 0.2, 4)));
        // One person's looks don't rest.
        asked(&mut mp, &sight(2, 0.1, 1), 1);
        std::thread::sleep(SLOW + SLOW / 2);
        assert!(mp.wants("pose", &sight(2, 0.2, 1)));
    }

    #[test]
    fn a_video_with_no_clock_is_looked_at_again() {
        let mut mp = loaded("pose");
        let unclocked = Sight { time: None, ..sight(1, 0.0, 1) };
        asked(&mut mp, &unclocked, 1);
        std::thread::sleep(2 * SLOW);
        assert!(mp.wants("pose", &unclocked));
    }

    #[test]
    fn a_load_that_fails_says_why() {
        let mut mp = slow();
        assert_eq!(mp.ready("face", 1), Ok(false));
        let why = loop {
            match mp.ready("face", 1) {
                Ok(false) => std::thread::sleep(Duration::from_millis(1)),
                other => break other,
            }
        };
        assert_eq!(why, Err("no model".into()));
        assert_eq!(mp.ready("face", 1), Err("no model".into()), "still, until it's tried again");
        assert!(!mp.loading("face"));
    }
}
