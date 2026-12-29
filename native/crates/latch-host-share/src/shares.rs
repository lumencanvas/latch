//! The nodes' shared pictures, each on a thread of its own: copying a full HD picture takes a few
//! milliseconds, and another program can keep one waiting, which a frame can't.

use crate::{NAME, Picture, Receiver, Sender, find, pump, sources};
use latch_core::host::{Frame, ShareHost, Shared};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, SyncSender, sync_channel};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// How often a picture is asked for: well inside a frame.
const LOOK: Duration = Duration::from_millis(2);
/// How often a source is looked for, and one that's there looked at.
const CHECK: Duration = Duration::from_millis(100);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The nodes that share pictures and receive them, by their ids.
pub struct Shares {
    out: HashMap<String, Out>,
    into: HashMap<String, In>,
    /// Asked who's there, and so hearing it (see [`pump`]).
    hearing: bool,
}

impl Shares {
    /// None on a system with neither Syphon nor Spout.
    pub fn new() -> Option<Shares> {
        (!NAME.is_empty()).then(|| Shares { out: HashMap::new(), into: HashMap::new(), hearing: false })
    }

    /// Asked from here rather than from a picture's thread: this is the main one.
    fn hear(&mut self) {
        if !self.hearing {
            self.hearing = true;
            sources();
        }
    }
}

impl ShareHost for Shares {
    fn sources(&mut self) -> Vec<String> {
        self.hear();
        let mut all: Vec<String> = sources().iter().map(crate::Source::label).collect();
        all.sort();
        all.dedup();
        all
    }

    fn share(&mut self, node: &str, name: &str) -> Result<bool, String> {
        self.hear();
        if self.out.get(node).is_none_or(|o| o.name != name) {
            // The old name is gone before the new one comes.
            self.out.remove(node);
            self.out.insert(node.to_owned(), Out::start(name));
        }
        lock(&self.out[node].state).clone()
    }

    fn picture(&mut self, node: &str, picture: Frame, flip: bool) {
        if let Some(pictures) = self.out.get(node).and_then(|o| o.pictures.as_ref()) {
            let _ = pictures.try_send((picture, flip));
        }
    }

    fn receive(&mut self, node: &str, source: &str, flip: bool) -> Result<Shared, String> {
        self.hear();
        if self.into.get(node).is_none_or(|i| i.source != source) {
            self.into.insert(node.to_owned(), In::start(source));
        }
        let from = &self.into[node];
        from.flip.store(flip, Ordering::Relaxed);
        let mut state = lock(&from.state);
        match &state.failed {
            Some(e) => Err(e.clone()),
            None => Ok(Shared { here: state.here, fresh: state.fresh.take() }),
        }
    }

    fn let_go(&mut self, node: &str) {
        self.out.remove(node);
        self.into.remove(node);
    }

    fn pump(&mut self) {
        if self.hearing {
            pump();
        }
    }
}

/// A picture shared from here.
struct Out {
    name: String,
    /// Whether someone looks, or what went wrong.
    state: Arc<Mutex<Result<bool, String>>>,
    /// One at a time: a picture that comes while another is copied is dropped.
    pictures: Option<SyncSender<(Frame, bool)>>,
    thread: Option<JoinHandle<()>>,
}

impl Out {
    fn start(name: &str) -> Out {
        let state = Arc::new(Mutex::new(Ok(false)));
        let (pictures, given) = sync_channel::<(Frame, bool)>(1);
        let (says, wanted) = (state.clone(), name.to_owned());
        let thread = std::thread::spawn(move || {
            let mut sender = match Sender::new(&wanted) {
                Ok(s) => s,
                Err(e) => {
                    *lock(&says) = Err(e);
                    return;
                }
            };
            loop {
                let sent = match given.recv_timeout(CHECK / 2) {
                    Ok((p, flip)) => sender.send(p.width, p.height, &p.rgba, flip),
                    Err(RecvTimeoutError::Timeout) => Ok(()),
                    Err(RecvTimeoutError::Disconnected) => return,
                };
                *lock(&says) = sent.map(|()| sender.watched());
            }
        });
        Out { name: name.to_owned(), state, pictures: Some(pictures), thread: Some(thread) }
    }
}

impl Drop for Out {
    /// Waits for it to say it's going: the program may be ending.
    fn drop(&mut self) {
        self.pictures = None;
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

#[derive(Default)]
struct Incoming {
    here: bool,
    fresh: Option<Frame>,
    failed: Option<String>,
}

/// A picture another program shares.
struct In {
    source: String,
    flip: Arc<AtomicBool>,
    state: Arc<Mutex<Incoming>>,
    over: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl In {
    fn start(source: &str) -> In {
        let (flip, over) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicBool::new(false)));
        let state = Arc::new(Mutex::new(Incoming::default()));
        let (wanted, flipped, says, ended) = (source.to_owned(), flip.clone(), state.clone(), over.clone());
        let thread = std::thread::spawn(move || {
            while !ended.load(Ordering::Relaxed) {
                match find(&sources(), &wanted).map(Receiver::open) {
                    Some(Ok(from)) => {
                        lock(&says).failed = None;
                        watch(from, &says, &flipped, &ended);
                        *lock(&says) = Incoming::default();
                    }
                    Some(Err(e)) => lock(&says).failed = Some(e),
                    None => {}
                }
                std::thread::sleep(CHECK);
            }
        });
        In { source: source.to_owned(), flip, state, over, thread: Some(thread) }
    }
}

/// Its pictures, until its program goes or nobody here wants them.
fn watch(mut from: Receiver, says: &Mutex<Incoming>, flip: &AtomicBool, over: &AtomicBool) {
    let mut checked = Instant::now();
    while !over.load(Ordering::Relaxed) {
        if let Some(Picture { width, height, rgba }) = from.take(flip.load(Ordering::Relaxed)) {
            let mut says = lock(says);
            says.here = true;
            says.fresh = Some(Frame { width, height, rgba: rgba.into() });
        }
        if checked.elapsed() > CHECK {
            if !from.alive() {
                return;
            }
            checked = Instant::now();
        }
        std::thread::sleep(LOOK);
    }
}

impl Drop for In {
    fn drop(&mut self) {
        self.over.store(true, Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}
