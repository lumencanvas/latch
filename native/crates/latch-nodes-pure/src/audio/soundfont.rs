//! Bellows SoundFont (registry/audio/bellows-soundfont: node.ts and soundfontManager.ts): one
//! preset of a SoundFont 2 file as a sampler channel on bellows' shared kernel.
//!
//! A font is fetched (a URL as given, or a library file's URL asked for first), read by bellows'
//! own reader ([`crate::bellows::sf2`]) and kept by source for every node, the last four, across
//! Stop. A preset's bank is sent to a kernel once (`sf2-<font>-<bank>-<program>`), so going back
//! to a preset only makes a channel. The app builds a channel in a promise after the frame; here
//! it lands as the node returns, as the boot does ([`Manager::land_boot`]).

use super::bellows::Manager;
use super::{Audio, audio_value, velocity};
use crate::bellows::sf2::{SoundFont, sampler_zones};
use indexmap::IndexMap;
use latch_core::net::{Fetched, Net, Request, Ticket};
use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::number::{js_max, js_min, js_round, js_trim, number_to_string, to_number};
use latch_value::{Map, Value};
use std::collections::HashSet;
use std::sync::Arc;

/// `MAX_CACHED_FONTS`.
const MAX_CACHED_FONTS: usize = 4;

/// `looksLikeUrl`: fetched as it is; anything else is a library id.
fn looks_like_url(s: &str) -> bool {
    ["http:", "https:", "blob:", "data:", "/"].iter().any(|p| s.starts_with(p))
}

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

/// A preset as the node lists it (`PresetEntry`).
struct PresetEntry {
    bank: f64,
    program: f64,
    name: String,
}

/// `LoadedFont`.
struct LoadedFont {
    sf: SoundFont,
    presets: Vec<PresetEntry>,
    key: String,
}

/// `FontState`.
enum Font {
    Loading,
    Ready(Arc<LoadedFont>),
    Error(String),
}

/// A `fetchFont` under way: waiting on the library, or on the fetch.
enum Stage {
    Asset(Ticket),
    File(Ticket),
}

struct Load {
    source: String,
    stage: Stage,
}

/// What the node's config was when its mix was last applied (`rec.mix`); its send is always 0.
#[derive(Clone, Copy)]
struct Mix {
    gain: f64,
    pan: f64,
    attack: f64,
    release: f64,
}

/// `SoundfontConfig`.
#[derive(Clone)]
struct Config {
    source: String,
    preset: f64,
    mix: Mix,
}

/// `SfRec` (its `heldId` is never set by this node).
#[derive(Default)]
struct Rec {
    instrument: Option<u32>,
    generation: Option<u32>,
    playing: String,
    mix: Option<Mix>,
    poly_held: Vec<f64>,
    error: Option<String>,
    booting: bool,
    preset_name: String,
}

/// A preset's channel asked for (`bankChannel(...)`), landing after the node's run: made at once
/// when the kernel has the bank, else the bank built and sent first.
enum Made {
    Channel(u32),
    Bank { font: Arc<LoadedFont>, bank: f64, program: f64, bank_id: String },
}

struct Build {
    node: String,
    want: String,
    generation: u32,
    cfg: Config,
    made: Made,
}

/// The module's state: the nodes, the fonts (in the cache's order) and their loads, and the banks
/// the current kernel has.
#[derive(Default)]
pub struct Soundfonts {
    recs: IndexMap<String, Rec>,
    fonts: IndexMap<String, Font>,
    /// `fontSeq`: fonts read so far, the page's.
    font_seq: u32,
    loads: Vec<Load>,
    registered: HashSet<String>,
    registered_gen: Option<u32>,
    builds: Vec<Build>,
}

impl Soundfonts {
    /// `registerKernelClient('bellows-soundfont', () => recs.size)`.
    fn count(&self, m: &mut Manager) {
        m.set_clients("bellows-soundfont", self.recs.len());
    }

    /// `fetchFont(source)` as far as its first wait: a URL fetched, a library id looked up.
    fn start_load(&mut self, net: &mut dyn Net, source: &str) {
        let stage = if looks_like_url(source) {
            Stage::File(net.fetch_file(fetch(source)))
        } else {
            Stage::Asset(net.asset_ask(source))
        };
        self.loads.push(Load { source: source.to_owned(), stage });
    }

    /// The loads as far as their answers go, each one that ends put in the cache as its promise's
    /// `then` and `catch` put it.
    fn pump(&mut self, net: &mut dyn Net) {
        let mut i = 0;
        while i < self.loads.len() {
            let ended = match self.loads[i].stage {
                Stage::Asset(t) => match net.asset_answer(t) {
                    None => None,
                    Some(None) => Some(Err("SoundFont asset not found".to_owned())),
                    Some(Some(url)) => {
                        self.loads[i].stage = Stage::File(net.fetch_file(fetch(&url)));
                        continue;
                    }
                },
                Stage::File(t) => match net.fetched(t) {
                    None => None,
                    Some(Fetched::Response { status, body, .. }) if (200.0..=299.0).contains(&status) => {
                        Some(self.read(body))
                    }
                    Some(Fetched::Response { status, .. }) => {
                        Some(Err(format!("Could not fetch the SoundFont ({})", number_to_string(status))))
                    }
                    Some(Fetched::Failed(m)) => Some(Err(m)),
                    Some(Fetched::TimedOut) => Some(Err("The operation was aborted.".to_owned())),
                },
            };
            let Some(result) = ended else {
                i += 1;
                continue;
            };
            let source = self.loads.remove(i).source;
            match result {
                // A font let go of from the cache while it loaded isn't put back.
                Ok(font) => {
                    if let Some(st @ Font::Loading) = self.fonts.get_mut(&source) {
                        *st = Font::Ready(font);
                    }
                }
                // An error is kept whatever the cache did meanwhile (a new key goes at the end).
                Err(e) => {
                    self.fonts.insert(source, Font::Error(e));
                }
            }
        }
    }

    /// The rest of `fetchFont`: the file read and its presets listed in bank and program order.
    fn read(&mut self, body: Vec<u8>) -> Result<Arc<LoadedFont>, String> {
        let sf = SoundFont::parse(Arc::new(body))?;
        let mut presets: Vec<PresetEntry> = sf
            .presets
            .iter()
            .map(|p| {
                let name = js_trim(&p.name);
                PresetEntry {
                    bank: p.bank,
                    program: p.program,
                    name: if name.is_empty() {
                        format!("Preset {}:{}", number_to_string(p.bank), number_to_string(p.program))
                    } else {
                        name.to_owned()
                    },
                }
            })
            .collect();
        presets.sort_by(|a, b| a.bank.total_cmp(&b.bank).then(a.program.total_cmp(&b.program)));
        if presets.is_empty() {
            return Err("This SoundFont has no presets".into());
        }
        let key = format!("f{}", self.font_seq);
        self.font_seq += 1;
        Ok(Arc::new(LoadedFont { sf, presets, key }))
    }

    /// `font(source)`: ready (and the newest in the cache), or none while it loads or failed; the
    /// first ask starts its load and lets the oldest go past four.
    fn font(&mut self, net: &mut dyn Net, source: &str) -> Option<Arc<LoadedFont>> {
        match self.fonts.get(source) {
            Some(Font::Ready(f)) => {
                let f = f.clone();
                let st = self.fonts.shift_remove(source).expect("in the cache");
                self.fonts.insert(source.to_owned(), st);
                return Some(f);
            }
            Some(_) => return None,
            None => {}
        }
        self.start_load(net, source);
        self.fonts.insert(source.to_owned(), Font::Loading);
        while self.fonts.len() > MAX_CACHED_FONTS {
            self.fonts.shift_remove_index(0);
        }
        None
    }

    fn font_error(&self, source: &str) -> Option<String> {
        match self.fonts.get(source) {
            Some(Font::Error(e)) => Some(e.clone()),
            _ => None,
        }
    }

    fn font_loading(&self, source: &str) -> bool {
        matches!(self.fonts.get(source), Some(Font::Loading))
    }

    /// `fontPresets(source)`, as the node lists them.
    fn preset_list(&self, source: &str) -> Vec<Value> {
        let Some(Font::Ready(f)) = self.fonts.get(source) else { return Vec::new() };
        f.presets
            .iter()
            .enumerate()
            .map(|(i, p)| {
                Value::Str(format!("{i}: {} ({}:{})", p.name, number_to_string(p.bank), number_to_string(p.program)))
            })
            .collect()
    }

    /// `releaseHeld` then `retire(rec, releaseSeconds)`.
    fn retire(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, release: f64) {
        let rec = &mut self.recs[id];
        if let Some(ch) = rec.instrument {
            for &note in &rec.poly_held {
                Manager::channel_off(net, ch, note);
            }
        }
        rec.poly_held.clear();
        if let Some(ch) = rec.instrument.take() {
            m.free_channel(net, ch, release);
        }
        rec.playing.clear();
        rec.mix = None;
    }

    /// `configureSoundfont(nodeId, cfg)`: the font loaded, the kernel booted, the preset's channel
    /// (re)built when it changes, the mix pushed.
    fn configure(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, cfg: &Config) {
        if !self.recs.contains_key(id) {
            self.recs.insert(id.to_owned(), Rec::default());
            self.count(m);
        }
        if cfg.source.is_empty() {
            if self.recs[id].instrument.is_some() {
                self.retire(m, net, id, 0.5);
            }
            let rec = &mut self.recs[id];
            rec.preset_name.clear();
            rec.error = None;
            return;
        }
        let Some(f) = self.font(net, &cfg.source) else {
            let error = self.font_error(&cfg.source);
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
            rec.mix = None;
        }
        // `ctx.num` is finite, so this is always a preset.
        let idx = js_max(0.0, js_min(f.presets.len() as f64 - 1.0, js_round(cfg.preset))) as usize;
        let p = &f.presets[idx];
        rec.preset_name.clone_from(&p.name);
        let (bank, program) = (number_to_string(p.bank), number_to_string(p.program));
        let want = format!("{}|{bank}|{program}", f.key);
        if rec.playing == want {
            self.apply_mix(m, net, id, cfg.mix);
            return;
        }
        self.retire(m, net, id, 1.0);
        // Claimed now: the build below mustn't start twice.
        self.recs[id].playing.clone_from(&want);
        if self.registered_gen != Some(generation) {
            self.registered.clear();
            self.registered_gen = Some(generation);
        }
        let bank_id = format!("sf2-{}-{bank}-{program}", f.key);
        let made = if self.registered.contains(&bank_id) {
            Made::Channel(m.new_voice(net, &format!("sampler:{bank_id}"), Map::new()))
        } else {
            Made::Bank { font: f.clone(), bank: p.bank, program: p.program, bank_id }
        };
        self.builds.push(Build { node: id.to_owned(), want, generation, cfg: cfg.clone(), made });
    }

    /// The builds' promises landing: a bank read and sent (`samplerBankFromSf2`, then
    /// `samplerInstrument`), the channel taken if the node still wants it, else let go of. The
    /// app's checks (the node, its preset and the kernel the same) can't fail within a run, but
    /// are kept.
    fn land(&mut self, m: &mut Manager, net: &mut dyn Net) {
        for b in std::mem::take(&mut self.builds) {
            let made = match b.made {
                Made::Channel(ch) => Ok(ch),
                Made::Bank { font, bank, program, bank_id } => sampler_zones(&font.sf, bank, program).map(|zones| {
                    self.registered.insert(bank_id.clone());
                    m.sampler_bank(net, &bank_id, zones);
                    m.new_voice(net, &format!("sampler:{bank_id}"), Map::new())
                }),
            };
            let current = m.kernel_generation() == b.generation;
            let Some(rec) = self.recs.get_mut(&b.node) else {
                if let Ok(ch) = made {
                    m.free_channel(net, ch, 0.0);
                }
                continue;
            };
            match made {
                Ok(ch) if rec.playing == b.want && current => {
                    rec.instrument = Some(ch);
                    rec.generation = Some(b.generation);
                    rec.mix = None;
                    rec.error = None;
                    self.apply_mix(m, net, &b.node, b.cfg.mix);
                }
                Ok(ch) => m.free_channel(net, ch, 0.0),
                // (and a console warning, which a recording doesn't keep)
                Err(e) => rec.error = Some(e),
            }
        }
    }

    /// `applyMix(rec, cfg)`: what changed since it was last pushed. Its send is 0 and stays 0, so
    /// it's never sent (`cfg.send > 0 || m` finds no bus the first time, and no change after).
    fn apply_mix(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, mix: Mix) {
        let rec = &mut self.recs[id];
        let Some(ch) = rec.instrument else { return };
        let old = rec.mix;
        if old.is_none_or(|o| o.gain != mix.gain) {
            Manager::channel_gain(net, ch, mix.gain);
        }
        if old.is_none_or(|o| o.pan != mix.pan) {
            Manager::channel_pan(net, ch, mix.pan);
        }
        if old.is_none_or(|o| o.attack != mix.attack) {
            m.channel_param(net, ch, "attack", mix.attack);
        }
        if old.is_none_or(|o| o.release != mix.release) {
            m.channel_param(net, ch, "release", mix.release);
        }
        rec.mix = Some(mix);
    }

    /// `sfTrigger`: each note for an eighth.
    fn trigger(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, notes: &[f64], vel: f64) {
        let Some(ch) = self.recs.get(id).and_then(|r| r.instrument) else { return };
        for &n in notes {
            m.channel_note(net, ch, n, vel);
        }
    }

    /// `sfGate`: the notes held while high, let go when low.
    fn gate(&mut self, m: &mut Manager, net: &mut dyn Net, id: &str, high: bool, notes: &[f64], vel: f64) {
        let Some(rec) = self.recs.get_mut(id) else { return };
        let Some(ch) = rec.instrument else { return };
        if high && rec.poly_held.is_empty() && !notes.is_empty() {
            rec.poly_held = notes.iter().map(|&n| m.channel_on(net, ch, n, vel)).collect();
        } else if !high && !rec.poly_held.is_empty() {
            for &note in &rec.poly_held {
                Manager::channel_off(net, ch, note);
            }
            rec.poly_held.clear();
        }
    }

    /// The boot asked for landed: what waited on it (`.then(() => rec.booting = false)`).
    fn booted(&mut self, m: &Manager) {
        if m.has_kernel() {
            for rec in self.recs.values_mut() {
                rec.booting = false;
            }
        }
    }

    /// `gcSoundfonts`: deleted nodes' channels let go of, then the kernel if nothing else holds it.
    pub fn gc(&mut self, m: &mut Manager, net: &mut dyn Net, valid: &dyn Fn(&str) -> bool) {
        let mut removed = false;
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            if valid(&id) {
                continue;
            }
            self.retire(m, net, &id, 1.0);
            m.release_ports(net, &id);
            self.recs.shift_remove(&id);
            self.count(m);
            removed = true;
        }
        if removed {
            m.release_if_idle(net);
        }
    }

    /// `disposeAllSoundfonts` (Stop): after bellows' own. The fonts and their loads stay.
    pub fn dispose_all(&mut self, m: &mut Manager, net: &mut dyn Net) {
        for id in self.recs.keys().cloned().collect::<Vec<_>>() {
            self.retire(m, net, &id, 0.0);
            m.release_ports(net, &id);
        }
        self.recs.clear();
        self.count(m);
        self.registered.clear();
        self.registered_gen = None;
    }
}

/// `bellows-soundfont`: a SoundFont's preset played from Note and Trigger, Gate, or a chord.
#[derive(Default)]
pub struct BellowsSoundfont;

impl Node for BellowsSoundfont {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let wired = ctx.output_wired("audio");
        let url = js_trim(&ctx.str("url", "")).to_owned();
        let source = match ctx.control("font") {
            _ if !url.is_empty() => url,
            Value::Str(s) => s.clone(),
            _ => String::new(),
        };
        let clamp = |v: f64, lo: f64, hi: f64| js_max(lo, js_min(hi, v));
        let cfg = Config {
            source,
            preset: ctx.num("preset", 0.0),
            mix: Mix {
                gain: clamp(ctx.num("gain", 0.8), 0.0, 2.0),
                pan: clamp(ctx.num("pan", 0.0), -1.0, 1.0),
                attack: clamp(ctx.num("attack", 0.002), 0.0, 10.0),
                release: clamp(ctx.num("release", 0.25), 0.0, 10.0),
            },
        };
        // A chord's numbers as they are (finite, 0–127), else the one note rounded.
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
        let Some(net) = net else { return Err(NodeError::new("bellows-soundfont: no host to fetch through")) };
        let (m, sf) = (&mut audio.bellows, &mut audio.soundfonts);
        m.fire_timers(net, now);
        sf.pump(net);
        sf.configure(m, net, &id, &cfg);
        if trigger {
            sf.trigger(m, net, &id, &notes, vel);
        }
        sf.gate(m, net, &id, gate, &notes, vel);
        let presets = if cfg.source.is_empty() { Vec::new() } else { sf.preset_list(&cfg.source) };
        let rec = &sf.recs[&id];
        let (preset_name, error, ch) = (rec.preset_name.clone(), rec.error.clone(), rec.instrument);
        let out = m.route_channel(net, &id, ch, wired);
        let loading = !cfg.source.is_empty() && sf.font_loading(&cfg.source);
        sf.land(m, net);
        m.land_boot(net);
        sf.booted(m);
        let count = presets.len() as f64;
        Ok(outputs([
            ("audio", audio_value(out)),
            ("presetName", Value::Str(preset_name)),
            ("presets", Value::array(presets)),
            ("presetCount", Value::Num(count)),
            ("loading", Value::Bool(loading)),
            ("error", Value::Str(error.unwrap_or_default())),
        ]))
    }
}

/// Its zones' gains and envelope times come from `Math.pow` and `Math.log10`, which V8 takes from
/// the platform: a few ulps.
pub const NODES: &[Ported] = &[Ported::new::<BellowsSoundfont>("bellows-soundfont").parity(Parity::Ulps(4))];
