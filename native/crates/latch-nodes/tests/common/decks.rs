//! Stream Decks as tests/helpers/fakeStreamDeck.ts scripts them, played back: the decks plugged
//! in, the handles the library gave out (numbered from 1, as made), the keys pressed, and how each
//! call that waited for a frame ended, as the recording logged it (`deckSettled`, in the order the
//! calls were made). An action's calls (`deck_wait`) end at once, as the fake's do while the runner
//! awaits the action; what they end with is never looked at (the service catches it).

use latch_core::net::{DeckEvent, DeckInfo, Ticket};
use serde_json::Value as J;
use std::collections::{HashMap, VecDeque};

struct Device {
    model: String,
    keys: u32,
    /// Its keys show something (a `feedbackType` other than `none`).
    lit: bool,
    panel: Option<(u32, u32)>,
    /// The page may open it without asking (`getStreamDecks()` lists it).
    allowed: bool,
}

struct Handle {
    device: usize,
    closed: bool,
    /// What it heard and the node hasn't taken.
    heard: Vec<DeckEvent>,
}

#[derive(Default)]
pub struct ReplayDecks {
    devices: Vec<Device>,
    handles: Vec<Handle>,
    /// The deck the chooser picks (1-based), none when it's cancelled.
    pick: Option<usize>,
    /// Calls waiting for their end, oldest first.
    waiting: VecDeque<Ticket>,
    /// Ends recorded and not yet taken.
    ended: HashMap<Ticket, Result<(), String>>,
    /// Listings, by ticket: the handles they gave out.
    lists: HashMap<Ticket, Vec<DeckInfo>>,
    tickets: Ticket,
}

impl ReplayDecks {
    /// A story's deck event, or how a call ended; false for any other event.
    pub fn apply(&mut self, e: &J) -> bool {
        if let Some(s) = e.get("deckPlug") {
            let panel = match s.get("panel") {
                None => Some((360, 216)),
                Some(J::Null) => None,
                Some(p) => Some((size(&p[0]), size(&p[1]))),
            };
            self.devices.push(Device {
                model: s.get("model").and_then(J::as_str).unwrap_or("Stream Deck MK.2").to_owned(),
                keys: s.get("keys").map_or(15, size),
                lit: s.get("feedback").and_then(J::as_str).unwrap_or("lcd") != "none",
                panel,
                allowed: false,
            });
        } else if let Some(n) = e.get("deckAllow") {
            let d = self.device(n);
            self.devices[d].allowed = true;
        } else if let Some(n) = e.get("deckPick") {
            self.pick = (!n.is_null()).then(|| self.device(n) + 1);
        } else if e.get("deckFail").is_some() {
            // The fake's to apply; how each call ended is logged as `deckSettled`.
        } else if let Some(k) = e.get("deckKey") {
            let key = size(k);
            let up = e.get("up").is_some();
            self.tell(e, &if up { DeckEvent::Up(key) } else { DeckEvent::Down(key) });
        } else if let Some(m) = e.get("deckError") {
            let message = m.as_str().expect("an error's message").to_owned();
            self.tell(e, &DeckEvent::Error(message));
        } else if let Some(fail) = e.get("deckSettled") {
            let t = self.waiting.pop_front().expect("recording: a deck call ended that no node made");
            self.ended.insert(t, fail.as_str().map_or(Ok(()), |m| Err(m.to_owned())));
        } else {
            return false;
        }
        true
    }

    /// The deck a story names, by its number (from 1, as plugged in).
    fn device(&self, n: &J) -> usize {
        let n = n.as_u64().expect("a deck's number") as usize;
        assert!((1..=self.devices.len()).contains(&n), "story: no Stream Deck {n} plugged in");
        n - 1
    }

    /// Every open handle on the event's deck (`deck`, else 1) hears it.
    fn tell(&mut self, e: &J, event: &DeckEvent) {
        let d = self.device(e.get("deck").unwrap_or(&J::from(1)));
        for h in self.handles.iter_mut().filter(|h| h.device == d && !h.closed) {
            h.heard.push(event.clone());
        }
    }

    fn handle(&mut self, device: usize) -> DeckInfo {
        self.handles.push(Handle { device, closed: false, heard: Vec::new() });
        let d = &self.devices[device];
        DeckInfo {
            handle: self.handles.len() as u64,
            model: d.model.clone(),
            buttons: (0..d.keys).map(|i| (i, d.lit)).collect(),
            panel: d.panel,
        }
    }

    pub fn request(&mut self) -> Option<DeckInfo> {
        let d = self.pick? - 1;
        self.devices[d].allowed = true;
        Some(self.handle(d))
    }

    pub fn list(&mut self) -> Ticket {
        let allowed: Vec<usize> = (0..self.devices.len()).filter(|&d| self.devices[d].allowed).collect();
        let found = allowed.into_iter().map(|d| self.handle(d)).collect();
        let t = self.call();
        self.lists.insert(t, found);
        t
    }

    pub fn listed(&mut self, t: Ticket) -> Option<Vec<DeckInfo>> {
        self.ended.remove(&t)?.expect("a listing never fails");
        self.lists.remove(&t)
    }

    pub fn events(&mut self, deck: u64) -> Vec<DeckEvent> {
        std::mem::take(&mut self.handles[deck as usize - 1].heard)
    }

    /// A call to a deck: it waits for its end.
    pub fn call(&mut self) -> Ticket {
        self.tickets += 1;
        self.waiting.push_back(self.tickets);
        self.tickets
    }

    pub fn close(&mut self, deck: u64) -> Ticket {
        self.handles[deck as usize - 1].closed = true;
        self.call()
    }

    pub fn done(&mut self, t: Ticket) -> Option<Result<(), String>> {
        self.ended.remove(&t)
    }

    /// An action's call: it ends at once.
    pub fn wait(&mut self, t: Ticket) -> Result<(), String> {
        let at = self.waiting.iter().position(|&w| w == t).expect("an action waits for a call it made");
        self.waiting.remove(at);
        Ok(())
    }
}

fn size(n: &J) -> u32 {
    u32::try_from(n.as_u64().expect("a whole number")).expect("a size")
}
