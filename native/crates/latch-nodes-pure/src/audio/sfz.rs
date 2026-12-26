//! SFZ Instrument (registry/audio/sfz-instrument: node.ts and sfzManager.ts): an SFZ sample
//! instrument as a sampler channel on bellows' shared kernel.
//!
//! A `.sfz` is fetched by URL and read by bellows' own reader ([`crate::bellows::sfz`]); its
//! samples, resolved next to it, are fetched one after another, each decoded by the host at the
//! kernel's rate ([`Net::audio_decode`]) and mixed to mono, and the regions become a sampler bank.
//! Instruments are kept by source across Stop, the last four (a load let go of meanwhile comes
//! back when it lands). A bank is sent to a kernel once (`sfz-<key>`).
//!
//! A folder picked with the node's button is kept by the host, and its files are read from there
//! ([`Net::folder_file`]). A native host has no folder picker yet, so only URLs load there.

use super::bellows::Manager;
use super::{Audio, audio_value, velocity};
use crate::bellows::sfz::{BankBuild, Region, parse};
use indexmap::IndexMap;
use latch_core::net::{DecodedAudio, Fetched, Net, Request, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, js_round, js_trim, number_to_string, to_number};
use latch_value::{Map, Value};
use std::collections::HashSet;
use std::sync::Arc;

/// `MAX_CACHED`.
const MAX_CACHED: usize = 4;
/// What a picked folder's source starts with.
const FOLDER: &str = "folder:";

/// `fetch(url)`: no options.
fn fetch(url: &str) -> Request {
    Request {
        url: url.to_owned(),
        method: Value::Undefined,
        headers: Value::Undefined,
        body: None,
        timeout: Value::Undefined,
    }
}

/// `Loaded`.
struct Loaded {
    zones: Vec<Value>,
    regions: usize,
    key: String,
}

/// `LoadState`.
enum LoadState {
    Loading,
    Ready(Arc<Loaded>),
    Error(String),
}

/// Where a `load(source, file)` is: waiting on the `.sfz`, a sample's fetch, or its decode.
enum Stage {
    /// Asked for this frame; the fetch starts once the node has returned (after `import()`).
    Start,
    Text(Ticket),
    Sample {
        ticket: Ticket,
        path: String,
    },
    Decode {
        ticket: Ticket,
        path: String,
    },
}

struct Load {
    id: String,
    source: String,
    /// The `.sfz` in the folder `source`; empty for a URL.
    file: String,
    stage: Stage,
    regions: Vec<Region>,
    build: BankBuild,
}

/// `Rec`.
#[derive(Default)]
struct Rec {
    instrument: Option<u32>,
    generation: Option<u32>,
    playing: String,
    held: Vec<f64>,
    error: Option<String>,
    booting: bool,
    mix: Option<(f64, f64)>,
}

/// A channel made this frame, the node's once the build's promise lands (after its run).
struct Build {
    node: String,
    channel: u32,
    generation: u32,
    bank_id: Option<String>,
}

/// The module's state: the nodes, the instruments (in the cache's order) and their loads, and
/// the banks the current kernel has.
#[derive(Default)]
pub struct Sfzs {
    recs: IndexMap<String, Rec>,
    cache: IndexMap<String, LoadState>,
    /// `seq`: instruments loaded so far, the page's.
    seq: u32,
    loads: Vec<Load>,
    registered: HashSet<String>,
    registered_gen: Option<u32>,
    builds: Vec<Build>,
}

/// The rest of `decode`: the channels mixed to mono.
fn mono(audio: DecodedAudio) -> Arc<Vec<f32>> {
    let length = audio.channels.first().map_or(0, Vec::len);
    let channels = audio.channels.len() as f64;
    let mut data = vec![0f32; length];
    for ch in &audio.channels {
        for (m, &x) in data.iter_mut().zip(ch) {
            *m = (f64::from(*m) + f64::from(x) / channels) as f32;
        }
    }
    Arc::new(data)
}

/// `joinPath(base, path)`: "a/b.sfz" and "../s/x.wav" give "s/x.wav".
fn join_path(base: &str, path: &str) -> String {
    let mut parts: Vec<&str> = base.split('/').collect();
    parts.pop();
    let path = path.replace('\\', "/");
    for seg in path.split('/') {
        match seg {
            ".." => drop(parts.pop()),
            "" | "." => {}
            _ => parts.push(seg),
        }
    }
    parts.join("/")
}

/// `new URL(path, new URL(source, location.href)).toString()`.
fn sample_url(net: &mut dyn Net, source: &str, path: &str) -> Result<String, String> {
    let invalid = |_| "Invalid URL".to_owned();
    let page = url::Url::parse(&net.page_url()).map_err(invalid)?;
    let base = page.join(source).map_err(invalid)?;
    Ok(base.join(&path.replace('\\', "/")).map_err(invalid)?.to_string())
}

impl Sfzs {
    /// `registerKernelClient('sfz-instrument', () => recs.size)`.
    fn count(&self, m: &mut Manager) {
        m.set_clients("sfz-instrument", self.recs.len());
    }

    /// The loads as far as their answers go. A file handed to the decoder is looked at again only
    /// at the next pump (after the frame, or the next run's), as it's decoded after the frame.
    pub(super) fn pump(&mut self, net: &mut dyn Net) {
        let mut i = 0;
        while i < self.loads.len() {
            let load = &mut self.loads[i];
            let ended: Option<Result<(), String>> = match &load.stage {
                Stage::Start => {
                    i += 1;
                    continue;
                }
                Stage::Text(t) => match net.fetched(*t) {
                    None => None,
                    Some(Fetched::Response { status, body, .. }) if (200.0..=299.0).contains(&status) => {
                        // `res.text()`: UTF-8, its byte order mark dropped.
                        let text = String::from_utf8_lossy(&body);
                        match parse(text.strip_prefix('\u{feff}').unwrap_or(&text)) {
                            Err(e) => Some(Err(e)),
                            Ok(regions) if regions.is_empty() => Some(Err("This .sfz has no regions".to_owned())),
                            Ok(regions) => {
                                load.regions = regions;
                                Self::next_sample(net, load)
                            }
                        }
                    }
                    Some(Fetched::Response { status, .. }) => {
                        Some(Err(format!("Could not fetch the .sfz ({})", number_to_string(status))))
                    }
                    Some(Fetched::Failed(m)) => Some(Err(m)),
                    Some(Fetched::TimedOut) => Some(Err("The operation was aborted.".to_owned())),
                },
                Stage::Sample { ticket, path } => match net.fetched(*ticket) {
                    None => None,
                    Some(Fetched::Response { status, body, .. }) if (200.0..=299.0).contains(&status) => {
                        let rate = net.audio_sample_rate();
                        let path = path.clone();
                        load.stage = Stage::Decode { ticket: net.audio_decode(&body, rate), path };
                        i += 1;
                        continue;
                    }
                    Some(Fetched::Response { status, .. }) => {
                        Some(Err(format!("missing sample {path} ({})", number_to_string(status))))
                    }
                    Some(Fetched::Failed(m)) => Some(Err(m)),
                    Some(Fetched::TimedOut) => Some(Err("The operation was aborted.".to_owned())),
                },
                Stage::Decode { ticket, path } => match net.audio_decoded(*ticket) {
                    None => None,
                    Some(Err(e)) => Some(Err(e)),
                    Some(Ok(audio)) => {
                        let rate = audio.sample_rate;
                        let path = path.clone();
                        load.build.loaded(&path, mono(audio), rate);
                        Self::next_sample(net, load)
                    }
                },
            };
            let Some(result) = ended else {
                i += 1;
                continue;
            };
            let load = self.loads.remove(i);
            // Put back whatever the cache did meanwhile (a key it let go of goes at the end).
            let state = match result {
                Ok(()) => {
                    let key = format!("z{}", self.seq);
                    self.seq += 1;
                    let zones = load.build.zones;
                    LoadState::Ready(Arc::new(Loaded { zones, regions: load.regions.len(), key }))
                }
                Err(e) => LoadState::Error(e),
            };
            self.cache.insert(load.id, state);
        }
    }

    /// `samplerBankFromSfz` on to the next sample it waits for: its fetch started, or the bank
    /// done (`Some(Ok)`), or a URL that can't be made.
    fn next_sample(net: &mut dyn Net, load: &mut Load) -> Option<Result<(), String>> {
        let Some(path) = load.build.step(&load.regions) else { return Some(Ok(())) };
        let path = path.to_owned();
        if load.source.starts_with(FOLDER) {
            let Some(ticket) = net.folder_file(&load.source, &join_path(&load.file, &path)) else {
                return Some(Err(format!("missing sample {path}")));
            };
            load.stage = Stage::Sample { ticket, path };
            return None;
        }
        match sample_url(net, &load.source, &path) {
            Ok(url) => {
                load.stage = Stage::Sample { ticket: net.fetch(fetch(&url)), path };
                None
            }
            Err(e) => Some(Err(e)),
        }
    }

    /// The loads asked for this frame, started as the node returns: `import('bellowsjs')`
    /// settled, the `.sfz` fetched (or the folder found gone).
    fn start(&mut self, net: &mut dyn Net) {
        let mut failed = Vec::new();
        for load in &mut self.loads {
            if !matches!(load.stage, Stage::Start) {
                continue;
            }
            if load.source.starts_with(FOLDER) {
                match net.folder_file(&load.source, &load.file) {
                    Some(ticket) => load.stage = Stage::Text(ticket),
                    None => failed.push(load.id.clone()),
                }
                continue;
            }
            load.stage = Stage::Text(net.fetch(fetch(&load.source)));
        }
        for id in failed {
            self.loads.retain(|l| l.id != id || !matches!(l.stage, Stage::Start));
            self.cache.insert(id, LoadState::Error("That folder is gone: pick it again".to_owned()));
        }
    }

    /// `instrument(source, file)`: the instrument if it's loaded; else its load asked for (once).
    fn instrument(&mut self, source: &str, file: &str) -> Option<Arc<Loaded>> {
        let id = format!("{source}|{file}");
        match self.cache.get(&id) {
            Some(LoadState::Ready(l)) => return Some(l.clone()),
            Some(_) => return None,
            None => {}
        }
        self.cache.insert(id.clone(), LoadState::Loading);
        self.loads.push(Load {
            id,
            source: source.to_owned(),
            file: file.to_owned(),
            stage: Stage::Start,
            regions: Vec::new(),
            build: BankBuild::default(),
        });
        while self.cache.len() > MAX_CACHED {
            self.cache.shift_remove_index(0);
        }
        None
    }

    /// `sfzLoadState(source, file)`: loading, its error, its regions.
    fn state(&self, source: &str, file: &str) -> (bool, Option<String>, usize) {
        match self.cache.get(&format!("{source}|{file}")) {
            Some(LoadState::Loading) => (true, None, 0),
            Some(LoadState::Ready(l)) => (false, None, l.regions),
            Some(LoadState::Error(e)) => (false, Some(e.clone()), 0),
            None => (false, None, 0),
        }
    }

    /// `retire(rec)`: its held notes let go, its channel released over a second.
    fn retire(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str) {
        let rec = &mut self.recs[id];
        if let Some(ch) = rec.instrument.take() {
            for &note in &rec.held {
                Manager::channel_off(net, ch, note);
            }
            m.free_channel(net, ch, 1.0);
        }
        rec.held.clear();
        rec.playing.clear();
        rec.mix = None;
    }

    /// `configureSfz(nodeId, source, file, gain, pan)`, the mix as (gain, pan).
    fn configure(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, source: &str, file: &str, mix: (f64, f64)) {
        let (gain, pan) = mix;
        if !self.recs.contains_key(id) {
            self.recs.insert(id.to_owned(), Rec::default());
            self.count(m);
        }
        if source.is_empty() {
            self.retire(m, net, id);
            self.recs[id].error = None;
            return;
        }
        let Some(inst) = self.instrument(source, file) else {
            let error = self.state(source, file).1;
            self.recs[id].error = error;
            return;
        };
        if !m.has_kernel() {
            let rec = &mut self.recs[id];
            if !rec.booting {
                rec.booting = true;
                m.want_kernel();
            }
            return;
        }
        let generation = m.kernel_generation();
        let rec = &mut self.recs[id];
        if rec.instrument.is_some() && rec.generation != Some(generation) {
            rec.instrument = None;
            rec.playing.clear();
        }
        if self.registered_gen != Some(generation) {
            self.registered.clear();
            self.registered_gen = Some(generation);
        }
        if self.recs[id].playing != inst.key {
            self.retire(m, net, id);
            self.recs[id].playing.clone_from(&inst.key);
            let bank_id = format!("sfz-{}", inst.key);
            let engine = format!("sampler:{bank_id}");
            // `Promise.resolve(...)`'s argument runs now; what it resolves to lands after the run.
            let (channel, sent) = if self.registered.contains(&bank_id) {
                (m.new_voice(net, &engine, Map::new()), None)
            } else {
                m.sampler_bank(net, &bank_id, inst.zones.clone());
                (m.new_voice(net, &engine, Map::new()), Some(bank_id))
            };
            self.builds.push(Build { node: id.to_owned(), channel, generation, bank_id: sent });
            return;
        }
        let rec = &mut self.recs[id];
        if let Some(ch) = rec.instrument
            && rec.mix != Some((gain, pan))
        {
            Manager::channel_gain(net, ch, gain);
            Manager::channel_pan(net, ch, pan);
            rec.mix = Some((gain, pan));
        }
    }

    /// The builds landing: the bank noted as sent, the channel the node's. (The app's checks that
    /// the node, its instrument and the kernel are the same can't fail within a run.)
    fn land(&mut self) {
        for b in std::mem::take(&mut self.builds) {
            if let Some(bank) = b.bank_id {
                self.registered.insert(bank);
            }
            if let Some(rec) = self.recs.get_mut(&b.node) {
                rec.instrument = Some(b.channel);
                rec.generation = Some(b.generation);
                rec.mix = None;
                rec.error = None;
            }
        }
    }

    /// `sfzTrigger`: each note for an eighth.
    fn trigger(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, notes: &[f64], vel: f64) {
        let Some(ch) = self.recs.get(id).and_then(|r| r.instrument) else { return };
        for &n in notes {
            m.channel_note(net, ch, n, vel);
        }
    }

    /// `sfzGate`: the notes held while high, let go when low.
    fn gate(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, high: bool, notes: &[f64], vel: f64) {
        let Some(rec) = self.recs.get_mut(id) else { return };
        let Some(ch) = rec.instrument else { return };
        if high && rec.held.is_empty() && !notes.is_empty() {
            rec.held = notes.iter().map(|&n| m.channel_on(net, ch, n, vel)).collect();
        } else if !high && !rec.held.is_empty() {
            for &note in &rec.held {
                Manager::channel_off(net, ch, note);
            }
            rec.held.clear();
        }
    }

    /// The boot asked for landed: what waited on it (`.then(() => r.booting = false)`).
    fn booted(&mut self, m: &Manager) {
        if m.has_kernel() {
            for rec in self.recs.values_mut() {
                rec.booting = false;
            }
        }
    }

    /// The lifecycle's `gc`: deleted nodes' channels let go of, then the kernel if nothing else
    /// holds it.
    pub fn gc(&mut self, m: &mut Manager, net: &mut dyn Net, valid: &dyn Fn(&str) -> bool) {
        let mut removed = false;
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            if valid(&id) {
                continue;
            }
            self.retire(m, net, &id);
            m.release_ports(net, &id);
            self.recs.shift_remove(&id);
            self.count(m);
            removed = true;
        }
        if removed {
            m.release_if_idle(net);
        }
    }

    /// The lifecycle's `disposeAll` (Stop): after bellows' own. The instruments and their loads
    /// stay.
    pub fn dispose_all(&mut self, m: &mut Manager, net: &mut dyn Net) {
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            self.retire(m, net, &id);
            m.release_ports(net, &id);
        }
        self.recs.clear();
        self.count(m);
        self.registered.clear();
        self.registered_gen = None;
    }
}

/// `sfz-instrument`: an SFZ instrument played from Note and Trigger, Gate, or a chord.
#[derive(Default)]
pub struct SfzInstrument;

impl Node for SfzInstrument {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let wired = ctx.output_wired("audio");
        let url = js_trim(&ctx.str("url", "")).to_owned();
        let typed = js_trim(&ctx.str("file", "")).to_owned();
        let clamp = |v: f64, lo: f64, hi: f64| js_max(lo, js_min(hi, v));
        let (gain, pan) = (clamp(ctx.num("gain", 0.8), 0.0, 2.0), clamp(ctx.num("pan", 0.0), -1.0, 1.0));
        let notes: Vec<f64> = match ctx.input("notes") {
            Value::Array(xs) if !xs.is_empty() => {
                xs.iter().map(to_number).filter(|n| n.is_finite() && (0.0..=127.0).contains(n)).collect()
            }
            _ => vec![clamp(js_round(ctx.num("note", 60.0)), 0.0, 127.0)],
        };
        let vel = velocity(ctx);
        let (trigger, gate) = (ctx.trig("trigger"), ctx.level("gate"));
        let (id, now) = (ctx.node_id.to_owned(), ctx.total_time);
        let (audio, net, _) = ctx.shared_net::<Audio>();
        let Some(net) = net else { return Err(NodeError::new("sfz-instrument: no host to fetch through")) };
        let (source, file) = if url.is_empty() {
            let (source, first) =
                net.folder_picked(&id).map_or_else(Default::default, |f| (f.source, f.sfz.into_iter().next()));
            (source, if typed.is_empty() { first.unwrap_or_default() } else { typed })
        } else {
            (url, String::new())
        };
        let (m, sfz) = (&mut audio.bellows, &mut audio.sfzs);
        m.fire_timers(net, now);
        sfz.pump(net);
        sfz.configure(m, net, &id, &source, &file, (gain, pan));
        if trigger {
            sfz.trigger(m, net, &id, &notes, vel);
        }
        sfz.gate(m, net, &id, gate, &notes, vel);
        let (loading, st_error, regions) = if source.is_empty() { (false, None, 0) } else { sfz.state(&source, &file) };
        let error = sfz.recs[&id].error.clone().or(st_error).unwrap_or_else(|| {
            match () {
                _ if source.is_empty() => "choose a folder or give a URL",
                _ if regions > 0 => "",
                _ if loading => "loading…",
                _ => "",
            }
            .to_owned()
        });
        let ch = sfz.recs[&id].instrument;
        let out = m.route_channel(net, &id, ch, wired);
        sfz.land();
        sfz.start(net);
        m.land_boot(net);
        sfz.booted(m);
        Ok(outputs([
            ("audio", audio_value(out)),
            ("regions", Value::Num(regions as f64)),
            ("loading", Value::Bool(loading)),
            ("error", Value::Str(error)),
        ]))
    }
}

/// A note's frequency comes from `Math.pow`, which V8 takes from the platform: a few ulps.
pub const NODES: &[Ported] = &[Ported::new::<SfzInstrument>("sfz-instrument").parity(Parity::Ulps(4))];

#[cfg(test)]
mod tests {
    use super::join_path;

    #[test]
    fn a_sample_is_found_beside_its_sfz() {
        assert_eq!(join_path("piano/Piano.sfz", "samples/c4.wav"), "piano/samples/c4.wav");
        assert_eq!(join_path("a/b/x.sfz", "../s\\y.wav"), "a/s/y.wav");
        assert_eq!(join_path("kit.sfz", "./c4.wav"), "c4.wav");
    }
}
