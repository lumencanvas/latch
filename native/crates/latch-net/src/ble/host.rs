//! What a live host's Bluetooth runtime and the engine's thread share: each GATT operation in
//! flight and its answer once it lands, which links are up, and each device's listeners.
//!
//! The runtime's tasks file answers and notifications as they come; the engine's thread takes
//! them at a node's next frame ([`Filed::answer`], [`Filed::heard`]) or waits for one in a held
//! frame ([`Filed::wait`]). No radio here: the runtime (`live_ble.rs`) drives one and files what
//! it does.

use latch_core::net::{BleEvent, BleValue, DomError, Ticket};
use std::collections::{HashMap, HashSet};
use std::sync::{Condvar, Mutex, MutexGuard, PoisonError};

/// An operation in flight.
struct Asked {
    device: String,
    /// What it fails with if the link drops first, as the browser rejects a pending GATT
    /// operation; `None`: a connect, which a drop doesn't touch.
    on_drop: Option<DomError>,
}

#[derive(Default)]
struct Inner {
    next: Ticket,
    asked: HashMap<Ticket, Asked>,
    answers: HashMap<Ticket, Result<BleValue, DomError>>,
    up: HashSet<String>,
    /// Each listener's device and what it heard since it was last asked.
    listeners: HashMap<Ticket, (String, Vec<BleEvent>)>,
}

/// See the module's doc.
#[derive(Default)]
pub struct Filed {
    inner: Mutex<Inner>,
    landed: Condvar,
}

impl Filed {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A new operation on `device`, in flight until [`Filed::land`] (see [`Asked::on_drop`]).
    pub fn ask(&self, device: &str, on_drop: Option<DomError>) -> Ticket {
        let mut i = self.lock();
        i.next += 1;
        let t = i.next;
        i.asked.insert(t, Asked { device: device.to_owned(), on_drop });
        t
    }

    /// How operation `ticket` settled. The first answer stands: one a drop already failed keeps
    /// that failure.
    pub fn land(&self, ticket: Ticket, answer: Result<BleValue, DomError>) {
        let mut i = self.lock();
        if i.asked.remove(&ticket).is_some() {
            i.answers.insert(ticket, answer);
            self.landed.notify_all();
        }
    }

    /// `ticket`'s answer if it has landed (then it's forgotten).
    pub fn answer(&self, ticket: Ticket) -> Option<Result<BleValue, DomError>> {
        self.lock().answers.remove(&ticket)
    }

    /// The first of `tickets` to land, waiting for it. `None`: none of them is in flight or
    /// landed, so none ever will.
    pub fn wait(&self, tickets: &[Ticket]) -> Option<(Ticket, Result<BleValue, DomError>)> {
        let mut i = self.lock();
        loop {
            if let Some(&t) = tickets.iter().find(|t| i.answers.contains_key(t)) {
                return i.answers.remove(&t).map(|a| (t, a));
            }
            if !tickets.iter().any(|t| i.asked.contains_key(t)) {
                return None;
            }
            i = self.landed.wait(i).unwrap_or_else(PoisonError::into_inner);
        }
    }

    pub fn is_up(&self, device: &str) -> bool {
        self.lock().up.contains(device)
    }

    /// The link to `device` is up (its connect landed).
    pub fn link_up(&self, device: &str) {
        self.lock().up.insert(device.to_owned());
    }

    /// The link to `device` is gone (dropped, or let go): if it was up, its listeners hear it
    /// (`gattserverdisconnected`, once) and its operations in flight fail.
    pub fn link_down(&self, device: &str) {
        let mut i = self.lock();
        if !i.up.remove(device) {
            return;
        }
        for (d, heard) in i.listeners.values_mut() {
            if d == device {
                heard.push(BleEvent::Drop);
            }
        }
        let failed: Vec<(Ticket, DomError)> = i
            .asked
            .iter()
            .filter(|(_, a)| a.device == device)
            .filter_map(|(&t, a)| a.on_drop.clone().map(|e| (t, e)))
            .collect();
        for (t, e) in failed {
            i.asked.remove(&t);
            i.answers.insert(t, Err(e));
        }
        self.landed.notify_all();
    }

    /// A notification from `device`'s characteristic `characteristic`, while its link is up.
    pub fn notify(&self, device: &str, characteristic: &str, bytes: &[u8]) {
        let mut i = self.lock();
        if !i.up.contains(device) {
            return;
        }
        for (d, heard) in i.listeners.values_mut() {
            if d == device {
                heard.push(BleEvent::Notify { characteristic: characteristic.to_owned(), bytes: bytes.to_vec() });
            }
        }
    }

    pub fn listen(&self, device: &str) -> Ticket {
        let mut i = self.lock();
        i.next += 1;
        let t = i.next;
        i.listeners.insert(t, (device.to_owned(), Vec::new()));
        t
    }

    pub fn heard(&self, listener: Ticket) -> Vec<BleEvent> {
        self.lock().listeners.get_mut(&listener).map(|(_, h)| std::mem::take(h)).unwrap_or_default()
    }

    pub fn unlisten(&self, listener: Ticket) {
        self.lock().listeners.remove(&listener);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::Duration;

    fn gone() -> DomError {
        DomError::new("NetworkError", "gone")
    }

    #[test]
    fn answers_land_once_and_are_taken_once() {
        let f = Filed::default();
        let a = f.ask("d", Some(gone()));
        assert_eq!(f.answer(a), None);
        f.land(a, Ok(BleValue::Done));
        f.land(a, Err(gone()));
        assert_eq!(f.answer(a), Some(Ok(BleValue::Done)), "the first answer stands");
        assert_eq!(f.answer(a), None, "then it's forgotten");
        assert_eq!(f.wait(&[a]), None, "nothing in flight: a wait can't hold for good");
    }

    #[test]
    fn a_held_frame_waits_for_the_first_of_its_answers() {
        let f = Arc::new(Filed::default());
        let (a, b) = (f.ask("d", None), f.ask("d", None));
        let g = f.clone();
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(30));
            g.land(b, Ok(BleValue::Bytes(vec![1])));
        });
        assert_eq!(f.wait(&[a, b]), Some((b, Ok(BleValue::Bytes(vec![1])))));
        t.join().unwrap();
        f.land(a, Ok(BleValue::Done));
        assert_eq!(f.wait(&[a]), Some((a, Ok(BleValue::Done))));
    }

    #[test]
    fn a_drop_is_heard_once_and_fails_what_is_in_flight_but_a_connect() {
        let f = Filed::default();
        let l = f.listen("d");
        let other = f.listen("e");
        f.notify("d", "c", &[1]);
        assert_eq!(f.heard(l), [], "no link, nothing heard");
        f.link_up("d");
        assert!(f.is_up("d") && !f.is_up("e"));
        f.notify("d", "c", &[2]);
        let (read, connect) = (f.ask("d", Some(gone())), f.ask("d", None));
        let elsewhere = f.ask("e", Some(gone()));
        f.link_down("d");
        f.link_down("d");
        assert_eq!(f.heard(l), [BleEvent::Notify { characteristic: "c".into(), bytes: vec![2] }, BleEvent::Drop]);
        assert_eq!(f.heard(other), []);
        assert_eq!(f.answer(read), Some(Err(gone())));
        f.land(read, Ok(BleValue::Bytes(vec![9])));
        assert_eq!(f.answer(read), None, "failed by the drop: what lands after is dropped");
        assert_eq!(f.answer(connect), None, "a connect goes on");
        assert_eq!(f.answer(elsewhere), None);
        assert!(!f.is_up("d"));
        f.unlisten(l);
        f.link_up("d");
        f.link_down("d");
        assert_eq!(f.heard(l), []);
    }
}
