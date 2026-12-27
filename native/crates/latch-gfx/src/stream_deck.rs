//! Stream Deck (`registry/inputs/stream-deck/node.ts`, `services/hardware/streamDeck.ts`): an
//! Elgato Stream Deck as a control surface, through the host's deck calls ([`Net::deck_request`]
//! and the rest).
//!
//! The decks the service opened are shared by every node ([`DeckTable`], the module's `decks`),
//! kept by the place of the node that chose each (its flow and its id there), for the session:
//! Stop blanks the keys, and a deck goes only when its node does. Calls to a deck end later (a USB
//! write takes its time), so what the service sets going carries on in later frames as each call
//! ends: a round of key colours sends one key, waits for it, then the next; a reopen lists the
//! decks the site may open, then takes one or closes each. Those chains are [`Step`]s, taken in
//! the order their calls were made.
//!
//! Where the app is around the flow (a page), it holds the decks ([`Net::deck_held`]): each node's is
//! followed here ([`Decks::follow`]), and choosing, reopening and closing are the app's.
//!
//! One addition the browser hasn't: a host given its deck up front ([`Net::deck_chosen_up_front`])
//! answers the chooser for a node without a deck, at its first frame and then every
//! [`REOPEN_INTERVAL_MS`] while none is found, as if the button were clicked.

use crate::fx::VisualGc;
use crate::presets::{self, Preset};
use crate::probe::Probe;
use indexmap::IndexMap;
use latch_core::colors::to_colors;
use latch_core::net::{DeckEvent, DeckInfo, Net, NoNet, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use std::collections::VecDeque;
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};

/// The source as-is, at the size the target has (`PASS`).
static PASS: LazyLock<&'static Preset> =
    LazyLock::new(|| presets::node_shader("stream-deck").expect("stream-deck's shader"));

/// Which node last chose a deck (`OWNER_KEY`): `${flow}:${node}`, kept across reloads. Only that
/// node may reopen the deck without a click.
const OWNER_KEY: &str = "latch:stream-deck-owner";
/// How often to look for an already-allowed deck while none is open (`REOPEN_INTERVAL_MS`).
pub const REOPEN_INTERVAL_MS: f64 = 3000.0;
/// Panel images are sent at most this often, in seconds (`PANEL_INTERVAL`).
const PANEL_INTERVAL: f64 = 1.0 / 15.0;
/// Presses kept for a node that hasn't looked (`h.events`).
const MAX_EVENTS: usize = 64;

/// Where a node is kept: its flow's id and its id there (`resourceKey`).
type Place = (String, String);

/// `DeckHandle`: a deck the service opened.
struct Deck {
    /// Which opening this is: a chain set going on it finds it by this, and touches nothing once
    /// another has taken its place.
    serial: u64,
    handle: u64,
    model: String,
    keys: usize,
    /// Keys with a screen or a light (a Pedal's have none).
    can_show: bool,
    panel: Option<(u32, u32)>,
    pressed: Vec<bool>,
    /// Presses and releases since the node last looked: key, down.
    events: VecDeque<(u32, bool)>,
    error: Option<String>,
    /// The colours last sent, as `JSON.stringify` writes them ('' once something else was).
    sent: String,
    busy: bool,
    /// The app's: only followed here.
    held: bool,
}

impl Deck {
    /// `wrap(deck)`.
    fn wrap(info: DeckInfo, serial: u64) -> Deck {
        let keys = info.buttons.iter().map(|(i, _)| *i as usize + 1).max().unwrap_or(0);
        Deck {
            serial,
            handle: info.handle,
            model: info.model,
            keys,
            can_show: info.buttons.iter().any(|(_, lit)| *lit),
            panel: info.panel,
            pressed: vec![false; keys],
            events: VecDeque::new(),
            error: None,
            sent: String::new(),
            busy: false,
            held: false,
        }
    }

    /// The deck's `down`, `up` and `error` listeners.
    fn hear(&mut self, e: DeckEvent) {
        let (key, down) = match e {
            DeckEvent::Down(k) => (k, true),
            DeckEvent::Up(k) => (k, false),
            DeckEvent::Error(message) => {
                self.error = Some(message);
                return;
            }
        };
        let i = key as usize;
        if i >= self.pressed.len() {
            self.pressed.resize(i + 1, false);
        }
        self.pressed[i] = down;
        self.events.push_back((key, down));
        if self.events.len() > MAX_EVENTS {
            self.events.pop_front();
        }
    }
}

/// What the service does once a call ends.
enum Step {
    /// A reopen's listing came: take the one deck, or close each.
    Listed,
    /// The reopened deck's keys blanked: the reopen is over.
    Reopened,
    /// A reopen closing the decks it didn't take, one at a time: those left.
    Closing(Vec<u64>),
    /// A round of key colours: the deck it's for, and the next key.
    Round { serial: u64, handle: u64, per: Vec<[f64; 3]>, next: usize },
    /// A panel image sent.
    Panel(u64),
    /// A blank or a close: how it ends changes nothing.
    Ignored,
}

/// How a call ended: a listing with the decks it found, anything else with its error if it failed.
enum Ended {
    Listed(Vec<DeckInfo>),
    Done(Result<(), String>),
}

/// A reopen under way (`reopening`): for which place, and whether that place's node is still
/// there (an edit can remove it before the listing comes, as `resourceAlive` would then say).
struct Reopen {
    place: Place,
    alive: bool,
}

/// The module's state: the open decks by place (in the order opened), the reopen under way and
/// when the last began, and the calls waiting to end.
pub struct Decks {
    decks: IndexMap<Place, Deck>,
    reopening: Option<Reopen>,
    last_reopen: f64,
    waits: Vec<(Ticket, Step)>,
    serials: u64,
    /// The places of nodes disposed since: Stop blanks their decks, a delete doesn't (the app's
    /// node is out of its flow by then, so `peekDeck` finds nothing).
    disposed: Vec<Place>,
}

impl Default for Decks {
    fn default() -> Self {
        Decks {
            decks: IndexMap::new(),
            reopening: None,
            last_reopen: f64::NEG_INFINITY,
            waits: Vec::new(),
            serials: 0,
            disposed: Vec::new(),
        }
    }
}

impl Decks {
    /// What happened since the last look: the calls that ended carry their chains on (in the
    /// order made), then each open deck hears its keys.
    fn pump(&mut self, net: &mut dyn Net) {
        let mut i = 0;
        while i < self.waits.len() {
            let t = self.waits[i].0;
            let ended = match self.waits[i].1 {
                Step::Listed => net.deck_listed(t).map(Ended::Listed),
                _ => net.deck_done(t).map(Ended::Done),
            };
            let Some(ended) = ended else {
                i += 1;
                continue;
            };
            let (_, step) = self.waits.remove(i);
            match ended {
                Ended::Listed(found) => self.listed(net, found),
                Ended::Done(result) => self.step(net, step, result),
            }
        }
        for d in self.decks.values_mut() {
            for e in net.deck_events(d.handle) {
                d.hear(e);
            }
        }
    }

    fn wait(&mut self, t: Ticket, step: Step) {
        self.waits.push((t, step));
    }

    fn by_serial(&mut self, serial: u64) -> Option<&mut Deck> {
        self.decks.values_mut().find(|d| d.serial == serial)
    }

    /// A call's end, for the chain it was part of.
    fn step(&mut self, net: &mut dyn Net, step: Step, result: Result<(), String>) {
        match step {
            Step::Listed | Step::Ignored => {}
            Step::Reopened => self.reopening = None,
            Step::Closing(rest) => self.close_each(net, rest),
            Step::Round { serial, handle, per, next } => match result {
                Ok(()) if next < per.len() => {
                    let t = net.deck_fill_key(handle, next as u32, per[next]);
                    self.wait(t, Step::Round { serial, handle, per, next: next + 1 });
                }
                done => {
                    if let Some(d) = self.by_serial(serial) {
                        if let Err(e) = done {
                            d.error = Some(e);
                        }
                        d.busy = false;
                    }
                }
            },
            Step::Panel(serial) => {
                if let Some(d) = self.by_serial(serial) {
                    if let Err(e) = result {
                        d.error = Some(e);
                    }
                    d.busy = false;
                }
            }
        }
    }

    /// The reopen's listing: the one deck taken if no deck was opened meanwhile and its node is
    /// still there, else each closed.
    fn listed(&mut self, net: &mut dyn Net, mut found: Vec<DeckInfo>) {
        let place = self.reopening.as_ref().filter(|r| r.alive).map(|r| r.place.clone());
        let Some(place) = place.filter(|_| found.len() == 1 && self.decks.is_empty()) else {
            self.close_each(net, found.into_iter().map(|d| d.handle).collect());
            return;
        };
        let deck = found.remove(0);
        let handle = deck.handle;
        self.open(place, deck);
        let t = net.deck_clear(handle);
        self.wait(t, Step::Reopened);
    }

    /// Close these one at a time; then the reopen is over.
    fn close_each(&mut self, net: &mut dyn Net, mut rest: Vec<u64>) {
        if rest.is_empty() {
            self.reopening = None;
            return;
        }
        let t = net.deck_close(rest.remove(0));
        self.wait(t, Step::Closing(rest));
    }

    /// `adopt`'s wrapping: the deck kept for `place` (where it was, if one was).
    fn open(&mut self, place: Place, deck: DeckInfo) {
        self.serials += 1;
        self.decks.insert(place, Deck::wrap(deck, self.serials));
    }

    /// The deck the app has for the node now. What a deck new here heard before counts for which
    /// keys are held.
    fn follow(&mut self, net: &mut dyn Net, place: &Place, held: Option<DeckInfo>) {
        let handle = held.as_ref().map(|d| d.handle);
        if self.decks.get(place).map(|d| d.handle) == handle {
            return;
        }
        self.decks.shift_remove(place);
        let Some(info) = held else { return };
        self.open(place.clone(), info);
        let d = self.decks.get_mut(place).expect("opened");
        d.held = true;
        for e in net.deck_events(d.handle) {
            d.hear(e);
        }
    }

    /// `chooseDeck`, the node's button: the chooser, then the deck picked kept for the node, the
    /// one it had closed. The action awaits each call. Cancelled, nothing changes.
    fn choose(&mut self, net: &mut dyn Net, place: Place, owner: &str) {
        let Some(found) = net.deck_request() else { return };
        net.local_set(OWNER_KEY, owner);
        if let Some(old) = self.decks.get(&place).filter(|d| d.handle != found.handle) {
            let t = net.deck_close(old.handle);
            let _ = net.deck_wait(t);
        }
        let handle = found.handle;
        self.open(place, found);
        let t = net.deck_clear(handle);
        let _ = net.deck_wait(t);
    }

    /// `deckFor`'s look for a deck this site may already open, when the node has none: only while
    /// no deck is open at all (another node's can't be told apart from a free one), only for the
    /// node that chose last, and at most every [`REOPEN_INTERVAL_MS`].
    fn look(&mut self, net: &mut dyn Net, place: &Place, owner: &str, now: f64) {
        if self.reopening.is_none()
            && net.hid_supported()
            && self.decks.is_empty()
            && net.local_get(OWNER_KEY).as_deref() == Some(owner)
            && now - self.last_reopen >= REOPEN_INTERVAL_MS
        {
            self.reopening = Some(Reopen { place: place.clone(), alive: true });
            self.last_reopen = now;
            let t = net.deck_list();
            self.wait(t, Step::Listed);
        }
    }

    /// `showColors`: one colour per key (the last repeated), sent a key at a time when they
    /// change, while no other send is going.
    fn show_colors(&mut self, net: &mut dyn Net, place: &Place, colors: &[[f64; 3]]) {
        let Some(d) = self.decks.get_mut(place) else { return };
        let Some(last) = colors.last() else { return };
        if !d.can_show || d.busy {
            return;
        }
        let per: Vec<[f64; 3]> = (0..d.keys).map(|i| *colors.get(i).unwrap_or(last)).collect();
        let sent = json_of(&per);
        if sent == d.sent {
            return;
        }
        d.sent = sent;
        d.busy = true;
        let (serial, handle) = (d.serial, d.handle);
        // The round's first call is made at once; with no keys, the round is over at once.
        self.step(net, Step::Round { serial, handle, per, next: 0 }, Ok(()));
    }

    /// `showPanel`: a whole-panel image (RGBA, top row first), while no other send is going.
    fn show_panel(&mut self, net: &mut dyn Net, place: &Place, rgba: &[u8]) {
        let Some(d) = self.decks.get_mut(place) else { return };
        if !d.can_show || d.panel.is_none() || d.busy {
            return;
        }
        d.busy = true;
        d.sent.clear();
        let (serial, handle) = (d.serial, d.handle);
        let t = net.deck_fill_panel(handle, rgba);
        self.wait(t, Step::Panel(serial));
    }

    /// `blankDeck`: the keys cleared (Stop), what was sent forgotten.
    fn blank(&mut self, net: &mut dyn Net, place: &Place) {
        let Some(d) = self.decks.get_mut(place) else { return };
        d.sent.clear();
        let t = net.deck_clear(d.handle);
        self.wait(t, Step::Ignored);
    }
}

/// `JSON.stringify` of the colours, which the service compares.
fn json_of(per: &[[f64; 3]]) -> String {
    let list = per.iter().map(|c| Value::array(c.iter().map(|v| Value::Num(*v)).collect())).collect();
    latch_value::json::stringify(&Value::array(list)).unwrap_or_default()
}

fn lock(m: &Mutex<Decks>) -> MutexGuard<'_, Decks> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The engine's hold on the module: nodes keep a hold too, for their dispose.
#[derive(Default)]
pub struct DeckTable(Arc<Mutex<Decks>>);

impl Shared for DeckTable {
    fn between_frames(&mut self, net: &mut dyn Net, _now_ms: f64) {
        lock(&self.0).pump(net);
    }

    /// Stop: each node disposed blanks its deck (the state's dispose).
    fn dispose_all(&mut self, net: &mut dyn Net) {
        let mut decks = lock(&self.0);
        for place in std::mem::take(&mut decks.disposed) {
            decks.blank(net, &place);
        }
    }

    /// The lifecycle's gc: a deck whose node is gone is closed. A node disposed by the edit blanks
    /// its deck first only if it is still in its flow.
    fn gc_places(&mut self, alive: &dyn Fn(&str, &str) -> bool, net: &mut dyn Net) {
        let mut decks = lock(&self.0);
        for place in std::mem::take(&mut decks.disposed) {
            if alive(&place.0, &place.1) {
                decks.blank(net, &place);
            }
        }
        if let Some(r) = decks.reopening.as_mut() {
            r.alive &= alive(&r.place.0, &r.place.1);
        }
        let gone: Vec<Place> = decks.decks.keys().filter(|p| !alive(&p.0, &p.1)).cloned().collect();
        for place in gone {
            let d = decks.decks.shift_remove(&place).expect("listed above");
            if d.held {
                continue;
            }
            let t = net.deck_close(d.handle);
            decks.wait(t, Step::Ignored);
        }
    }
}

/// The node (`streamDeckState`): the last key pressed, when the panel image was last sent,
/// whether this run has taken the deck's presses yet; the image's read-back; and its hold on
/// the decks, with where it is, for its dispose.
pub struct StreamDeck {
    key: f64,
    sent_at: f64,
    listening: bool,
    probe: Probe,
    table: Option<(Arc<Mutex<Decks>>, Option<Place>)>,
    /// When the host's up-front chooser was last asked for this node.
    asked_at: f64,
}

impl Default for StreamDeck {
    fn default() -> Self {
        StreamDeck {
            key: -1.0,
            sent_at: f64::NEG_INFINITY,
            listening: false,
            probe: Probe::default(),
            table: None,
            asked_at: f64::NEG_INFINITY,
        }
    }
}

impl Node for StreamDeck {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let table = ctx.shared::<DeckTable>().0.clone();
        let place = ctx.place().map(|(f, n)| (f.to_owned(), n.to_owned()));
        let owner = format!("{}:{}", ctx.flow_of_node().unwrap_or(""), ctx.node_id);
        let node = ctx.node_id.to_owned();
        self.table = Some((table.clone(), place.clone()));
        let mut choose = ctx.take_press("choose");
        let mut decks = lock(&table);
        let held = ctx.net().and_then(|n| n.deck_held(&node));
        // A host that picks the deck itself: as if clicked, while the node has none.
        let up_front = ctx.net().is_some_and(|n| n.deck_chosen_up_front())
            && place.as_ref().is_some_and(|p| !decks.decks.contains_key(p));
        if up_front && !choose {
            let now = ctx.performance_now();
            if now - self.asked_at >= REOPEN_INTERVAL_MS {
                self.asked_at = now;
                choose = true;
            }
        }
        let mut no_net = NoNet;
        {
            let net: &mut dyn Net = match ctx.net() {
                Some(n) => n,
                None => &mut no_net,
            };
            // What settled before the frame, then the button (its action runs before the node).
            decks.pump(net);
            if let (Some(held), Some(p)) = (&held, &place) {
                decks.follow(net, p, held.clone());
            } else if let (true, Some(p)) = (choose, &place) {
                decks.choose(net, p.clone(), &owner);
            }
        }
        // `deckFor`: the node's deck, else a look for one (reading the clock as it does).
        let open = place.as_ref().filter(|p| decks.decks.contains_key(*p));
        if let (None, Some(p), None) = (open, &place, &held) {
            let now = ctx.performance_now();
            let net: &mut dyn Net = match ctx.net() {
                Some(n) => n,
                None => &mut no_net,
            };
            decks.look(net, p, &owner, now);
        }
        let (mut down, mut up) = (false, false);
        if let Some(p) = open.cloned() {
            let d = decks.decks.get_mut(&p).expect("open");
            // Presses made while stopped (or before this run first saw the deck) don't fire.
            if !self.listening {
                self.listening = true;
                d.events.clear();
            }
            for (key, pressed) in d.events.drain(..) {
                if pressed {
                    down = true;
                    self.key = f64::from(key);
                } else {
                    up = true;
                }
            }
            let panel = d.panel;
            let source = ctx.inputs.get("source").is_some_and(Value::truthy);
            if let (true, Some((w, h))) = (source, panel) {
                // Read the image back at the panel's size (a frame or two late), then send it.
                let data = self.probe.texture(ctx, w, h, &PASS, Vec::new()).data;
                if let Some(data) = data.filter(|_| ctx.total_time - self.sent_at >= PANEL_INTERVAL) {
                    self.sent_at = ctx.total_time;
                    let row = w as usize * 4;
                    // GPU rows are bottom first.
                    let flipped: Vec<u8> = data.chunks(row).rev().flatten().copied().collect();
                    let net: &mut dyn Net = match ctx.net() {
                        Some(n) => n,
                        None => &mut no_net,
                    };
                    decks.show_panel(net, &p, &flipped);
                }
            } else if let Some(colors) = ctx.inputs.get("colors").filter(|c| !matches!(c, Value::Undefined)) {
                let colors = to_colors(colors);
                let net: &mut dyn Net = match ctx.net() {
                    Some(n) => n,
                    None => &mut no_net,
                };
                decks.show_colors(net, &p, &colors);
            }
        }
        let d = open.and_then(|p| decks.decks.get(p));
        let mut out = Outputs::new();
        out.insert("down".into(), Value::Num(if down { 1.0 } else { 0.0 }));
        out.insert("up".into(), Value::Num(if up { 1.0 } else { 0.0 }));
        out.insert("key".into(), Value::Num(self.key));
        let pressed = d.map(|d| d.pressed.iter().map(|p| Value::Bool(*p)).collect()).unwrap_or_default();
        out.insert("pressed".into(), Value::array(pressed));
        out.insert("keys".into(), Value::Num(d.map_or(0.0, |d| d.keys as f64)));
        out.insert("model".into(), Value::from(d.map_or("choose a Stream Deck", |d| d.model.as_str())));
        out.insert("error".into(), Value::from(d.and_then(|d| d.error.as_deref()).unwrap_or("")));
        Ok(out)
    }

    /// The state's dispose blanks the node's deck, at Stop ([`DeckTable`]); the image's reader
    /// goes too.
    fn dispose(&mut self, net: &mut dyn Net) {
        self.probe.dispose(net);
        if let Some((table, Some(place))) = self.table.take() {
            lock(&table).disposed.push(place);
        }
    }
}

pub const NODES: &[Ported] = &[Ported::new::<StreamDeck>("stream-deck")];

#[cfg(test)]
mod tests {
    use super::*;

    fn info(handle: u64, keys: u32) -> DeckInfo {
        DeckInfo { handle, model: "Mini".into(), buttons: (0..keys).map(|i| (i, true)).collect(), panel: None }
    }

    #[test]
    fn keeps_the_last_64_presses() {
        let mut d = Deck::wrap(info(1, 6), 1);
        for i in 0..70 {
            d.hear(DeckEvent::Down(i % 6));
        }
        assert_eq!(d.events.len(), 64);
        assert_eq!(d.events[0], (0, true));
        d.hear(DeckEvent::Error("gone".into()));
        assert_eq!(d.error.as_deref(), Some("gone"));
    }

    #[test]
    fn a_deck_without_keys_ends_its_round_at_once() {
        let mut decks = Decks::default();
        let place: Place = ("F".into(), "n".into());
        decks.open(place.clone(), info(1, 0));
        decks.decks[0].can_show = true;
        decks.show_colors(&mut NoNet, &place, &[[1.0, 2.0, 3.0]]);
        assert!(!decks.decks[0].busy);
        assert!(decks.waits.is_empty());
    }

    /// A host with decks that logs each call, every call ending at the next [`Log::end_all`].
    #[derive(Default)]
    struct Log {
        calls: Vec<String>,
        allowed: Vec<u64>,
        hid: bool,
        owner: Option<String>,
        waiting: Vec<Ticket>,
        ended: Vec<Ticket>,
        lists: Vec<(Ticket, Vec<DeckInfo>)>,
        tickets: Ticket,
        /// A host that picks the deck itself, and what its chooser finds.
        up_front: bool,
        found: Option<DeckInfo>,
    }

    impl Log {
        fn call(&mut self, c: String) -> Ticket {
            self.calls.push(c);
            self.tickets += 1;
            self.waiting.push(self.tickets);
            self.tickets
        }
        fn end_all(&mut self) {
            self.ended.append(&mut self.waiting);
        }
    }

    impl Net for Log {
        fn connection(&mut self, _: &str) -> Option<&mut dyn latch_core::net::Connection> {
            None
        }
        fn listener_connection(&mut self, _: u64) -> Option<&mut dyn latch_core::net::Connection> {
            None
        }
        fn take(&mut self, _: u64) -> Vec<latch_core::net::Message> {
            Vec::new()
        }
        fn unlisten(&mut self, _: u64) {}
        fn settled(&mut self, _: Ticket) -> Option<latch_core::net::Settled> {
            None
        }
        fn fetch(&mut self, _: latch_core::net::Request) -> Ticket {
            0
        }
        fn fetched(&mut self, _: Ticket) -> Option<latch_core::net::Fetched> {
            None
        }
        fn cancel(&mut self, _: Ticket) {}
        fn answered(&mut self, _: Ticket) -> Option<Result<Value, String>> {
            None
        }
        fn socket_open(&mut self, _: &str, _: Option<&str>) -> Ticket {
            0
        }
        fn socket_events(&mut self, _: Ticket) -> Vec<latch_core::net::SocketEvent> {
            Vec::new()
        }
        fn socket_send(&mut self, _: Ticket, _: &[u8]) {}
        fn socket_close(&mut self, _: Ticket) {}
        fn hid_supported(&self) -> bool {
            self.hid
        }
        fn deck_list(&mut self) -> Ticket {
            let found = self.allowed.iter().map(|&h| info(h, 6)).collect();
            let t = self.call("list".into());
            self.lists.push((t, found));
            t
        }
        fn deck_listed(&mut self, t: Ticket) -> Option<Vec<DeckInfo>> {
            let at = self.ended.iter().position(|&e| e == t)?;
            self.ended.remove(at);
            let at = self.lists.iter().position(|(l, _)| *l == t).expect("a listing");
            Some(self.lists.remove(at).1)
        }
        fn deck_clear(&mut self, deck: u64) -> Ticket {
            self.call(format!("clear {deck}"))
        }
        fn deck_close(&mut self, deck: u64) -> Ticket {
            self.call(format!("close {deck}"))
        }
        fn deck_done(&mut self, t: Ticket) -> Option<Result<(), String>> {
            let at = self.ended.iter().position(|&e| e == t)?;
            self.ended.remove(at);
            Some(Ok(()))
        }
        fn local_get(&self, _: &str) -> Option<String> {
            self.owner.clone()
        }
        fn deck_request(&mut self) -> Option<DeckInfo> {
            self.calls.push("request".into());
            self.found.clone()
        }
        fn deck_chosen_up_front(&self) -> bool {
            self.up_front
        }
    }

    struct At(f64);

    impl latch_core::Clock for At {
        fn date_now(&mut self) -> f64 {
            self.0
        }
        fn performance_now(&mut self) -> f64 {
            self.0
        }
    }

    /// The node `a` of flow `F` run once, at `now` ms.
    fn frame(node: &mut StreamDeck, net: &mut Log, shared: &mut latch_core::shared::SharedState, now: f64) {
        let (inputs, controls) = (latch_value::Map::new(), latch_value::Map::new());
        let (mut edges, mut random, mut clock) = (latch_core::EdgeState::default(), latch_core::Rng::new(0), At(now));
        let errors = latch_core::errors::ErrorEvents::new();
        let env = latch_core::Env {
            delta_time: 0.016,
            total_time: now / 1000.0,
            frame_count: 1.0,
            random: &mut random,
            clock: &mut clock,
            errors: &errors,
            shared,
            net,
        };
        let mut ctx = Ctx::running("a", &inputs, &controls, None, &mut edges, env).at(Some(("F", "a")));
        node.run(&mut ctx).unwrap();
    }

    /// `latch run --stream-deck`: the chooser asked at the first frame, again every few seconds
    /// while it finds none, never once the node has a deck; a browser's host never asks.
    #[test]
    fn a_host_that_picks_the_deck_asks_without_a_click() {
        let (mut node, mut shared) = (StreamDeck::default(), latch_core::shared::SharedState::new());
        let mut net = Log { up_front: true, ..Log::default() };
        frame(&mut node, &mut net, &mut shared, 0.0);
        frame(&mut node, &mut net, &mut shared, 2999.0);
        net.found = Some(info(5, 6));
        frame(&mut node, &mut net, &mut shared, 3000.0);
        frame(&mut node, &mut net, &mut shared, 9000.0);
        assert_eq!(net.calls, ["request", "request", "clear 5"]);

        let (mut node, mut shared) = (StreamDeck::default(), latch_core::shared::SharedState::new());
        let mut net = Log { found: Some(info(5, 6)), ..Log::default() };
        frame(&mut node, &mut net, &mut shared, 0.0);
        assert!(net.calls.is_empty());
    }

    fn place(node: &str) -> Place {
        ("F".into(), node.into())
    }

    /// A node removed by an edit: its deck closed, not blanked first (the app's node is out of
    /// its flow by then); a node still there that was disposed is blanked.
    #[test]
    fn an_edit_closes_the_decks_of_nodes_gone() {
        let mut table = DeckTable::default();
        let mut net = Log::default();
        {
            let mut decks = lock(&table.0);
            decks.open(place("a"), info(1, 6));
            decks.open(place("b"), info(2, 6));
            decks.disposed = vec![place("a"), place("b")];
        }
        table.gc_places(&|_, n| n == "b", &mut net);
        assert_eq!(net.calls, ["clear 2", "close 1"]);
        let decks = lock(&table.0);
        assert_eq!(decks.decks.keys().cloned().collect::<Vec<_>>(), [place("b")]);
        assert!(decks.disposed.is_empty());
    }

    /// A reopen whose node an edit removed before the listing came closes what it found.
    #[test]
    fn a_reopen_for_a_node_gone_takes_nothing() {
        let mut table = DeckTable::default();
        let mut net = Log { hid: true, owner: Some("F:a".into()), allowed: vec![7], ..Log::default() };
        lock(&table.0).look(&mut net, &place("a"), "F:a", 0.0);
        assert_eq!(net.calls, ["list"]);
        table.gc_places(&|_, _| false, &mut net);
        net.end_all();
        lock(&table.0).pump(&mut net);
        assert_eq!(net.calls, ["list", "close 7"]);
        assert!(lock(&table.0).decks.is_empty());
        net.end_all();
        lock(&table.0).pump(&mut net);
        assert!(lock(&table.0).reopening.is_none());
    }

    /// No look without WebHID, or while another node's deck is open; a deck chosen while the
    /// listing was on its way stays, and what was found is closed.
    #[test]
    fn looks_only_when_no_deck_is_open() {
        let mut decks = Decks::default();
        let mut net = Log { owner: Some("F:a".into()), allowed: vec![7], ..Log::default() };
        decks.look(&mut net, &place("a"), "F:a", 0.0);
        assert!(net.calls.is_empty(), "no WebHID");
        net.hid = true;
        decks.open(place("b"), info(1, 6));
        decks.look(&mut net, &place("a"), "F:a", 0.0);
        assert!(net.calls.is_empty(), "another node's deck is open");
        decks.decks.clear();
        decks.look(&mut net, &place("a"), "F:a", 0.0);
        decks.open(place("a"), info(2, 6));
        net.end_all();
        decks.pump(&mut net);
        assert_eq!(net.calls, ["list", "close 7"]);
        assert_eq!(decks.decks[0].handle, 2);
    }

    #[test]
    fn colours_as_the_service_compares_them() {
        assert_eq!(json_of(&[[255.0, 0.0, 0.5]]), "[[255,0,0.5]]");
    }
}
