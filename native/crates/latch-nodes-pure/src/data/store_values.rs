//! Store's values: src/renderer/services/data/store.ts
//!
//! Kept in the host's table ([`Net::store_get`] and the rest: IndexedDB's `store` table in the
//! app) so they outlive a run, per flow or shared by all flows. Reads are synchronous from a cache
//! filled on first use; writes update the cache at once (every Store with that name sees them next
//! frame) and reach the table 200 ms after the first unsaved change, the latest value winning, or
//! on Stop. The cache outlives Stop, as the module's does.
//!
//! The write timer runs on the timer clock (the frame's total time), checked as a Store runs and
//! while a live host waits between frames, as the page's fires on its own.
//!
//! A host with a cache of its own ([`Net::store_shared`]: the browser's page, whose TypeScript
//! Store nodes read it too) is asked each time instead, and nothing is kept here.
//!
//! Not ported: `forgetFlowValues`, which the app runs when a flow is deleted, an editor action.

use indexmap::IndexMap;
use latch_core::net::{Net, StoreEntry as Entry, StoreRead, Ticket};
use latch_core::shared::Shared;
use latch_value::Value;

/// `MAX_CACHED_KEYS`: names kept in memory; the least recently used beyond this are dropped,
/// never one whose write is waiting.
pub const MAX_CACHED_KEYS: usize = 500;
/// `WRITE_DELAY_MS`.
pub const WRITE_DELAY_MS: f64 = 200.0;

/// What `writeStored` says of a value it can't keep.
pub const CANT_STORE: &str = "can't store this kind of value (only text, numbers, lists, objects, bytes)";

/// `idOf(scope, key)`: a separator no flow id or name holds.
pub fn id_of(scope: &str, key: &str) -> String {
    format!("{scope}\u{1f}{key}")
}

/// A cached entry and which one it is: an entry dropped and made again is another, as each is
/// its own object in the app (a read begun for the old one lands on it, not the new).
struct Cached {
    serial: u64,
    entry: Entry,
}

/// A write waiting for the table.
struct Write {
    value: Value,
    remove: bool,
}

/// `storable(v)`: text, numbers, true/false, null, byte arrays, and plain lists and objects of
/// those (not too deep). Not textures, functions, audio nodes or `undefined`.
pub fn storable(v: &Value, depth: u32) -> bool {
    match v {
        Value::Null | Value::Str(_) | Value::Bool(_) | Value::Num(_) => true,
        _ if depth > 32 => false,
        Value::Bytes(_) | Value::F32(_) | Value::Blob(_) => true,
        Value::Array(a) => a.iter().all(|x| storable(x, depth + 1)),
        Value::Object(o) => o.values().all(|x| storable(x, depth + 1)),
        Value::Undefined | Value::Opaque(_) => false,
    }
}

/// Every Store's values, and the writes and reads under way.
#[derive(Default)]
pub struct StoreValues {
    /// Least recently used first.
    cache: IndexMap<String, Cached>,
    serials: u64,
    /// In the order first changed (a later change keeps its place, as a `Map`'s `set` does).
    pending: IndexMap<String, Write>,
    /// When the first unsaved change was made, on the timer clock: the write timer is set.
    timer: Option<f64>,
    /// Reads under way: the ticket, the id and which entry.
    reads: Vec<(Ticket, String, u64)>,
}

impl StoreValues {
    /// What arrived before the frame, in the order the page has it: the write timer if it's due
    /// (it fires before the frame's events), then the table's answers.
    pub fn pump(&mut self, net: &mut dyn Net, timer_now: f64) {
        if let Some(since) = self.timer
            && ((timer_now - since) * 1e6).round() / 1e6 >= WRITE_DELAY_MS
        {
            self.flush(net);
        }
        self.land(net);
    }

    /// `load(id, e)` as it ends, for each read the table has answered.
    fn land(&mut self, net: &mut dyn Net) {
        let mut i = 0;
        while i < self.reads.len() {
            let (ticket, _, _) = self.reads[i];
            let Some(read) = net.store_got(ticket) else {
                i += 1;
                continue;
            };
            let (_, id, serial) = self.reads.remove(i);
            // A read for an entry dropped since lands on nothing anyone holds.
            let pending = self.pending.contains_key(&id);
            let Some(c) = self.cache.get_mut(&id).filter(|c| c.serial == serial) else { continue };
            let e = &mut c.entry;
            // A write made while loading wins over what was there.
            if !e.loaded && !pending {
                match read {
                    StoreRead::Row(v) => {
                        e.value = v;
                        e.exists = true;
                        e.version += 1.0;
                    }
                    StoreRead::Missing => {
                        e.value = Value::Undefined;
                        e.exists = false;
                    }
                    StoreRead::Failed => {}
                }
            }
            e.loaded = true;
        }
    }

    /// `load(id, e)` begun.
    fn load(&mut self, net: &mut dyn Net, id: &str, serial: u64) {
        let ticket = net.store_get(id);
        self.reads.push((ticket, id.to_owned(), serial));
    }

    /// `entry(scope, key)`: the cached entry (now the most recently used), or a new one loading.
    /// Its serial and, as it stands, the entry.
    fn entry(&mut self, net: &mut dyn Net, id: &str) -> (u64, Entry) {
        if let Some(i) = self.cache.get_index_of(id) {
            let last = self.cache.len() - 1;
            self.cache.move_index(i, last);
            let c = &self.cache[last];
            return (c.serial, c.entry.clone());
        }
        self.serials += 1;
        let serial = self.serials;
        let entry = Entry { value: Value::Undefined, exists: false, loaded: false, version: 0.0 };
        self.cache.insert(id.to_owned(), Cached { serial, entry: entry.clone() });
        self.load(net, id, serial);
        if self.cache.len() > MAX_CACHED_KEYS {
            let keys: Vec<String> = self.cache.keys().cloned().collect();
            for old in keys {
                if self.cache.len() <= MAX_CACHED_KEYS {
                    break;
                }
                if !self.pending.contains_key(&old) {
                    self.cache.shift_remove(&old);
                }
            }
        }
        (serial, entry)
    }

    /// The entry under a name now, if it is still entry `serial` (a write may have dropped and made
    /// it again).
    pub fn now(&self, net: &mut dyn Net, scope: &str, key: &str, serial: u64) -> Option<Entry> {
        if let Some(s) = net.store_shared() {
            return Some(s.read(scope, key));
        }
        self.cache.get(&id_of(scope, key)).filter(|c| c.serial == serial).map(|c| c.entry.clone())
    }

    /// `readStored(scope, key)`: its serial and the entry.
    pub fn read(&mut self, net: &mut dyn Net, scope: &str, key: &str) -> (u64, Entry) {
        if let Some(s) = net.store_shared() {
            return (0, s.read(scope, key));
        }
        self.entry(net, &id_of(scope, key))
    }

    /// The entry `entry` handed out, changed: the cache's, if it's still there.
    fn change(&mut self, id: &str, serial: u64, f: impl FnOnce(&mut Entry)) {
        if let Some(c) = self.cache.get_mut(id).filter(|c| c.serial == serial) {
            f(&mut c.entry);
        }
    }

    /// `writeStored(scope, key, value)`: the reason when it can't be kept.
    pub fn write(
        &mut self,
        net: &mut dyn Net,
        scope: &str,
        key: &str,
        value: &Value,
        timer_now: f64,
    ) -> Option<String> {
        if let Some(s) = net.store_shared() {
            return s.write(scope, key, value);
        }
        if !storable(value, 0) {
            return Some(CANT_STORE.into());
        }
        let id = id_of(scope, key);
        let (serial, _) = self.entry(net, &id);
        self.change(&id, serial, |e| {
            e.value = value.clone();
            e.exists = true;
            e.loaded = true;
            e.version += 1.0;
        });
        self.queue(id, value.clone(), false, timer_now);
        None
    }

    /// `clearStored(scope, key)`.
    pub fn clear(&mut self, net: &mut dyn Net, scope: &str, key: &str, timer_now: f64) {
        if let Some(s) = net.store_shared() {
            return s.clear(scope, key);
        }
        let id = id_of(scope, key);
        let (serial, _) = self.entry(net, &id);
        self.change(&id, serial, |e| {
            e.value = Value::Undefined;
            e.exists = false;
            e.loaded = true;
            e.version += 1.0;
        });
        self.queue(id, Value::Undefined, true, timer_now);
    }

    /// `reloadStored(scope, key)`: read again, unless it isn't cached or a write is waiting.
    pub fn reload(&mut self, net: &mut dyn Net, scope: &str, key: &str) {
        if let Some(s) = net.store_shared() {
            return s.reload(scope, key);
        }
        let id = id_of(scope, key);
        if self.pending.contains_key(&id) {
            return;
        }
        let Some(c) = self.cache.get_mut(&id) else { return };
        c.entry.loaded = false;
        let serial = c.serial;
        self.load(net, &id, serial);
    }

    fn queue(&mut self, id: String, value: Value, remove: bool, timer_now: f64) {
        self.pending.insert(id, Write { value, remove });
        // At most WRITE_DELAY_MS after the first unsaved change, however often values change.
        self.timer.get_or_insert(timer_now);
    }

    /// `flushStore()`: every waiting write sent now, in order.
    pub fn flush(&mut self, net: &mut dyn Net) {
        self.timer = None;
        for (id, w) in std::mem::take(&mut self.pending) {
            if w.remove {
                net.store_delete(&id);
            } else {
                net.store_put(&id, &w.value);
            }
        }
    }
}

impl Shared for StoreValues {
    /// Stop: what's waiting is written (`store-flush`); the values stay.
    fn dispose_all(&mut self, net: &mut dyn Net) {
        if !self.pending.is_empty() {
            self.flush(net);
        }
    }

    /// Between frames the write timer fires when due, and the table's answers land.
    fn between_frames(&mut self, net: &mut dyn Net, now_ms: f64) {
        self.pump(net, now_ms);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::net::{Connection, Fetched, Listener, Message, Request, Settled, SocketEvent};
    use std::collections::HashMap;

    /// A table answering reads when the test says, logging writes.
    #[derive(Default)]
    struct Table {
        asked: Vec<String>,
        answers: HashMap<Ticket, StoreRead>,
        log: Vec<String>,
    }

    impl Net for Table {
        fn connection(&mut self, _: &str) -> Option<&mut dyn Connection> {
            None
        }
        fn listener_connection(&mut self, _: Listener) -> Option<&mut dyn Connection> {
            None
        }
        fn take(&mut self, _: Listener) -> Vec<Message> {
            Vec::new()
        }
        fn unlisten(&mut self, _: Listener) {}
        fn settled(&mut self, _: Ticket) -> Option<Settled> {
            None
        }
        fn fetch(&mut self, _: Request) -> Ticket {
            0
        }
        fn fetched(&mut self, _: Ticket) -> Option<Fetched> {
            None
        }
        fn cancel(&mut self, _: Ticket) {}
        fn answered(&mut self, _: Ticket) -> Option<Result<Value, String>> {
            None
        }
        fn socket_open(&mut self, _: &str, _: Option<&str>) -> Ticket {
            0
        }
        fn socket_events(&mut self, _: Ticket) -> Vec<SocketEvent> {
            Vec::new()
        }
        fn socket_send(&mut self, _: Ticket, _: &[u8]) {}
        fn socket_close(&mut self, _: Ticket) {}
        fn store_get(&mut self, id: &str) -> Ticket {
            self.asked.push(id.to_owned());
            (self.asked.len() - 1) as Ticket
        }
        fn store_got(&mut self, ticket: Ticket) -> Option<StoreRead> {
            self.answers.remove(&ticket)
        }
        fn store_put(&mut self, id: &str, value: &Value) {
            self.log.push(format!("put {id} {value:?}"));
        }
        fn store_delete(&mut self, id: &str) {
            self.log.push(format!("delete {id}"));
        }
    }

    #[test]
    fn a_write_waits_its_delay_between_frames_too() {
        let (mut v, mut t) = (StoreValues::default(), Table::default());
        assert_eq!(v.write(&mut t, "*", "k", &Value::Num(1.0), 1000.0), None);
        v.between_frames(&mut t, 1199.0);
        assert!(t.log.is_empty());
        v.between_frames(&mut t, 1200.0);
        assert_eq!(t.log, ["put *\u{1f}k Num(1.0)"]);
        // Nothing waiting: Stop writes nothing more.
        v.dispose_all(&mut t);
        assert_eq!(t.log.len(), 1);
    }

    #[test]
    fn a_read_for_a_dropped_entry_lands_on_nothing() {
        let (mut v, mut t) = (StoreValues::default(), Table::default());
        let _ = v.read(&mut t, "*", "a"); // read 0, unanswered
        for i in 0..MAX_CACHED_KEYS {
            let _ = v.read(&mut t, "*", &format!("k{i}")); // drops "a"
        }
        let (serial, _) = v.read(&mut t, "*", "a"); // a new entry, read again
        t.answers.insert(0, StoreRead::Row(Value::from("old")));
        v.pump(&mut t, 0.0);
        let now = v.now(&mut t, "*", "a", serial).unwrap();
        assert_eq!((&now.value, now.exists, now.loaded), (&Value::Undefined, false, false));
    }

    #[test]
    fn what_cant_be_kept() {
        let nest = |n: usize| (0..n).fold(Value::Num(1.0), |v, _| Value::array(vec![v]));
        assert!(storable(&nest(33), 0));
        assert!(!storable(&nest(34), 0));
        assert!(!storable(&Value::array(vec![Value::Undefined]), 0));
        assert!(!storable(&Value::Opaque("t".into()), 0));
        assert!(storable(&Value::Bytes(std::sync::Arc::new(vec![1])), 0));
    }
}
