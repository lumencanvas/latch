//! The newest frame of each open capture (a camera, a shared screen): written by the capture's
//! own thread or queue, read by the frame loop. Only the newest is kept, as a `<video>` playing a
//! live stream shows only its newest.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// The newest frame a capture gave: its number (counting from 1), size and pixels (RGBA rows,
/// top first).
#[derive(Default)]
pub(crate) struct Latest {
    pub seq: u64,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    /// When the first frame came, and how long after it this one did.
    began: Option<Instant>,
    at: Duration,
}

pub(crate) type Shared = Arc<(Mutex<Latest>, Condvar)>;

/// A new frame from the capture's side.
pub(crate) fn put(latest: &Shared, width: u32, height: u32, rgba: Vec<u8>) {
    let (lock, ready) = &**latest;
    let mut l = lock.lock().unwrap_or_else(|e| e.into_inner());
    l.seq += 1;
    l.at = l.began.get_or_insert_with(Instant::now).elapsed();
    l.width = width;
    l.height = height;
    l.rgba = rgba;
    ready.notify_all();
}

/// The first frame's size (the browser's `play()`), or None if none came within `wait`.
pub(crate) fn first(latest: &Shared, wait: Duration) -> Option<(u32, u32)> {
    let (lock, ready) = &**latest;
    let guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let (guard, _) = ready.wait_timeout_while(guard, wait, |l| l.seq == 0).unwrap_or_else(|e| e.into_inner());
    (guard.seq > 0).then_some((guard.width, guard.height))
}

/// One open capture: its frames, whether it ended by itself, and what keeps it running (dropped
/// when it closes, which stops it).
struct Stream {
    latest: Shared,
    /// The newest frame handed to the renderer.
    handed: u64,
    #[cfg_attr(not(feature = "screen"), allow(dead_code))]
    ended: Arc<AtomicBool>,
    _keep: Box<dyn Send>,
}

/// The open captures of one kind, by the number the host gave each (numbered with its other
/// streams).
#[derive(Default)]
pub(crate) struct Streams {
    open: HashMap<u32, Stream>,
}

impl Streams {
    pub fn insert(&mut self, n: u32, latest: Shared, ended: Arc<AtomicBool>, keep: Box<dyn Send>) {
        self.open.insert(n, Stream { latest, handed: 0, ended, _keep: keep });
    }

    /// The size of stream `n`'s newest frame (`videoWidth`, `videoHeight`), while it's open.
    pub fn size(&self, n: u32) -> Option<(u32, u32)> {
        let l = self.open.get(&n)?.latest.0.lock().unwrap_or_else(|e| e.into_inner());
        Some((l.width, l.height))
    }

    /// When stream `n`'s newest frame came, in seconds from its first (`currentTime`): the same until
    /// the next one, which is how a node tells a new frame from one it has looked at.
    pub fn time(&self, n: u32) -> Option<f64> {
        let l = self.open.get(&n)?.latest.0.lock().unwrap_or_else(|e| e.into_inner());
        Some(l.at.as_secs_f64())
    }

    /// Stream `n`'s newest frame, for a service to look at.
    pub fn frame(&self, n: u32) -> Option<latch_core::host::Frame> {
        let l = self.open.get(&n)?.latest.0.lock().unwrap_or_else(|e| e.into_inner());
        latch_core::host::Frame::new(l.width, l.height, l.rgba.as_slice())
    }

    /// Whether stream `n` ended by itself (its track's `ended`), once: it's closed then.
    #[cfg_attr(not(feature = "screen"), allow(dead_code))]
    pub fn take_ended(&mut self, n: u32) -> bool {
        let ended = self.open.get(&n).is_some_and(|s| s.ended.load(Ordering::Acquire));
        if ended {
            self.open.remove(&n);
        }
        ended
    }

    /// The stream's track stopped.
    pub fn close(&mut self, n: u32) {
        self.open.remove(&n);
    }

    /// Each open stream's newest frame not yet handed on: `(stream, width, height, rgba)`.
    pub fn fresh(&mut self, mut hand: impl FnMut(u32, u32, u32, &[u8])) {
        for (n, o) in &mut self.open {
            let l = o.latest.0.lock().unwrap_or_else(|e| e.into_inner());
            if l.seq != o.handed {
                o.handed = l.seq;
                hand(*n, l.width, l.height, &l.rgba);
            }
        }
    }
}
