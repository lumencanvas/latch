//! Node error events: `engine/errorEvents.ts`. A node's error appearing, changing or clearing.
//! The engine reports every node's current error each frame, and only changes become events, so
//! an error repeated every frame is one event. Catch Errors reads them.

use std::collections::VecDeque;

/// How many recent events are kept for readers that poll.
const MAX_RECENT: usize = 200;

#[derive(Debug, Clone, PartialEq)]
pub struct ErrorEvent {
    /// Increases by one per event.
    pub seq: u64,
    pub node_id: String,
    /// The node's label (or type) at the time.
    pub node: String,
    pub ty: String,
    /// The new error, or `None` when it cleared.
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CurrentError {
    pub message: String,
    pub node: String,
    pub ty: String,
}

#[derive(Debug, Clone, Default)]
pub struct ErrorEvents {
    /// Nodes with an error now, in the order they got it (a JavaScript `Map`).
    current: Vec<(String, CurrentError)>,
    recent: VecDeque<ErrorEvent>,
    seq: u64,
    run_start: u64,
}

impl ErrorEvents {
    pub const fn new() -> Self {
        ErrorEvents { current: Vec::new(), recent: VecDeque::new(), seq: 0, run_start: 0 }
    }

    /// Rebuilt from a recording: the run start, the recent events and the current errors.
    pub fn from_parts(run_start: u64, recent: Vec<ErrorEvent>, current: Vec<(String, CurrentError)>) -> Self {
        let seq = recent.last().map_or(run_start, |e| e.seq);
        ErrorEvents { current, recent: recent.into(), seq, run_start }
    }

    /// `reportNodeError`: a node's error now (`None` = none). Only a change becomes an event.
    /// `node` is its label, or its type when the label is empty.
    pub fn report(&mut self, node_id: &str, message: Option<&str>, node: &str, ty: &str) {
        let at = self.current.iter().position(|(id, _)| id == node_id);
        let previous = at.map(|i| self.current[i].1.message.as_str());
        if previous == message {
            return;
        }
        let node = if node.is_empty() { if ty.is_empty() { node_id } else { ty } } else { node };
        match (message, at) {
            (None, Some(i)) => {
                self.current.remove(i);
            }
            (None, None) => {}
            (Some(m), Some(i)) => {
                self.current[i].1 = CurrentError { message: m.to_owned(), node: node.to_owned(), ty: ty.to_owned() }
            }
            (Some(m), None) => self.current.push((
                node_id.to_owned(),
                CurrentError { message: m.to_owned(), node: node.to_owned(), ty: ty.to_owned() },
            )),
        }
        self.seq += 1;
        self.recent.push_back(ErrorEvent {
            seq: self.seq,
            node_id: node_id.to_owned(),
            node: node.to_owned(),
            ty: ty.to_owned(),
            message: message.map(str::to_owned),
        });
        while self.recent.len() > MAX_RECENT {
            self.recent.pop_front();
        }
    }

    /// `errorEventsSince`: events after `after_seq` that are still in the recent window.
    pub fn since(&self, after_seq: u64) -> impl Iterator<Item = &ErrorEvent> {
        self.recent.iter().filter(move |e| e.seq > after_seq)
    }

    /// `errorRunStartSeq`: the last event before this run began. Readers start here, so an error
    /// in the first frame, before a reader has run, still counts.
    pub fn run_start(&self) -> u64 {
        self.run_start
    }

    /// `currentNodeErrors`.
    pub fn current(&self) -> impl Iterator<Item = (&str, &CurrentError)> {
        self.current.iter().map(|(id, e)| (id.as_str(), e))
    }

    /// The lifecycle's `gc`: a deleted node's error is gone, with no event (nothing is there to
    /// clear).
    pub fn gc(&mut self, valid: impl Fn(&str) -> bool) {
        self.current.retain(|(id, _)| valid(id));
    }

    /// The lifecycle's `disposeAll` (Stop): current errors and recent events go, and the next run
    /// starts after the last event.
    pub fn dispose_all(&mut self) {
        self.current.clear();
        self.recent.clear();
        self.run_start = self.seq;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn readers_see_the_last_events_only() {
        let mut ev = ErrorEvents::new();
        for k in 0..(MAX_RECENT + 50) {
            ev.report("n", Some(&k.to_string()), "N", "n");
        }
        let seqs: Vec<u64> = ev.since(0).map(|e| e.seq).collect();
        assert_eq!(seqs.len(), MAX_RECENT);
        assert_eq!(seqs[0], 51, "the oldest 50 are gone");
    }

    #[test]
    fn only_changes_are_events() {
        let mut ev = ErrorEvents::new();
        for _ in 0..5 {
            ev.report("cam", Some("no camera"), "Webcam", "webcam");
        }
        ev.report("cam", Some("denied"), "Webcam", "webcam");
        ev.report("x", None, "", "lfo");
        ev.report("cam", None, "Webcam", "webcam");
        let seen: Vec<_> = ev.since(0).map(|e| (e.seq, e.message.clone())).collect();
        assert_eq!(seen, vec![(1, Some("no camera".into())), (2, Some("denied".into())), (3, None)]);
        assert_eq!(ev.current().count(), 0);
        ev.report("y", Some("bad"), "", "");
        assert_eq!(ev.current().next().map(|(id, e)| (id, e.node.as_str())), Some(("y", "y")));
        ev.dispose_all();
        assert_eq!((ev.since(0).count(), ev.current().count(), ev.run_start()), (0, 0, 4));
    }
}
