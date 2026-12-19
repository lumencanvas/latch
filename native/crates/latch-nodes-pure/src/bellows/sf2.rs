//! bellows' SoundFont 2 reader (`src/io/sf2.ts`) and its bridge to the sampler
//! (`samplerBankFromSf2`, `src/engines/soundfont.ts`), at bellowsjs 1.0.0, the version the app
//! ships: the RIFF walk, INFO, the 16-bit samples and their `sm24` low bytes, every `pdta` chunk,
//! and the generator model (instrument values, overridden by the instrument's global zone and its
//! local one; preset values added on top). What the app reaches of it: `SoundFont.parse`, its
//! `presets`, and one preset's zones as the sampler is sent them.
//!
//! Its errors are bellows' own, word for word (they become Bellows SoundFont's `error`).

use latch_value::math::log10;
use latch_value::number::{js_max, js_min, js_pow, number_to_string};
use latch_value::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Generator operators (SF2.04 §8.1.2).
mod generator {
    pub const START_ADDRS_OFFSET: u16 = 0;
    pub const END_ADDRS_OFFSET: u16 = 1;
    pub const STARTLOOP_ADDRS_OFFSET: u16 = 2;
    pub const ENDLOOP_ADDRS_OFFSET: u16 = 3;
    pub const START_ADDRS_COARSE_OFFSET: u16 = 4;
    pub const END_ADDRS_COARSE_OFFSET: u16 = 12;
    pub const PAN: u16 = 17;
    pub const ATTACK_VOL_ENV: u16 = 34;
    pub const HOLD_VOL_ENV: u16 = 35;
    pub const DECAY_VOL_ENV: u16 = 36;
    pub const SUSTAIN_VOL_ENV: u16 = 37;
    pub const RELEASE_VOL_ENV: u16 = 38;
    pub const INSTRUMENT: u16 = 41;
    pub const KEY_RANGE: u16 = 43;
    pub const VEL_RANGE: u16 = 44;
    pub const STARTLOOP_ADDRS_COARSE_OFFSET: u16 = 45;
    pub const INITIAL_ATTENUATION: u16 = 48;
    pub const ENDLOOP_ADDRS_COARSE_OFFSET: u16 = 50;
    pub const COARSE_TUNE: u16 = 51;
    pub const FINE_TUNE: u16 = 52;
    pub const SAMPLE_ID: u16 = 53;
    pub const SAMPLE_MODES: u16 = 54;
    pub const OVERRIDING_ROOT_KEY: u16 = 58;
}
use generator as g;

/// `clamp(v, lo, hi)` of bellows' types.ts.
fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v >= lo { if v <= hi { v } else { hi } } else { lo }
}

/// `timecentsToSeconds`: 2^(tc/1200); the sentinel -32768 is zero.
fn timecents_to_seconds(tc: f64) -> f64 {
    if tc <= -32768.0 { 0.0 } else { js_pow(2.0, tc / 1200.0) }
}

/// `centibelsToGain`: 10^(-cb/200).
fn centibels_to_gain(cb: f64) -> f64 {
    js_pow(10.0, -cb / 200.0)
}

/// `gainToDb`.
fn gain_to_db(gain: f64) -> f64 {
    20.0 * log10(js_max(gain, 1e-10))
}

/// A preset as the font lists it (`PresetInfo`).
#[derive(Debug, Clone, PartialEq)]
pub struct PresetInfo {
    pub index: usize,
    pub name: String,
    pub bank: f64,
    pub program: f64,
}

/// A `shdr` record (`SampleHeader`).
#[derive(Debug, Clone)]
struct SampleHeader {
    name: String,
    start: f64,
    end: f64,
    loop_start: f64,
    loop_end: f64,
    sample_rate: f64,
    original_pitch: f64,
    pitch_correction: f64,
    sample_link: f64,
    sample_type: u32,
}

#[derive(Debug, Clone, Copy)]
struct Chunk {
    id: [u8; 4],
    offset: usize,
    size: usize,
}

impl Chunk {
    fn is(&self, id: &str) -> bool {
        self.id == id.as_bytes()[..4]
    }
    fn name(&self) -> String {
        self.id.iter().map(|&b| char::from(b)).collect()
    }
}

/// A generator list (`GenMap`): operator to raw amount, later ones over earlier.
type GenMap = HashMap<u16, u16>;

struct Bag {
    gen_ndx: usize,
}

struct RawGen {
    op: u16,
    amount: u16,
}

struct ZoneList {
    global: GenMap,
    zones: Vec<GenMap>,
}

struct PresetData {
    global: GenMap,
    zones: Vec<GenMap>,
}

struct InstrumentData {
    global: GenMap,
    zones: Vec<GenMap>,
}

/// A zone resolved for a key and velocity (`ResolvedZone`), what the bridge reads of it.
#[derive(Debug, Clone)]
struct ResolvedZone {
    sample_index: usize,
    linked_sample_index: Option<usize>,
    key_lo: f64,
    key_hi: f64,
    vel_lo: f64,
    vel_hi: f64,
    root_key: f64,
    coarse_tune: f64,
    fine_tune: f64,
    sample_modes: f64,
    attenuation: f64,
    pan: f64,
    start: f64,
    end: f64,
    loop_start: f64,
    loop_end: f64,
    /// attack, hold, decay, sustain, release (delay is read and dropped by the bridge).
    env: [f64; 5],
}

/// A file's little-endian reads (`DataView`'s), in bounds wherever bellows reads.
struct View<'a>(&'a [u8]);

impl View<'_> {
    fn u8(&self, at: usize) -> u8 {
        self.0[at]
    }
    fn u16(&self, at: usize) -> u16 {
        u16::from_le_bytes([self.0[at], self.0[at + 1]])
    }
    fn i16(&self, at: usize) -> i16 {
        i16::from_le_bytes([self.0[at], self.0[at + 1]])
    }
    fn u32(&self, at: usize) -> u32 {
        u32::from_le_bytes([self.0[at], self.0[at + 1], self.0[at + 2], self.0[at + 3]])
    }
    fn fourcc(&self, at: usize) -> [u8; 4] {
        [self.0[at], self.0[at + 1], self.0[at + 2], self.0[at + 3]]
    }
    /// `readFixedString`: bytes as Latin-1 up to the first zero.
    fn fixed_string(&self, at: usize, len: usize) -> String {
        self.0[at..at + len].iter().take_while(|&&c| c != 0).map(|&c| char::from(c)).collect()
    }
    /// `readChunks`: sibling chunks in `[start, end)`, odd sizes padded.
    fn chunks(&self, start: usize, end: usize) -> Result<Vec<Chunk>, String> {
        let mut out = Vec::new();
        let mut pos = start;
        while pos + 8 <= end {
            let id = self.fourcc(pos);
            let size = self.u32(pos + 4) as usize;
            let chunk = Chunk { id, offset: pos + 8, size };
            if pos + 8 + size > end {
                return Err(format!("sf2: chunk {} overruns its parent", chunk.name()));
            }
            out.push(chunk);
            pos += 8 + size + (size & 1);
        }
        Ok(out)
    }
}

/// `sVal`: an amount read as signed, if there.
fn signed(m: &GenMap, op: u16) -> Option<f64> {
    m.get(&op).map(|&v| f64::from(v as i16))
}

/// `rangeOf`: a range generator as lo, hi (0–127 when absent).
fn range_of(m: &GenMap, op: u16) -> (f64, f64) {
    match m.get(&op) {
        None => (0.0, 127.0),
        Some(&v) => (f64::from(v & 0xff), f64::from((v >> 8) & 0xff)),
    }
}

/// `mergeLevel`: the local zone over its level's global zone.
fn merge_level(global: &GenMap, local: &GenMap) -> GenMap {
    let mut out = global.clone();
    out.extend(local.iter().map(|(&k, &v)| (k, v)));
    out
}

/// `buildZones`: a bag range as its global zone and the zones ending in `terminal`.
fn build_zones(
    bags: &[Bag],
    from: usize,
    to: usize,
    gens: &[RawGen],
    terminal: u16,
    what: &str,
) -> Result<ZoneList, String> {
    if from > to || to >= bags.len() {
        return Err(format!("sf2: {what} bag indices out of range"));
    }
    let mut global = GenMap::new();
    let mut zones = Vec::new();
    for z in from..to {
        let (a, b) = (bags[z].gen_ndx, bags[z + 1].gen_ndx);
        if a > b || b > gens.len() {
            return Err(format!("sf2: {what} generator indices out of range"));
        }
        let mut m = GenMap::new();
        for raw in &gens[a..b] {
            m.insert(raw.op, raw.amount);
            if raw.op == terminal {
                break;
            }
        }
        if m.contains_key(&terminal) {
            zones.push(m);
        } else if z == from && zones.is_empty() {
            global.extend(m);
        }
    }
    Ok(ZoneList { global, zones })
}

/// A parsed font (`SoundFont`): what the app reads of it.
pub struct SoundFont {
    pub presets: Vec<PresetInfo>,
    samples: Vec<SampleHeader>,
    bytes: Arc<Vec<u8>>,
    smpl: Option<Chunk>,
    sm24: Option<Chunk>,
    preset_data: Vec<PresetData>,
    instrument_data: Vec<InstrumentData>,
}

impl SoundFont {
    /// `SoundFont.parse(buf)`.
    pub fn parse(bytes: Arc<Vec<u8>>) -> Result<SoundFont, String> {
        let buf: &[u8] = &bytes;
        let view = View(buf);
        if buf.len() < 12 || &view.fourcc(0) != b"RIFF" {
            return Err("sf2: not a RIFF file".into());
        }
        if &view.fourcc(8) != b"sfbk" {
            return Err("sf2: RIFF form is not sfbk".into());
        }
        let end = (8 + view.u32(4) as usize).min(buf.len());

        let (mut info, mut sdta, mut pdta) = (None, None, None);
        for c in view.chunks(12, end)? {
            if !c.is("LIST") || c.size < 4 {
                continue;
            }
            let kind = view.fourcc(c.offset);
            let sub = view.chunks(c.offset + 4, c.offset + c.size)?;
            match &kind {
                b"INFO" => info = Some(sub),
                b"sdta" => sdta = Some(sub),
                b"pdta" => pdta = Some(sub),
                _ => {}
            }
        }
        let info = info.ok_or("sf2: missing INFO list")?;
        let pdta = pdta.ok_or("sf2: missing pdta list")?;
        match info.iter().find(|c| c.is("ifil")) {
            Some(c) if c.size == 4 => {}
            _ => return Err("sf2: missing or malformed ifil version chunk".into()),
        }
        let smpl = sdta.as_ref().and_then(|s| s.iter().find(|c| c.is("smpl")).copied());
        let sm24 = sdta.as_ref().and_then(|s| s.iter().find(|c| c.is("sm24")).copied());

        let need = |id: &str, rec: usize| -> Result<Chunk, String> {
            let c = *pdta.iter().find(|c| c.is(id)).ok_or_else(|| format!("sf2: missing pdta {id} chunk"))?;
            if c.size % rec != 0 || c.size < rec {
                return Err(format!("sf2: {id} chunk size {} is not a positive multiple of {rec}", c.size));
            }
            Ok(c)
        };
        let phdr = need("phdr", 38)?;
        let pbag = need("pbag", 4)?;
        need("pmod", 10)?;
        let pgen = need("pgen", 4)?;
        let inst = need("inst", 22)?;
        let ibag = need("ibag", 4)?;
        need("imod", 10)?;
        let igen = need("igen", 4)?;
        let shdr = need("shdr", 46)?;

        let bags = |c: Chunk| -> Vec<Bag> {
            (0..c.size / 4).map(|i| Bag { gen_ndx: view.u16(c.offset + i * 4) as usize }).collect()
        };
        let gens = |c: Chunk| -> Vec<RawGen> {
            (0..c.size / 4)
                .map(|i| RawGen { op: view.u16(c.offset + i * 4), amount: view.u16(c.offset + i * 4 + 2) })
                .collect()
        };
        let (pbags, pgens, ibags, igens) = (bags(pbag), gens(pgen), bags(ibag), gens(igen));

        let samples = (0..shdr.size / 46 - 1)
            .map(|i| {
                let o = shdr.offset + i * 46;
                SampleHeader {
                    name: view.fixed_string(o, 20),
                    start: f64::from(view.u32(o + 20)),
                    end: f64::from(view.u32(o + 24)),
                    loop_start: f64::from(view.u32(o + 28)),
                    loop_end: f64::from(view.u32(o + 32)),
                    sample_rate: f64::from(view.u32(o + 36)),
                    original_pitch: f64::from(view.u8(o + 40)),
                    pitch_correction: f64::from(view.u8(o + 41) as i8),
                    sample_link: f64::from(view.u16(o + 42)),
                    sample_type: u32::from(view.u16(o + 44)),
                }
            })
            .collect();

        let mut instrument_data = Vec::new();
        for i in 0..inst.size / 22 - 1 {
            let o = inst.offset + i * 22;
            let (from, to) = (view.u16(o + 20) as usize, view.u16(o + 22 + 20) as usize);
            let ZoneList { global, zones } = build_zones(&ibags, from, to, &igens, g::SAMPLE_ID, "instrument")?;
            instrument_data.push(InstrumentData { global, zones });
        }

        let mut preset_data = Vec::new();
        let mut presets = Vec::new();
        for i in 0..phdr.size / 38 - 1 {
            let o = phdr.offset + i * 38;
            let info = PresetInfo {
                index: i,
                name: view.fixed_string(o, 20),
                program: f64::from(view.u16(o + 20)),
                bank: f64::from(view.u16(o + 22)),
            };
            let (from, to) = (view.u16(o + 24) as usize, view.u16(o + 38 + 24) as usize);
            let ZoneList { global, zones } = build_zones(&pbags, from, to, &pgens, g::INSTRUMENT, "preset")?;
            preset_data.push(PresetData { global, zones });
            presets.push(info);
        }
        Ok(SoundFont { presets, samples, smpl, sm24, preset_data, instrument_data, bytes })
    }

    /// `getPreset(bank, program)`: the first with both.
    fn preset(&self, bank: f64, program: f64) -> Option<&PresetInfo> {
        self.presets.iter().find(|p| p.bank == bank && p.program == program)
    }

    /// `zonesFor(presetIndex, key, vel)`: every zone that sounds for a hit.
    fn zones_for(&self, preset: usize, key: f64, vel: f64) -> Result<Vec<ResolvedZone>, String> {
        let p = &self.preset_data[preset];
        let mut out = Vec::new();
        for pz in &p.zones {
            let pg = merge_level(&p.global, pz);
            let (pk_lo, pk_hi) = range_of(&pg, g::KEY_RANGE);
            if key < pk_lo || key > pk_hi {
                continue;
            }
            let (pv_lo, pv_hi) = range_of(&pg, g::VEL_RANGE);
            if vel < pv_lo || vel > pv_hi {
                continue;
            }
            let inst_idx = pg[&g::INSTRUMENT];
            let inst = self
                .instrument_data
                .get(usize::from(inst_idx))
                .ok_or_else(|| format!("sf2: preset references missing instrument {inst_idx}"))?;
            for iz in &inst.zones {
                let ig = merge_level(&inst.global, iz);
                let (ik_lo, ik_hi) = range_of(&ig, g::KEY_RANGE);
                if key < ik_lo || key > ik_hi {
                    continue;
                }
                let (iv_lo, iv_hi) = range_of(&ig, g::VEL_RANGE);
                if vel < iv_lo || vel > iv_hi {
                    continue;
                }
                let sample_idx = usize::from(ig[&g::SAMPLE_ID]);
                if sample_idx >= self.samples.len() {
                    return Err(format!("sf2: zone references missing sample {sample_idx}"));
                }
                out.push(self.resolve_zone(
                    &ig,
                    &pg,
                    sample_idx,
                    (js_max(pk_lo, ik_lo), js_min(pk_hi, ik_hi)),
                    (js_max(pv_lo, iv_lo), js_min(pv_hi, iv_hi)),
                ));
            }
        }
        Ok(out)
    }

    /// `resolveZone`.
    fn resolve_zone(
        &self,
        ig: &GenMap,
        pg: &GenMap,
        sample_index: usize,
        keys: (f64, f64),
        vels: (f64, f64),
    ) -> ResolvedZone {
        let sample = &self.samples[sample_index];
        // The instrument's value (or the default) plus the preset's, relative.
        let add = |op: u16, def: f64| signed(ig, op).unwrap_or(def) + signed(pg, op).unwrap_or(0.0);
        // What the spec forbids at preset level reads the instrument only.
        let inst_s = |op: u16, def: f64| signed(ig, op).unwrap_or(def);
        let inst_u = |op: u16, def: f64| ig.get(&op).map_or(def, |&v| f64::from(v));

        let root_override = inst_s(g::OVERRIDING_ROOT_KEY, -1.0);
        let orig_pitch = if sample.original_pitch > 127.0 { 60.0 } else { sample.original_pitch };
        let root_key = if root_override >= 0.0 { root_override } else { orig_pitch };

        let length = sample.end - sample.start;
        let start = inst_s(g::START_ADDRS_OFFSET, 0.0) + 32768.0 * inst_s(g::START_ADDRS_COARSE_OFFSET, 0.0);
        let end = length + inst_s(g::END_ADDRS_OFFSET, 0.0) + 32768.0 * inst_s(g::END_ADDRS_COARSE_OFFSET, 0.0);
        let loop_start = sample.loop_start - sample.start
            + inst_s(g::STARTLOOP_ADDRS_OFFSET, 0.0)
            + 32768.0 * inst_s(g::STARTLOOP_ADDRS_COARSE_OFFSET, 0.0);
        let loop_end = sample.loop_end - sample.start
            + inst_s(g::ENDLOOP_ADDRS_OFFSET, 0.0)
            + 32768.0 * inst_s(g::ENDLOOP_ADDRS_COARSE_OFFSET, 0.0);

        let link = sample.sample_type & 0x7fff;
        let linked_sample_index = ((link == 2 || link == 4 || link == 8)
            && sample.sample_link < self.samples.len() as f64)
            .then_some(sample.sample_link as usize);
        // bellows also resolves the scale tuning, exclusive class, the envelope's delay and the
        // lowpass; the bridge passes none of them on, so they aren't here.
        ResolvedZone {
            sample_index,
            linked_sample_index,
            key_lo: keys.0,
            key_hi: keys.1,
            vel_lo: vels.0,
            vel_hi: vels.1,
            root_key,
            coarse_tune: clamp(add(g::COARSE_TUNE, 0.0), -120.0, 120.0),
            fine_tune: clamp(add(g::FINE_TUNE, 0.0), -99.0, 99.0),
            sample_modes: f64::from(inst_u(g::SAMPLE_MODES, 0.0) as u32 & 3),
            attenuation: centibels_to_gain(clamp(add(g::INITIAL_ATTENUATION, 0.0), 0.0, 1440.0)),
            pan: clamp(add(g::PAN, 0.0), -500.0, 500.0) / 500.0,
            start,
            end,
            loop_start,
            loop_end,
            env: [
                timecents_to_seconds(add(g::ATTACK_VOL_ENV, -12000.0)),
                timecents_to_seconds(add(g::HOLD_VOL_ENV, -12000.0)),
                timecents_to_seconds(add(g::DECAY_VOL_ENV, -12000.0)),
                centibels_to_gain(clamp(add(g::SUSTAIN_VOL_ENV, 0.0), 0.0, 1440.0)),
                timecents_to_seconds(add(g::RELEASE_VOL_ENV, -12000.0)),
            ],
        }
    }

    /// `sampleData(sampleIndex)`: a sample's frames in [-1, 1), with its `sm24` low bytes when
    /// the file has enough of them. (bellows caches them per sample; each is read the same.)
    fn sample_data(&self, index: usize) -> Result<Vec<f32>, String> {
        let h = self.samples.get(index).ok_or_else(|| format!("sf2: sample index {index} out of range"))?;
        if h.sample_type & 0x8000 != 0 {
            return Err(format!("sf2: ROM sample \"{}\" carries no data", h.name));
        }
        let smpl = self.smpl.ok_or("sf2: file has no smpl chunk")?;
        let n = h.end - h.start;
        if n < 0.0 || h.end * 2.0 > smpl.size as f64 {
            return Err(format!("sf2: sample \"{}\" lies outside the smpl chunk", h.name));
        }
        let view = View(&self.bytes);
        let (start, n) = (h.start as usize, n as usize);
        let base = smpl.offset + start * 2;
        let out: Vec<f32> = match self.sm24.filter(|c| c.size as f64 >= h.end) {
            Some(sm24) => (0..n)
                .map(|i| {
                    ((f64::from(view.i16(base + i * 2)) * 256.0 + f64::from(view.u8(sm24.offset + start + i)))
                        / 8388608.0) as f32
                })
                .collect(),
            None => (0..n).map(|i| (f64::from(view.i16(base + i * 2)) / 32768.0) as f32).collect(),
        };
        Ok(out)
    }
}

/// `zoneId`: a resolved zone's identity, as bellows joins it.
fn zone_id(z: &ResolvedZone) -> String {
    [
        z.sample_index as f64,
        z.key_lo,
        z.key_hi,
        z.vel_lo,
        z.vel_hi,
        z.root_key,
        z.coarse_tune,
        z.fine_tune,
        z.sample_modes,
        z.attenuation,
        z.pan,
        z.start,
        z.end,
        z.loop_start,
        z.loop_end,
        z.env[0],
        z.env[1],
        z.env[2],
        z.env[3],
        z.env[4],
    ]
    .map(number_to_string)
    .join("|")
}

fn num(n: f64) -> Value {
    Value::Num(n)
}

/// `subarray(start, end)` of a sample's frames (both already in range).
fn slice(data: &[f32], start: f64, end: f64) -> Value {
    Value::F32(Arc::new(data[start as usize..end.max(start) as usize].to_vec()))
}

/// `sampleZoneFromResolved`: a sampler zone (`SampleZone`), as the kernel is sent it.
fn sample_zone(sf: &SoundFont, z: &ResolvedZone) -> Result<Value, String> {
    let sample = &sf.samples[z.sample_index];
    let full = sf.sample_data(z.sample_index)?;
    let len = full.len() as f64;
    let start = clamp(z.start, 0.0, len);
    let end = clamp(z.end, start, len);
    let data = slice(&full, start, end);
    let data_len = end - start;
    let data_r = match z.linked_sample_index {
        Some(r) if sample.sample_type & 0x7fff == 4 => {
            let full_r = sf.sample_data(r)?;
            let len_r = full_r.len() as f64;
            slice(&full_r, js_min(start, len_r), js_min(end, len_r))
        }
        _ => Value::Undefined,
    };
    let loop_mode = match z.sample_modes {
        1.0 => "loop",
        3.0 => "loopRelease",
        _ => "none",
    };
    let (loop_start, loop_end) = (z.loop_start - start, z.loop_end - start);
    let valid = loop_mode != "none" && loop_start >= 0.0 && loop_end > loop_start + 1.0 && loop_end <= data_len;
    let mut env = Map::new();
    for (k, v) in ["attack", "hold", "decay", "sustain", "release"].into_iter().zip(z.env) {
        env.insert(k.to_owned(), num(v));
    }
    let fields = [
        ("data", data),
        ("dataR", data_r),
        ("sampleRate", num(sample.sample_rate)),
        ("rootKey", num(z.root_key)),
        ("fineTune", num(z.fine_tune + z.coarse_tune * 100.0 + sample.pitch_correction)),
        ("keyLo", num(z.key_lo)),
        ("keyHi", num(z.key_hi)),
        ("velLo", num(z.vel_lo)),
        ("velHi", num(z.vel_hi)),
        ("loopStart", if valid { num(loop_start) } else { Value::Undefined }),
        ("loopEnd", if valid { num(loop_end) } else { Value::Undefined }),
        ("loopMode", Value::from(if valid { loop_mode } else { "none" })),
        ("gainDb", num(gain_to_db(z.attenuation))),
        ("pan", num(z.pan)),
        ("env", Value::object(env)),
    ];
    let mut m = Map::new();
    for (k, v) in fields {
        m.insert(k.to_owned(), v);
    }
    Ok(Value::object(m))
}

/// `samplerBankFromSf2(sf, bank, program).zones`: every distinct zone of one preset, found by
/// probing each key and velocity split, stereo pairs as one zone.
pub fn sampler_zones(sf: &SoundFont, bank: f64, program: f64) -> Result<Vec<Value>, String> {
    let preset = sf.preset(bank, program).ok_or_else(|| {
        format!("soundfont: no preset at bank {} program {}", number_to_string(bank), number_to_string(program))
    })?;
    let mut seen = HashSet::new();
    let mut resolved = Vec::new();
    for key in 0..128 {
        let mut vel = 0.0;
        while vel < 128.0 {
            let zones = sf.zones_for(preset.index, f64::from(key), vel)?;
            if zones.is_empty() {
                vel += 1.0;
                continue;
            }
            // On to the earliest range end, so every velocity split is hit.
            let mut min_hi = 127.0;
            for z in zones {
                if z.vel_hi < min_hi {
                    min_hi = z.vel_hi;
                }
                if seen.insert(zone_id(&z)) {
                    resolved.push(z);
                }
            }
            vel = js_max(min_hi + 1.0, vel + 1.0);
        }
    }
    // A right sample its left zone took for its pair is skipped.
    let right_of_pair = |z: &ResolvedZone| sf.samples[z.sample_index].sample_type & 0x7fff;
    let consumed: HashSet<usize> =
        resolved.iter().filter(|z| right_of_pair(z) == 4).filter_map(|z| z.linked_sample_index).collect();
    resolved
        .iter()
        .filter(|z| !(right_of_pair(z) == 2 && consumed.contains(&z.sample_index)))
        .map(|z| sample_zone(sf, z))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn units_are_bellows() {
        assert_eq!(timecents_to_seconds(-32768.0), 0.0);
        assert_eq!(timecents_to_seconds(0.0), 1.0);
        assert_eq!(centibels_to_gain(0.0), 1.0);
        assert_eq!(gain_to_db(0.0), -200.0);
    }

    #[test]
    fn what_isnt_a_font_says_so() {
        let parse = |b: &[u8]| SoundFont::parse(Arc::new(b.to_vec())).err();
        assert_eq!(parse(b"RIFF"), Some("sf2: not a RIFF file".into()));
        assert_eq!(parse(b"RIFF\x04\0\0\0WAVEfmt "), Some("sf2: RIFF form is not sfbk".into()));
        assert_eq!(parse(b"RIFF\x04\0\0\0sfbk"), Some("sf2: missing INFO list".into()));
        assert_eq!(parse(b"RIFF\x20\0\0\0sfbkLIST\xff\0\0\0"), Some("sf2: chunk LIST overruns its parent".into()));
    }
}
