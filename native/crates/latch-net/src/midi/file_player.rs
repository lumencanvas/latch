//! `midi-file-player`: src/renderer/registry/connectivity/midi-file-player/node.ts
//!
//! Plays a Standard MIDI File: its notes and controllers come out as MIDI In's outputs, in time,
//! and can go to a MIDI device too, sent [`SEND_AHEAD_MS`] ahead with timestamps.
//!
//! Songs load as the app's `fetchSong` does: the library asked for the file's URL (answered after
//! the frame), then the URL fetched and its bytes parsed. The parsed songs are shared ([`Songs`]):
//! players of one file load it once, and Stop then Play doesn't fetch it again. A load is a
//! promise chain that outlives the node that started it, so the chains live in [`Songs`] too,
//! moved on at the start of each player's frame and between frames. A song lands the frame after
//! the one that asked for it at the earliest, as an awaited promise settles after the frame.

use super::song::{Player, Song, SongEvent, parse_song};
use super::{Message, Sender, UNSUPPORTED, io, note_off};
use indexmap::IndexMap;
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_round, js_trim, number_to_string};
use std::collections::BTreeMap;
use std::sync::Arc;

pub const NODES: &[Ported] = &[Ported::new::<MidiFilePlayer>("midi-file-player")];

/// How far ahead notes are sent to a MIDI device, timestamped, so they play steadily.
const SEND_AHEAD_MS: f64 = 120.0;
/// `SONG_CACHE`: the most songs kept by source.
const SONG_CACHE: usize = 8;

/// `looksLikeUrl`: `/^(https?:|blob:|data:|\/)/`.
fn looks_like_url(s: &str) -> bool {
    ["http:", "https:", "blob:", "data:", "/"].iter().any(|p| s.starts_with(p))
}

/// `fetch(url)`, as `fetchSong` calls it: no init.
fn request(url: String) -> Request {
    Request { url, method: Value::Undefined, headers: Value::Undefined, body: None, timeout: Value::Undefined }
}

/// Where a `fetchSong` chain stands.
enum Chain {
    /// `await assetStorageManager.getAssetUrl(source)`.
    Asking(Ticket),
    /// `await fetch(url)`, then the bytes parsed.
    Fetching(Ticket),
    Done(Result<Arc<Song>, String>),
}

struct Load {
    source: String,
    chain: Chain,
    /// The players waiting on it, by node id.
    holders: Vec<String>,
}

/// The parsed songs by source (`songs` in node.ts, a module map: it outlives Stop), and every
/// chain still running, in the order they started.
#[derive(Default)]
pub struct Songs {
    next: u64,
    loads: BTreeMap<u64, Load>,
    cache: IndexMap<String, u64>,
}

impl Songs {
    /// `fetchSong(source)`: the cached load of `source`, or a new one, its first call made.
    fn fetch(&mut self, net: &mut dyn Net, source: &str) -> u64 {
        if let Some(&id) = self.cache.get(source) {
            return id;
        }
        let chain = if looks_like_url(source) {
            Chain::Fetching(net.fetch(request(source.to_owned())))
        } else {
            Chain::Asking(net.asset_ask(source))
        };
        self.next += 1;
        let id = self.next;
        self.loads.insert(id, Load { source: source.to_owned(), chain, holders: Vec::new() });
        self.cache.insert(source.to_owned(), id);
        while self.cache.len() > SONG_CACHE {
            self.cache.shift_remove_index(0);
        }
        self.forget_unheld();
        id
    }

    /// Each chain moved on as far as what has arrived lets it. A failed load leaves the cache.
    fn pump(&mut self, net: &mut dyn Net) {
        for (&id, l) in &mut self.loads {
            if let Chain::Asking(t) = l.chain
                && let Some(answer) = net.asset_answer(t)
            {
                l.chain = match answer {
                    Some(url) if !url.is_empty() => Chain::Fetching(net.fetch(request(url))),
                    _ => Chain::Done(Err("MIDI file asset not found".into())),
                };
            }
            if let Chain::Fetching(t) = l.chain
                && let Some(f) = net.fetched(t)
            {
                l.chain = Chain::Done(match f {
                    Fetched::Response { status, body, .. } if (200.0..=299.0).contains(&status) => {
                        parse_song(&body).map(Arc::new)
                    }
                    Fetched::Response { status, .. } => {
                        Err(format!("Could not fetch the MIDI file ({})", number_to_string(status)))
                    }
                    Fetched::Failed(m) => Err(m),
                    // `fetchSong` gives no timeout.
                    Fetched::TimedOut => Err("This operation was aborted".into()),
                });
            }
            // `p.catch(() => songs.delete(source))`, if it's still this load's.
            if matches!(l.chain, Chain::Done(Err(_))) && self.cache.get(&l.source) == Some(&id) {
                self.cache.shift_remove(&l.source);
            }
        }
        self.forget_unheld();
    }

    /// A settled load nothing holds (not the cache, no player) is gone.
    fn forget_unheld(&mut self) {
        let cache = &self.cache;
        self.loads.retain(|id, l| {
            !matches!(l.chain, Chain::Done(_)) || !l.holders.is_empty() || cache.get(&l.source) == Some(id)
        });
    }

    fn hold(&mut self, id: u64, node: &str) {
        if let Some(l) = self.loads.get_mut(&id) {
            l.holders.push(node.to_owned());
        }
    }

    fn release(&mut self, id: u64, node: &str) {
        if let Some(l) = self.loads.get_mut(&id) {
            l.holders.retain(|n| n != node);
        }
        self.forget_unheld();
    }

    /// Load `id`'s result, once it has settled.
    fn settled(&self, id: u64) -> Option<Result<Arc<Song>, String>> {
        match &self.loads.get(&id)?.chain {
            Chain::Done(r) => Some(r.clone()),
            _ => None,
        }
    }
}

impl Shared for Songs {
    /// Stop: no player waits any more (each one's `gen` moved on); the cache stays.
    fn dispose_all(&mut self, _net: &mut dyn Net) {
        for l in self.loads.values_mut() {
            l.holders.clear();
        }
        self.forget_unheld();
    }

    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
        for l in self.loads.values_mut() {
            l.holders.retain(|n| valid(n));
        }
        self.forget_unheld();
    }

    fn between_frames(&mut self, net: &mut dyn Net, _now_ms: f64) {
        self.pump(net);
    }
}

/// `encodeMidi` of a song's message.
fn encode(m: &Message) -> Vec<u8> {
    match *m {
        Message::NoteOn { channel, note, velocity } => vec![0x90 | channel, note, velocity],
        Message::NoteOff { channel, note, velocity } => vec![0x80 | channel, note, velocity],
        Message::Cc { channel, controller, value } => vec![0xb0 | channel, controller, value],
        Message::Program { channel, program } => vec![0xc0 | channel, program],
        Message::Pressure { channel, value } => vec![0xd0 | channel, value],
        Message::PolyPressure { channel, note, value } => vec![0xa0 | channel, note, value],
        Message::Bend { channel, value } => vec![0xe0 | channel, (value & 0x7f) as u8, (value >> 7) as u8],
        // A song holds channel messages only.
        _ => Vec::new(),
    }
}

/// `passes(e, track, channel)`: the Track and Channel filters (0 = every one).
fn passes(e: &SongEvent, track: f64, channel: f64) -> bool {
    if track > 0.0 && e.track as f64 != track - 1.0 {
        return false;
    }
    match e.msg.channel() {
        Some(c) if channel > 0.0 => f64::from(c) == channel - 1.0,
        _ => true,
    }
}

fn is_high(v: Option<&Value>) -> bool {
    matches!(v, Some(Value::Bool(true))) || matches!(v, Some(Value::Num(n)) if *n > 0.0)
}

/// `PlayerState`.
#[derive(Default)]
pub struct MidiFilePlayer {
    source: String,
    song: Option<Arc<Song>>,
    error: String,
    /// The load it waits for (`gen` moved on drops it).
    loading: Option<u64>,
    player: Option<Player>,
    out: Option<Sender>,
    /// The device sent to: `None` while not sending (`outDevice`).
    out_device: Option<String>,
    /// Notes sent to the device since the last silence (`channel:note`, in the order sent).
    touched: IndexMap<(u8, u8), ()>,
    last_sent_at: f64,
    filter: String,
    auto_started: bool,
    play_high: bool,
    stop_high: bool,
    /// Notes held now among the events that pass Track and Channel, by `channel:note`.
    held: IndexMap<(u8, u8), u8>,
    note: f64,
    velocity: f64,
    cc: f64,
    cc_value: f64,
    /// This frame's `performance.now()` (Stop's silence reads the last one).
    now: f64,
}

impl MidiFilePlayer {
    /// `silence(st)`: release every note this node may have left sounding on the device. Where
    /// the port can drop what's queued, the note-offs go now; otherwise just after the last send
    /// queued, so a queued note-on can't sound after its release. It reads the clock (once there
    /// is a device): `now`, or the last frame's at Stop.
    fn silence(&mut self, net: Option<&mut dyn Net>, now: impl FnOnce() -> f64) {
        let (Some(out), Some(net)) = (self.out.as_mut(), net) else {
            self.touched.clear();
            return;
        };
        let cleared = out.clear(net);
        let now = now();
        let at = (!cleared && self.last_sent_at > now).then_some(self.last_sent_at + 1.0);
        for &(channel, note) in self.touched.keys() {
            out.send(net, &note_off(f64::from(channel), f64::from(note), 0.0), at);
        }
        self.touched.clear();
        self.last_sent_at = 0.0;
    }

    /// [`MidiFilePlayer::silence`] in a frame: the clock read as it reads it.
    fn silence_now(&mut self, ctx: &mut Ctx<'_>) {
        if self.out.is_none() {
            self.touched.clear();
            return;
        }
        let Some(net) = ctx.net() else { return };
        let cleared = self.out.as_mut().is_some_and(|o| o.clear(net));
        let now = ctx.performance_now();
        let at = (!cleared && self.last_sent_at > now).then_some(self.last_sent_at + 1.0);
        if let (Some(out), Some(net)) = (self.out.as_mut(), ctx.net()) {
            for &(channel, note) in self.touched.keys() {
                out.send(net, &note_off(f64::from(channel), f64::from(note), 0.0), at);
            }
        }
        self.touched.clear();
        self.last_sent_at = 0.0;
    }

    /// Stop waiting for the load in flight (`st.gen++`).
    fn drop_load(&mut self, songs: &mut Songs, node: &str) {
        if let Some(id) = self.loading.take() {
            songs.release(id, node);
        }
    }
}

impl Node for MidiFilePlayer {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let now = ctx.performance_now();
        self.now = now;
        let node = ctx.node_id.to_owned();
        // What arrived before the frame: the chains move on, and the load waited for lands; the
        // device's port follows what MIDI did.
        {
            let (songs, net, _) = ctx.shared_net::<Songs>();
            if let Some(n) = net {
                songs.pump(n);
            }
            if let Some(id) = self.loading
                && let Some(result) = songs.settled(id)
            {
                self.drop_load(songs, &node);
                match result {
                    Ok(song) => {
                        self.player = Some(Player::default());
                        self.song = Some(song);
                    }
                    Err(e) => {
                        self.song = None;
                        self.player = None;
                        self.error = format!("Couldn't read the MIDI file: {e}");
                    }
                }
            }
        }
        if let (Some(io), Some(s)) = (io(ctx), self.out.as_mut()) {
            s.update(io.net);
        }

        // The file: wired, else the URL, else the asset; a new one stops the old.
        let wired = match ctx.inputs.get("file") {
            Some(Value::Str(s)) => js_trim(s).to_owned(),
            _ => String::new(),
        };
        let url = js_trim(&ctx.str("url", "")).to_owned();
        let asset = match ctx.controls.get("file") {
            Some(Value::Str(s)) => s.clone(),
            _ => String::new(),
        };
        let source = [wired, url, asset].into_iter().find(|s| !s.is_empty()).unwrap_or_default();
        if source != self.source {
            self.source = source.clone();
            if let Some(p) = self.player.as_mut() {
                p.stop();
            }
            self.silence_now(ctx);
            self.player = None;
            self.song = None;
            self.held.clear();
            self.auto_started = false;
            self.error.clear();
            let (songs, net, _) = ctx.shared_net::<Songs>();
            self.drop_load(songs, &node);
            if !source.is_empty()
                && let Some(n) = net
            {
                let id = songs.fetch(n, &source);
                songs.hold(id, &node);
                self.loading = Some(id);
            }
        }

        // The device, when sending.
        let sending = ctx.str("output", "none") == "midi";
        let device = sending.then(|| ctx.str("outDevice", ""));
        let supported = match io(ctx) {
            Some(mut io) => {
                let supported = io.net.midi_supported();
                if device != self.out_device {
                    self.silence(Some(&mut *io.net), || io.clock.performance_now());
                    if let Some(s) = self.out.as_mut() {
                        s.close(io.net);
                    }
                    self.out = match &device {
                        Some(d) if supported => Some(Sender::new(&mut io, d)),
                        _ => None,
                    };
                    self.out_device = device;
                }
                supported
            }
            None => {
                self.out = None;
                self.out_device = device;
                false
            }
        };

        let track = js_round(ctx.num("track", 0.0)).max(0.0);
        let channel = js_round(ctx.num("channel", 0.0)).clamp(0.0, 16.0);
        let mut hit = false;
        let mut ended = false;
        let mut bpm = 0.0;
        let filter = format!("{}:{}", number_to_string(track), number_to_string(channel));
        if filter != self.filter {
            self.silence_now(ctx);
            self.held.clear();
            self.filter = filter;
        }
        if let (Some(mut p), Some(song)) = (self.player.take(), self.song.clone()) {
            p.set_loop(&song, ctx.bool("loop", true), now);
            bpm = if ctx.str("tempo", "file") == "bpm" { ctx.num("bpm", 120.0).clamp(20.0, 300.0) } else { song.bpm };
            p.set_rate(bpm / song.bpm, now);

            let play_in = is_high(ctx.inputs.get("play"));
            let stop_in = is_high(ctx.inputs.get("stop"));
            if (play_in && !self.play_high) || (!self.auto_started && ctx.bool("autoPlay", true)) {
                self.silence_now(ctx);
                self.held.clear();
                p.play(now);
            }
            // It plays by itself once per file.
            self.auto_started = true;
            if stop_in && !self.stop_high && p.playing {
                p.stop();
                self.silence_now(ctx);
                self.held.clear();
            }
            self.play_high = play_in;
            self.stop_high = stop_in;

            // To the device: ahead of time, timestamped. Read even with no device, so turning
            // Send back on doesn't fire everything skipped meanwhile.
            let ahead = p.ahead(&song, now, SEND_AHEAD_MS);
            if let (Some(out), Some(net)) = (self.out.as_mut(), ctx.net()) {
                for s in ahead {
                    if !passes(s.event, track, channel) {
                        continue;
                    }
                    let m = &s.event.msg;
                    out.send(net, &encode(m), Some(s.at));
                    self.last_sent_at = self.last_sent_at.max(s.at);
                    if let Message::NoteOn { channel, note, .. } = *m {
                        self.touched.insert((channel, note), ());
                    }
                }
            }

            // To the outputs: what happened since the last frame.
            let (due, end) = p.due(&song, now);
            ended = end;
            if ended {
                self.held.clear();
                // The file's own note-offs have gone out; this catches any it lacks.
                self.silence_now(ctx);
            }
            for e in due {
                if !passes(e, track, channel) {
                    continue;
                }
                match e.msg {
                    Message::NoteOn { channel, note, velocity } => {
                        self.note = f64::from(note);
                        self.velocity = f64::from(velocity) / 127.0;
                        self.held.insert((channel, note), note);
                        hit = true;
                    }
                    Message::NoteOff { channel, note, .. } => {
                        self.held.shift_remove(&(channel, note));
                        if f64::from(note) == self.note {
                            self.velocity = 0.0;
                        }
                    }
                    Message::Cc { controller, value, .. } => {
                        self.cc = f64::from(controller);
                        self.cc_value = f64::from(value) / 127.0;
                    }
                    _ => {}
                }
            }
            self.player = Some(p);
        }

        let mut held: Vec<u8> = self.held.values().copied().collect();
        held.sort_unstable();
        held.dedup();
        let song = self.song.as_deref();
        let p = self.player.as_ref().zip(song);
        let position = p.map_or(0.0, |(p, s)| p.position(s, now));
        let mut out = Outputs::new();
        let mut set = |k: &str, v: Value| {
            out.insert(k.into(), v);
        };
        set("note", Value::Num(self.note));
        set("velocity", Value::Num(self.velocity));
        set("hit", Value::Num(if hit { 1.0 } else { 0.0 }));
        set("noteOn", Value::Bool(!held.is_empty()));
        set("held", Value::array(held.into_iter().map(|n| Value::Num(f64::from(n))).collect()));
        set("cc", Value::Num(self.cc));
        set("ccValue", Value::Num(self.cc_value));
        set("beat", Value::Num(p.map_or(0.0, |(_, s)| (position / 60_000.0) * s.bpm)));
        set(
            "progress",
            Value::Num(match p {
                Some((_, s)) if s.duration_ms > 0.0 => position / s.duration_ms,
                _ => 0.0,
            }),
        );
        set("playing", Value::Bool(p.is_some_and(|(p, _)| p.playing)));
        set("ended", Value::Num(if ended { 1.0 } else { 0.0 }));
        set("bpm", Value::Num(bpm));
        set("tracks", song.map_or_else(|| Value::array(Vec::new()), |s| s.track_names.clone()));
        let error = if !self.error.is_empty() {
            self.error.clone()
        } else if sending && !supported {
            UNSUPPORTED.into()
        } else {
            self.out.as_ref().map(|o| o.error().to_owned()).unwrap_or_default()
        };
        if !error.is_empty() {
            out.insert("_error".into(), Value::from(error));
        }
        Ok(out)
    }

    /// Stop or delete: the song stopped, the device's notes released. The load it waited for is let
    /// go by [`Songs`]' own Stop and gc.
    fn dispose(&mut self, net: &mut dyn Net) {
        if let Some(p) = self.player.as_mut() {
            p.stop();
        }
        let now = self.now;
        self.silence(Some(net), || now);
        if let Some(o) = self.out.as_mut() {
            o.close(net);
        }
    }
}
