//! What arrived between frames, for the nodes that take messages: src/renderer/engine/inbox.ts.
//!
//! Network inputs receive between frames; the graph runs once a frame. An inbox keeps what
//! arrived, and each frame the node takes:
//!
//! - **Latest** (the default): the newest message; Received pulses if anything arrived.
//! - **Every message**: a queue, one message every other frame, in order; past [`INBOX_MAX`] the
//!   oldest are dropped and counted.
//!
//! Received is a trigger, and triggers fire on low → high, so a frame after a pulse is always low:
//! it delivers nothing and takes nothing, and what arrived waits a frame. Either way the frame's
//! whole batch is there too, for nodes that output a list.

use std::collections::VecDeque;

use latch_value::Value;

/// The most a queue holds (and the most one frame's batch keeps) before dropping the oldest.
pub const INBOX_MAX: usize = 256;

/// How a node takes its messages: its Deliver control.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Deliver {
    Latest,
    Every,
}

impl Deliver {
    /// The Deliver control's value. Only `"every"` queues: inbox.ts tests `mode === 'every'`, so
    /// anything else, unset included, is Latest.
    pub fn from_control(v: &Value) -> Deliver {
        match v {
            Value::Str(s) if s == "every" => Deliver::Every,
            _ => Deliver::Latest,
        }
    }
}

/// One node's messages: those that arrived since its last frame, and its queue (Every message).
#[derive(Debug, Clone)]
pub struct Inbox<T> {
    arrived: VecDeque<T>,
    queue: VecDeque<T>,
    dropped: u64,
    /// Received was high last frame: this frame stays low.
    pulsed: bool,
}

impl<T> Default for Inbox<T> {
    fn default() -> Self {
        Inbox { arrived: VecDeque::new(), queue: VecDeque::new(), dropped: 0, pulsed: false }
    }
}

/// What a node outputs from its inbox this frame.
#[derive(Debug, Clone, PartialEq)]
pub struct Delivery<T> {
    /// Whether a message is delivered this frame.
    pub received: bool,
    /// The message delivered this frame (when `received`).
    pub item: Option<T>,
    /// Everything that arrived since the last frame, oldest first.
    pub batch: Vec<T>,
    /// Messages dropped so far.
    pub dropped: u64,
    /// Still waiting in the queue (Every message).
    pub waiting: usize,
}

impl<T: Clone> Inbox<T> {
    /// A message arrived. Nothing takes messages while the flow is stopped or the node isn't
    /// running, so past [`INBOX_MAX`] the oldest goes.
    pub fn receive(&mut self, item: T) {
        self.arrived.push_back(item);
        if self.arrived.len() > INBOX_MAX {
            self.arrived.pop_front();
            self.dropped += 1;
        }
    }

    /// Messages dropped so far.
    pub fn dropped(&self) -> u64 {
        self.dropped
    }

    /// Messages that arrived and haven't been taken yet.
    pub fn arrived(&self) -> usize {
        self.arrived.len()
    }

    /// Once a frame: what the node outputs.
    pub fn deliver(&mut self, mode: Deliver) -> Delivery<T> {
        if self.pulsed {
            self.pulsed = false;
            let waiting = if mode == Deliver::Every { self.queue.len() + self.arrived.len() } else { 0 };
            return Delivery { received: false, item: None, batch: Vec::new(), dropped: self.dropped, waiting };
        }
        // The batch and the queue hold the same items, as the TypeScript's arrays hold the same
        // objects: a `Value` clone shares its array or object.
        let batch: Vec<T> = self.arrived.drain(..).collect();
        if mode == Deliver::Every {
            self.queue.extend(batch.iter().cloned());
            let over = self.queue.len().saturating_sub(INBOX_MAX);
            self.queue.drain(..over);
            self.dropped += over as u64;
            let item = self.queue.pop_front();
            let received = item.is_some();
            self.pulsed = received;
            return Delivery { received, item, batch, dropped: self.dropped, waiting: self.queue.len() };
        }
        // Switching back to Latest lets the backlog go.
        self.queue.clear();
        let received = !batch.is_empty();
        self.pulsed = received;
        Delivery { received, item: batch.last().cloned(), batch, dropped: self.dropped, waiting: 0 }
    }
}

/// inbox.test.ts, case for case.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::trigger::EdgeState;

    #[test]
    fn latest_takes_the_newest_of_a_burst_pulses_for_a_repeat_and_keeps_the_batch() {
        let mut b = Inbox::default();
        let d = b.deliver(Deliver::Latest);
        assert!(!d.received && d.batch.is_empty());
        for s in ["a", "b", "c"] {
            b.receive(s);
        }
        let d = b.deliver(Deliver::Latest);
        assert_eq!((d.received, d.item, d.batch), (true, Some("c"), vec!["a", "b", "c"]));
        assert!(!b.deliver(Deliver::Latest).received);
        b.receive("c"); // the same value again: still a message
        let d = b.deliver(Deliver::Latest);
        assert_eq!((d.received, d.item), (true, Some("c")));
    }

    #[test]
    fn every_message_gives_a_burst_of_100_as_100_messages_in_order() {
        let mut b = Inbox::default();
        for i in 0..100 {
            b.receive(i);
        }
        let out: Vec<i32> = (0..220).filter_map(|_| b.deliver(Deliver::Every).item).collect();
        assert_eq!(out, (0..100).collect::<Vec<_>>());
        let d = b.deliver(Deliver::Every);
        assert_eq!((d.received, d.waiting, d.dropped), (false, 0, 0));
    }

    #[test]
    fn drops_the_oldest_past_the_limit_counts_them_and_never_grows_while_nothing_takes() {
        let mut b = Inbox::default();
        for i in 0..INBOX_MAX + 10 {
            b.receive(i);
        }
        assert_eq!((b.arrived(), b.dropped()), (INBOX_MAX, 10));
        let d = b.deliver(Deliver::Every);
        assert_eq!((d.item, d.waiting), (Some(10), INBOX_MAX - 1));
        for i in 0..20 {
            b.receive(1000 + i);
        }
        let d = b.deliver(Deliver::Every); // the low frame
        assert_eq!((d.received, d.dropped, d.waiting), (false, 10, INBOX_MAX - 1 + 20));
        assert_eq!(b.deliver(Deliver::Every).dropped, 10 + 20 - 1); // room for one more
    }

    #[test]
    fn switching_back_to_latest_lets_the_backlog_go() {
        let mut b = Inbox::default();
        for i in 0..5 {
            b.receive(i);
        }
        b.deliver(Deliver::Every);
        b.deliver(Deliver::Latest); // the low frame after a pulse
        let d = b.deliver(Deliver::Latest);
        assert_eq!((d.received, d.waiting), (false, 0));
        assert!(!b.deliver(Deliver::Every).received);
    }

    #[test]
    fn every_delivered_message_is_a_pulse_a_trigger_input_sees() {
        for mode in [Deliver::Every, Deliver::Latest] {
            let mut b = Inbox::default();
            let mut edges = EdgeState::default();
            let (mut delivered, mut fired) = (0, 0);
            for f in 0..40 {
                b.receive(f); // a message every frame: a steady stream, or a burst being drained
                let d = b.deliver(mode);
                delivered += usize::from(d.received);
                fired += usize::from(edges.rising("received", &Value::Bool(d.received)));
            }
            assert_eq!((delivered, fired), (20, 20));
        }
    }

    #[test]
    fn deliver_is_latest_unless_the_control_says_every() {
        assert_eq!(Deliver::from_control(&Value::Str("every".into())), Deliver::Every);
        for v in [Value::Undefined, Value::Str("Every".into()), Value::Str("latest".into()), Value::Num(1.0)] {
            assert_eq!(Deliver::from_control(&v), Deliver::Latest);
        }
    }
}
