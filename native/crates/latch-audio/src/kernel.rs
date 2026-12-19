//! bellows' kernel as bellowsjs 1.0.0 drives its WebAssembly module: a port of the glue
//! (`WasmKernel` in `bellows/src/kernel/wasm-kernel.gen.ts`) over the same C ABI linked natively.
//! A message here makes the calls the glue makes, in the same order, so the module's ids, name
//! table and voices come out as they do in the browser, and so do its samples.
//!
//! What a native kernel can't play, it refuses with an error, as the processor reports one:
//! JavaScript units (a plugin's engines, tier 3 `defOp` DSP) and a seed the module can't hash as
//! the TypeScript does, which the browser plays in TypeScript instead.
//!
//! The C++ keeps two tables in globals (a name id's param index per unit, and its canonical name),
//! which a fresh WebAssembly instance starts empty. Natively there is one copy per process, so one
//! kernel lives at a time (a second waits for the first to drop) and each starts by clearing the
//! entries any earlier one wrote.

use crate::ffi;
use crate::message::{FxSpec, Message, Zone};
use crate::vocal::{self, VoicePool};
use latch_value::{Map, Value};
use std::cell::Cell;
use std::collections::HashMap;
use std::ffi::c_int;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};

/// The build the glue is bellowsjs 1.0.0's for (`WASM_MANIFEST_HASH`, `WASM_ABI_VERSION`).
const MANIFEST_HASH: u32 = 0xe243_50b6;
const ABI_VERSION: c_int = 2;

const KIND_CHANNEL: c_int = 0;
const KIND_BUS: c_int = 1;
const KIND_MASTER: c_int = 2;

/// A unit of the module (`manifest.gen.json`, in the module's order).
#[derive(Debug)]
pub struct Unit {
    pub index: c_int,
    pub id: String,
    pub kind: String,
    pub polyphony: Option<f64>,
    pub options: Vec<String>,
    /// Each param's name and default, in spec order.
    pub params: Vec<(String, f64)>,
    /// Params then calls, by name: the index the module sets.
    pub names: HashMap<String, c_int>,
}

/// The module's units, from the manifest it was built with.
pub fn units() -> &'static [Unit] {
    static UNITS: OnceLock<Vec<Unit>> = OnceLock::new();
    UNITS.get_or_init(|| {
        let json = include_str!("../../../third_party/bellowsjs/packages/bellows-wasm/src/manifest.gen.json");
        let list: serde_json::Value = serde_json::from_str(json).expect("bellows' manifest");
        let strs = |v: &serde_json::Value| -> Vec<String> {
            v.as_array().map(|a| a.iter().filter_map(|s| s.as_str().map(String::from)).collect()).unwrap_or_default()
        };
        list.as_array()
            .expect("the manifest is a list")
            .iter()
            .enumerate()
            .map(|(i, u)| {
                let params: Vec<(String, f64)> = u["params"]
                    .as_array()
                    .expect("params")
                    .iter()
                    .map(|p| (p["name"].as_str().expect("name").to_string(), p["default"].as_f64().expect("default")))
                    .collect();
                let names = params
                    .iter()
                    .map(|p| p.0.clone())
                    .chain(strs(&u["calls"]))
                    .enumerate()
                    .map(|(i, n)| (n, i as c_int))
                    .collect();
                Unit {
                    index: i as c_int,
                    id: u["id"].as_str().expect("id").to_string(),
                    kind: u["kind"].as_str().expect("kind").to_string(),
                    polyphony: u["polyphony"].as_f64(),
                    options: strs(&u["options"]),
                    params,
                    names,
                }
            })
            .collect()
    })
}

fn unit(kind: &str, id: &str) -> Option<&'static Unit> {
    units().iter().find(|u| u.kind == kind && u.id == id)
}

fn engines() -> impl Iterator<Item = &'static Unit> {
    units().iter().filter(|u| u.kind == "engine")
}

/// One kernel at a time (the module's globals), and how far the earlier ones wrote its name table.
static BUSY: Mutex<bool> = Mutex::new(false);
static FREED: Condvar = Condvar::new();
static NAMES_WRITTEN: AtomicUsize = AtomicUsize::new(0);

/// A number as a key of a JavaScript `Map` (SameValueZero), as the glue keys channels and buses.
fn key(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        f64::NAN.to_bits()
    } else {
        x.to_bits()
    }
}

/// `ToInt32`, what a JavaScript number becomes passed to the module's `i32`.
fn to_int32(x: f64) -> c_int {
    if !x.is_finite() {
        return 0;
    }
    let m = x.trunc().rem_euclid(4_294_967_296.0);
    (if m >= 2_147_483_648.0 { m - 4_294_967_296.0 } else { m }) as c_int
}

/// `tsClamp`: NaN takes the low edge.
fn ts_clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v >= lo { if v <= hi { v } else { hi } } else { lo }
}

/// A param as the TypeScript pool keeps a creation param (`createParam`): a non-finite number is
/// dropped.
fn create_param<'a>(params: &'a Map, name: &str) -> Option<&'a Value> {
    match params.get(name) {
        Some(Value::Num(x)) if !x.is_finite() => None,
        v => v,
    }
}

fn names_param(params: &Map, name: &str) -> bool {
    matches!(params.get(name), Some(v) if !matches!(v, Value::Num(x) if !x.is_finite()))
}

/// `voiceVariant`: bit 0 the string's second polarization, bit 1 the bounded high frequency path.
fn voice_variant(u: &Unit, params: &Map) -> c_int {
    let mut v = 0;
    if u.id == "string" && names_param(params, "polDetune") {
        v |= 1;
    }
    if u.options.iter().any(|o| o == "boundedHighFreq")
        && create_param(params, "boundedHighFreq").is_some_and(Value::truthy)
    {
        v |= 2;
    }
    v
}

/// `fxAux`: the create-time capacity option an effect reads, NaN for none.
fn fx_aux(id: &str, params: Option<&Map>) -> f64 {
    let opt = match id {
        "delay" | "tapeDelay" | "multitap" => "maxSeconds",
        "fdn" => "maxSize",
        _ => return f64::NAN,
    };
    match params.and_then(|p| p.get(opt)) {
        Some(Value::Num(x)) => *x,
        _ => f64::NAN,
    }
}

/// `WasmKernel.seedFits`: one byte per UTF-16 unit, and short enough for the module's labels.
fn seed_fits(seed: &Value) -> Option<Vec<u8>> {
    let Value::Str(s) = seed else { return None };
    let units: Vec<u16> = s.encode_utf16().collect();
    if units.len() > 450 || units.iter().any(|&u| u == 0 || u > 255) {
        return None;
    }
    Some(units.into_iter().map(|u| u as u8).chain([0]).collect())
}

/// A unit the module calls back for: a direct input, or a vocal channel's voices.
enum Foreign {
    Input(usize),
    Vocal(Box<VoicePool>),
}

/// The foreign units and the direct inputs of the block being rendered: what the module's
/// callbacks reach, through [`HOSTED`], while it renders or takes a channel's param or a panic.
#[derive(Default)]
struct Hosted {
    held: Vec<Option<Foreign>>,
    free: Vec<usize>,
    /// The module's param names by id (`WasmKernel.names`), which a foreign param names its param by.
    names: Vec<String>,
    /// Direct input `k` (1 based) at `k - 1`: its channels for this block, none when unconnected.
    inputs: Vec<Vec<Vec<f32>>>,
    block: usize,
}

thread_local! {
    static HOSTED: Cell<*mut Hosted> = const { Cell::new(std::ptr::null_mut()) };
}

/// A built effect: the module's, with its unit's param indices.
struct Slot {
    fx: *mut ffi::Fx,
    unit: &'static Unit,
}

struct Channel {
    handle: Option<usize>,
    chain: Vec<Slot>,
    source: bool,
}

struct BankEntry {
    unit: Option<&'static Unit>,
    reference: *mut ffi::BankRef,
}

/// Direct inputs and outputs for a block (an `AudioWorkletNode`'s `inputs` and `outputs` past the
/// master): `inputs[k - 1]` is direct input k's channels, `outputs[o - 1]` direct output o's.
pub struct Io<'a> {
    pub inputs: &'a [Vec<Vec<f32>>],
    pub outputs: &'a mut [Vec<Vec<f32>>],
}

pub struct Kernel {
    k: *mut ffi::K,
    sample_rate: f64,
    block: usize,
    name_ids: HashMap<String, c_int>,
    index_ids: HashMap<u64, c_int>,
    index_of_name: HashMap<String, f64>,
    /// The realm's interned param names (`internParamAt`), by index.
    param_names: HashMap<u64, String>,
    ids: HashMap<u64, c_int>,
    channels: HashMap<u64, Channel>,
    buses: HashMap<u64, Vec<Slot>>,
    master: Vec<Slot>,
    banks: HashMap<String, BankEntry>,
    hosted: Box<Hosted>,
    input_count: usize,
    io_want: usize,
    io_n: usize,
}

// The module has no thread of its own: a kernel is used from one thread at a time, and only one
// exists at a time (BUSY).
unsafe impl Send for Kernel {}

impl Kernel {
    /// The module's kernel at a rate, rendering blocks of `block` frames (128, as a worklet's).
    /// Waits while another kernel is alive. Fails above the rates the module serves (192 kHz).
    pub fn new(sample_rate: f64, block: usize) -> Result<Kernel, String> {
        {
            let mut busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
            while *busy {
                busy = FREED.wait(busy).unwrap_or_else(|e| e.into_inner());
            }
            *busy = true;
        }
        // As the glue refuses a module from another build: the manifest and calls it was written
        // for, in double.
        let (hash, abi, real) = unsafe { (ffi::bw_manifest_hash(), ffi::bw_abi_version(), ffi::bw_real_bytes()) };
        if (hash, abi, real) != (MANIFEST_HASH, ABI_VERSION, 8) {
            release();
            return Err(format!(
                "bellows: the kernel is from another build (manifest {hash:08x}, calls version {abi}, {real} byte reals); \
                 this glue is bellowsjs 1.0.0's (manifest {MANIFEST_HASH:08x}, calls version {ABI_VERSION}, double)"
            ));
        }
        let k = unsafe {
            ffi::bw_init();
            // What a fresh module's tables hold: no name bound anywhere.
            let count = ffi::bw_unit_count();
            for id in 0..NAMES_WRITTEN.load(Ordering::Relaxed) as c_int {
                ffi::bw_k_name_canon(id, -1);
                for u in 0..count {
                    ffi::bw_k_name_unit(id, u, -1);
                }
            }
            ffi::bw_k_new(sample_rate, block as c_int)
        };
        if k.is_null() {
            release();
            return Err(if sample_rate > 192_000.0 {
                format!("bellows-wasm: the module's kernel serves rates up to 192000 Hz, not {sample_rate}")
            } else {
                "bellows-wasm: could not create the kernel".into()
            });
        }
        Ok(Kernel {
            k,
            sample_rate,
            block,
            name_ids: HashMap::new(),
            index_ids: HashMap::new(),
            index_of_name: HashMap::new(),
            param_names: HashMap::new(),
            ids: HashMap::new(),
            channels: HashMap::new(),
            buses: HashMap::new(),
            master: Vec::new(),
            banks: HashMap::new(),
            hosted: Box::new(Hosted { block, ..Hosted::default() }),
            input_count: 0,
            io_want: 0,
            io_n: 0,
        })
    }

    pub fn sample_rate(&self) -> f64 {
        self.sample_rate
    }

    pub fn block_size(&self) -> usize {
        self.block
    }

    pub fn current_frame(&self) -> f64 {
        unsafe { ffi::bw_k_frame(self.k) }
    }

    /// The processor locks the kernel's frame to the context's before each block.
    pub fn set_frame(&mut self, frame: f64) {
        unsafe { ffi::bw_k_set_frame(self.k, frame) }
    }

    pub fn voice_count(&self) -> usize {
        unsafe { ffi::bw_k_voices(self.k) as usize }
    }

    /// Peak left and right, RMS left and right, of the last block.
    pub fn meter(&self) -> [f64; 4] {
        unsafe { *(ffi::bw_k_meter(self.k) as *const [f64; 4]) }
    }

    fn id_of(&mut self, x: f64) -> c_int {
        let n = self.ids.len() as c_int;
        *self.ids.entry(key(x)).or_insert(n)
    }

    fn name_id(&mut self, name: &str) -> c_int {
        if let Some(&id) = self.name_ids.get(name) {
            return id;
        }
        let id = self.hosted.names.len() as c_int;
        self.hosted.names.push(name.to_string());
        self.name_ids.insert(name.to_string(), id);
        for u in engines() {
            if let Some(&i) = u.names.get(name) {
                unsafe { ffi::bw_k_name_unit(id, u.index, i) };
            }
        }
        id
    }

    fn bind_id(&mut self, id: c_int, name: &str) {
        let canon = self.name_id(name);
        unsafe { ffi::bw_k_name_canon(id, canon) };
        self.hosted.names[id as usize] = name.to_string();
        for u in engines() {
            unsafe { ffi::bw_k_name_unit(id, u.index, u.names.get(name).copied().unwrap_or(-1)) };
        }
    }

    fn index_id(&mut self, index: f64) -> c_int {
        if let Some(&id) = self.index_ids.get(&key(index)) {
            return id;
        }
        let id = self.hosted.names.len() as c_int;
        self.hosted.names.push(String::new());
        self.index_ids.insert(key(index), id);
        if let Some(name) = self.param_names.get(&key(index)).cloned() {
            self.index_of_name.insert(name.clone(), index);
            self.bind_id(id, &name);
        }
        id
    }

    /// Runs a call into the module that may call back for a foreign unit, with [`HOSTED`] set.
    fn hosting(&mut self, f: impl FnOnce(*mut ffi::K)) {
        HOSTED.with(|h| h.set(&mut *self.hosted));
        f(self.k);
        HOSTED.with(|h| h.set(std::ptr::null_mut()));
    }

    fn hold(&mut self, f: Foreign) -> usize {
        let h = self.hosted.free.pop().unwrap_or(self.hosted.held.len());
        if h == self.hosted.held.len() {
            self.hosted.held.push(None);
        }
        self.hosted.held[h] = Some(f);
        h
    }

    fn release_handle(&mut self, h: Option<usize>) {
        if let Some(h) = h {
            self.hosted.held[h] = None;
            self.hosted.free.push(h);
        }
    }

    /// Applies one message, as the processor does (an error is what it would report).
    pub fn apply(&mut self, msg: &Message) -> Result<(), String> {
        let k = self.k;
        match msg {
            Message::CreateChannel { id, engine_id, params, seed, polyphony } => {
                self.create_channel(*id, Some((engine_id, params, seed, *polyphony)), None)?;
            }
            Message::CreateInputChannel { id, input } => {
                let input = input.floor();
                if input >= 1.0 {
                    self.create_channel(*id, None, Some(input as usize))?;
                }
            }
            Message::ChannelOutput { id, output } => {
                if self.channels.contains_key(&key(*id)) {
                    let out = output.floor();
                    let out = if out >= 0.0 { out.min(2_147_483_647.0) } else { 0.0 };
                    let cid = self.id_of(*id);
                    unsafe { ffi::bw_k_channel_output(k, cid, to_int32(out)) };
                }
            }
            Message::RemoveChannel { id } => {
                if let Some(c) = self.channels.remove(&key(*id)) {
                    self.drop_channel(c);
                }
                let cid = self.id_of(*id);
                unsafe { ffi::bw_k_channel_remove(k, cid) };
            }
            Message::ChannelFx { id, chain } => {
                if self.channels.contains_key(&key(*id)) {
                    let cid = self.id_of(*id);
                    let slots = self.build_chain(chain)?;
                    let old = std::mem::take(&mut self.channels.get_mut(&key(*id)).expect("checked").chain);
                    let placed = self.install_chain(KIND_CHANNEL, cid, slots, old)?;
                    self.channels.get_mut(&key(*id)).expect("checked").chain = placed;
                }
            }
            Message::FxParam { channel_id, fx_index, name, value } => {
                if let Some(c) = self.channels.get(&key(*channel_id)) {
                    fx_param(slot_at(&c.chain, *fx_index), name, value);
                }
            }
            Message::ChannelParam { id, name, value } => {
                if self.channels.contains_key(&key(*id)) {
                    if let Some(&index) = self.index_of_name.get(name)
                        && let Some(&ramped) = self.index_ids.get(&key(index))
                    {
                        let cid = self.id_of(*id);
                        unsafe { ffi::bw_k_clear_ramps(k, cid, ramped) };
                    }
                    let cid = self.id_of(*id);
                    let nid = self.name_id(name);
                    let value = *value;
                    self.hosting(|k| unsafe { ffi::bw_k_channel_param(k, cid, nid, value) });
                }
            }
            Message::ChannelGain { id, gain } => {
                let cid = self.id_of(*id);
                unsafe { ffi::bw_k_channel_gain(k, cid, *gain) };
            }
            Message::ChannelPan { id, pan } => {
                let cid = self.id_of(*id);
                unsafe { ffi::bw_k_channel_pan(k, cid, ts_clamp(*pan, -1.0, 1.0)) };
            }
            Message::CreateBus { id, chain, return_level } => {
                let slots = self.build_chain(chain)?;
                let bid = self.id_of(*id);
                if unsafe { ffi::bw_k_bus(k, bid, *return_level) } == 0 {
                    free_slots(slots);
                    return Err("bellows-wasm: out of memory".into());
                }
                // The module freed the old bus's effects with it.
                self.buses.remove(&key(*id));
                let placed = self.install_chain(KIND_BUS, bid, slots, Vec::new())?;
                self.buses.insert(key(*id), placed);
            }
            Message::BusFxParam { bus_id, fx_index, name, value } => {
                if let Some(chain) = self.buses.get(&key(*bus_id)) {
                    fx_param(slot_at(chain, *fx_index), name, value);
                }
            }
            Message::Send { channel_id, bus_id, level } => {
                let cid = self.id_of(*channel_id);
                let bid = self.id_of(*bus_id);
                unsafe { ffi::bw_k_send(k, cid, bid, *level) };
            }
            Message::MasterFx { chain } => {
                let slots = self.build_chain(chain)?;
                let old = std::mem::take(&mut self.master);
                self.master = self.install_chain(KIND_MASTER, 0, slots, old)?;
            }
            Message::MasterFxParam { fx_index, name, value } => fx_param(slot_at(&self.master, *fx_index), name, value),
            Message::MasterGain { gain } => unsafe { ffi::bw_k_master_gain(k, *gain) },
            Message::Events(events) => {
                for e in events {
                    let a = if e.kind == 2.0 || e.kind == 3.0 { f64::from(self.index_id(e.a)) } else { e.a };
                    let target = self.id_of(e.target);
                    unsafe { ffi::bw_k_event(k, e.time, to_int32(e.kind), target, a, e.b, e.c) };
                }
            }
            Message::InternParam { name, index } => {
                self.param_names.insert(key(*index), name.clone());
                self.index_of_name.insert(name.clone(), *index);
                if let Some(&id) = self.index_ids.get(&key(*index)) {
                    self.bind_id(id, name);
                }
            }
            Message::RegisterBank { bank_id, zones } => {
                let bank = sampler_bank(zones)?;
                self.set_bank(format!("sampler:{bank_id}"), "sampler", bank);
            }
            Message::RegisterGrain { bank_id, data, sample_rate } => {
                let ptr = copy_in(data, data.len())?;
                let bank = unsafe { ffi::bw_bank_grain_new(ptr, data.len() as u32, *sample_rate) };
                if bank.is_null() {
                    unsafe { ffi::free(ptr.cast()) };
                    return Err("bellows-wasm: out of memory for a grain bank".into());
                }
                self.set_bank(format!("granular:{bank_id}"), "granular", bank);
            }
            Message::DefOp { .. } => return Err("bellows: a native kernel can't play JavaScript DSP (defOp)".into()),
            Message::Panic => self.hosting(|k| unsafe { ffi::bw_k_panic(k) }),
        }
        Ok(())
    }

    fn set_bank(&mut self, id: String, unit_id: &str, bank: *mut ffi::Bank) {
        if let Some(old) = self.banks.get(&id) {
            unsafe { ffi::bw_k_bank_drop(self.k, old.reference) };
        }
        let reference = unsafe { ffi::bw_k_bank_add(self.k, bank) };
        self.banks.insert(id, BankEntry { unit: unit("engine", unit_id), reference });
    }

    /// `createChannel`, or `createInputChannel` with its input (1 based).
    fn create_channel(
        &mut self,
        id: f64,
        engine: Option<(&String, &Map, &Value, Option<f64>)>,
        input: Option<usize>,
    ) -> Result<(), String> {
        let empty = Map::new();
        let mut vocal: Option<VoicePool> = None;
        let (unit_ref, bank_ref, params, seed) = match engine {
            Some((engine_id, params, seed, polyphony))
                if !self.banks.contains_key(engine_id.as_str()) && engine_id == vocal::ENGINE_ID =>
            {
                // bellows-voice's engine, a plugin's: its voices in a pool the module calls back to.
                vocal =
                    Some(VoicePool::new(self.sample_rate, params, seed, polyphony).map_err(|e| format!("Error: {e}"))?);
                (None, std::ptr::null_mut(), params, vec![0])
            }
            Some((engine_id, params, seed, _)) => {
                let (u, bank) = match self.banks.get(engine_id.as_str()) {
                    Some(b) => (b.unit, b.reference),
                    None => match unit("engine", engine_id) {
                        Some(u) => (Some(u), std::ptr::null_mut()),
                        None => return Err(format!("Error: unknown engine: {engine_id}")),
                    },
                };
                let Some(u) = u else { return Err(format!("Error: unknown engine: {engine_id}")) };
                let Some(seed) = seed_fits(seed) else {
                    return Err(format!("bellows: the seed of a {engine_id} channel needs the TypeScript kernel"));
                };
                (Some(u), bank, params, seed)
            }
            None => (None, std::ptr::null_mut(), &empty, vec![0]),
        };
        let mut rec_ids: Vec<c_int> = Vec::new();
        let mut rec_vals: Vec<f64> = Vec::new();
        for (name, v) in params {
            if let Value::Num(x) = v
                && x.is_finite()
            {
                rec_ids.push(self.name_id(name));
                rec_vals.push(*x);
            }
        }
        let (unit_index, poly, variant, vals) = match unit_ref {
            Some(u) => {
                let polyphony = engine.and_then(|e| e.3).or(u.polyphony).unwrap_or(16.0);
                let vals: Vec<f64> = u
                    .params
                    .iter()
                    .map(|(name, default)| match create_param(params, name) {
                        Some(Value::Num(x)) => *x,
                        _ => *default,
                    })
                    .collect();
                (u.index, to_int32(polyphony), voice_variant(u, params), vals)
            }
            None if vocal.is_some() => (-1, 0, 0, Vec::new()),
            None => (-2, 0, 0, Vec::new()),
        };
        let handle = match (input, vocal) {
            (Some(i), _) => Some(self.hold(Foreign::Input(i))),
            (None, Some(pool)) => Some(self.hold(Foreign::Vocal(Box::new(pool)))),
            (None, None) => None,
        };
        let cid = self.id_of(id);
        let ok = unsafe {
            ffi::bw_k_channel(
                self.k,
                cid,
                unit_index,
                handle.map_or(-1, |h| h as c_int),
                seed.as_ptr().cast(),
                vals.as_ptr(),
                variant,
                poly,
                rec_ids.as_ptr(),
                rec_vals.as_ptr(),
                rec_ids.len() as c_int,
                bank_ref,
            )
        };
        if ok == 0 {
            self.release_handle(handle);
            let what = engine.map_or("direct input", |e| e.0.as_str());
            return Err(format!("Error: bellows-wasm: could not create a {what} channel"));
        }
        if let Some(old) = self.channels.remove(&key(id)) {
            self.drop_channel(old);
        }
        self.channels.insert(key(id), Channel { handle, chain: Vec::new(), source: input.is_some() });
        if input.is_some() {
            self.input_count += 1;
        }
        Ok(())
    }

    fn drop_channel(&mut self, c: Channel) {
        self.release_handle(c.handle);
        if c.source {
            self.input_count -= 1;
        }
    }

    /// Builds every effect of a chain before the old one is touched.
    fn build_chain(&mut self, chain: &[FxSpec]) -> Result<Vec<Slot>, String> {
        let mut out: Vec<Slot> = Vec::new();
        for spec in chain {
            let Some(u) = unit("effect", &spec.effect_id) else {
                free_slots(out);
                return Err(format!("Error: unknown effect: {}", spec.effect_id));
            };
            let p = spec.params.as_ref();
            let vals: Vec<f64> = u
                .params
                .iter()
                .map(|(name, default)| match p.and_then(|p| p.get(name)) {
                    Some(Value::Num(x)) => *x,
                    _ => *default,
                })
                .collect();
            let fx = unsafe { ffi::bw_fx_new(u.index, self.sample_rate, vals.as_ptr(), fx_aux(&spec.effect_id, p)) };
            if fx.is_null() {
                free_slots(out);
                return Err(format!(
                    "Error: bellows-wasm: could not create {} at {} Hz",
                    spec.effect_id, self.sample_rate
                ));
            }
            let slot = Slot { fx, unit: u };
            if let Some(p) = p {
                for (name, value) in p {
                    fx_param(Some(&slot), name, value);
                }
            }
            out.push(slot);
        }
        Ok(out)
    }

    /// Replaces a chain in the module with built slots, which it then owns.
    fn install_chain(&mut self, kind: c_int, id: c_int, slots: Vec<Slot>, old: Vec<Slot>) -> Result<Vec<Slot>, String> {
        unsafe { ffi::bw_k_chain_clear(self.k, kind, id) };
        drop(old);
        for (i, s) in slots.iter().enumerate() {
            if unsafe { ffi::bw_k_chain_push(self.k, kind, id, s.fx, -1) } == 0 {
                // The module freed the one it refused; the rest never reached it.
                for s in &slots[i + 1..] {
                    unsafe { ffi::bw_fx_free(s.fx) };
                }
                unsafe { ffi::bw_k_chain_clear(self.k, kind, id) };
                return Err("Error: bellows-wasm: out of memory building an effect chain".into());
            }
        }
        Ok(slots)
    }

    /// Renders one block into `out_l` and `out_r` (the master; each `block` frames), with the direct
    /// inputs and outputs when the host has them.
    pub fn process(&mut self, out_l: &mut [f32], out_r: &mut [f32], io: Option<Io>) {
        let n = self.block;
        let (inputs, outputs) = match io {
            Some(io) => (Some(io.inputs), Some(io.outputs)),
            None => (None, None),
        };
        let want = outputs.as_ref().map_or(0, |o| o.len());
        if want != self.io_want {
            self.io_want = want;
            if unsafe { ffi::bw_k_direct(self.k, want as c_int) } != 0 {
                self.io_n = want;
            }
        }
        if self.io_n > 0 {
            let counts = unsafe { std::slice::from_raw_parts_mut(ffi::bw_k_direct_counts(self.k), self.io_n + 1) };
            if let Some(outs) = &outputs {
                for o in 1..=self.io_n {
                    counts[o] = outs[o - 1].len() as i32;
                }
            }
        }
        if self.input_count > 0 {
            self.hosted.inputs = inputs.map(|i| i.to_vec()).unwrap_or_default();
        }
        self.hosting(|k| unsafe { ffi::bw_k_process(k) });
        unsafe {
            out_l[..n].copy_from_slice(std::slice::from_raw_parts(ffi::bw_k_out(self.k, 0), n));
            out_r[..n].copy_from_slice(std::slice::from_raw_parts(ffi::bw_k_out(self.k, 1), n));
        }
        if let Some(outs) = outputs {
            let bufs = unsafe { ffi::bw_k_direct_bufs(self.k) };
            for (o, chs) in outs.iter_mut().enumerate() {
                for (j, ch) in chs.iter_mut().enumerate() {
                    if j < 2 && o < self.io_n {
                        let src = unsafe { std::slice::from_raw_parts(bufs.add((2 * o + j) * n), n) };
                        copy_out(ch, src);
                    } else {
                        ch.fill(0.0);
                    }
                }
            }
        }
    }
}

impl Drop for Kernel {
    fn drop(&mut self) {
        unsafe {
            ffi::bw_k_free(self.k);
            for b in self.banks.values() {
                ffi::bw_k_bank_drop(std::ptr::null_mut(), b.reference);
            }
        }
        // Installed effects went with the kernel (a slot only points at its effect).
        NAMES_WRITTEN.fetch_max(self.hosted.names.len(), Ordering::Relaxed);
        release();
    }
}

fn release() {
    *BUSY.lock().unwrap_or_else(|e| e.into_inner()) = false;
    FREED.notify_one();
}

/// `copyOut`: the module's block into a host's array, zeros past it.
fn copy_out(dst: &mut [f32], src: &[f32]) {
    let n = dst.len().min(src.len());
    dst[..n].copy_from_slice(&src[..n]);
    dst[n..].fill(0.0);
}

/// `chain[fxIndex]`: an array index only.
fn slot_at(chain: &[Slot], index: f64) -> Option<&Slot> {
    if index >= 0.0 && index.fract() == 0.0 { chain.get(index as usize) } else { None }
}

/// `fxParam`: every number, NaN and the infinities too (the effect clamps them).
fn fx_param(slot: Option<&Slot>, name: &str, value: &Value) {
    if let Some(slot) = slot
        && let Some(&i) = slot.unit.names.get(name)
        && let Value::Num(x) = value
    {
        unsafe { ffi::bw_fx_set(slot.fx, i, *x) };
    }
}

fn free_slots(slots: Vec<Slot>) {
    for s in slots {
        unsafe { ffi::bw_fx_free(s.fx) };
    }
}

/// Audio copied into memory the module frees.
fn copy_in(data: &[f32], frames: usize) -> Result<*mut f32, String> {
    let ptr = unsafe { ffi::malloc(4 * frames.max(1)) }.cast::<f32>();
    if ptr.is_null() {
        return Err("Error: bellows-wasm: out of memory for a sample bank".into());
    }
    unsafe { std::ptr::copy_nonoverlapping(data.as_ptr(), ptr, frames) };
    Ok(ptr)
}

fn sampler_bank(zones: &[Zone]) -> Result<*mut ffi::Bank, String> {
    let bank = unsafe { ffi::bw_bank_sampler_new(zones.len() as c_int) };
    if bank.is_null() {
        return Err("Error: bellows-wasm: out of memory for a sample bank".into());
    }
    let nf = unsafe { ffi::bw_bank_zone_fields() } as usize;
    let opt = |x: Option<f64>| x.unwrap_or(f64::NAN);
    for (i, z) in zones.iter().enumerate() {
        let frames = match &z.data_r {
            Some(r) => z.data.len().min(r.len()),
            None => z.data.len(),
        };
        let fill = || -> Result<(), String> {
            let l = copy_in(&z.data, frames)?;
            let r = match &z.data_r {
                Some(r) => match copy_in(r, frames) {
                    Ok(p) => p,
                    Err(e) => {
                        unsafe { ffi::free(l.cast()) };
                        return Err(e);
                    }
                },
                None => std::ptr::null_mut(),
            };
            let env = z.env.unwrap_or([f64::NAN; 5]);
            let fields = [
                z.sample_rate,
                z.root_key,
                opt(z.fine_tune),
                z.key_lo,
                z.key_hi,
                z.vel_lo,
                z.vel_hi,
                opt(z.loop_start),
                opt(z.loop_end),
                match z.loop_mode.as_str() {
                    "loop" => 1.0,
                    "loopRelease" => 2.0,
                    _ => 0.0,
                },
                opt(z.gain_db),
                opt(z.pan),
                env[0],
                env[1],
                env[2],
                env[3],
                env[4],
                opt(z.round_robin_group),
                opt(z.seq_position),
            ];
            if fields.len() != nf {
                return Err(format!("bellows-wasm: a zone has {nf} fields here, not {}", fields.len()));
            }
            if unsafe { ffi::bw_bank_sampler_zone(bank, i as c_int, fields.as_ptr(), nf as c_int, l, r, frames as u32) }
                == 0
            {
                unsafe {
                    ffi::free(l.cast());
                    if !r.is_null() {
                        ffi::free(r.cast());
                    }
                }
            }
            Ok(())
        };
        if let Err(e) = fill() {
            unsafe { ffi::bw_bank_free(bank) };
            return Err(e);
        }
    }
    Ok(bank)
}

fn hosted<R>(f: impl FnOnce(&mut Hosted) -> R) -> Option<R> {
    let p = HOSTED.with(Cell::get);
    if p.is_null() { None } else { Some(f(unsafe { &mut *p })) }
}

/// A vocal channel's pool, for a handle the module calls back with.
fn pool_at(hosted: &mut Hosted, h: c_int) -> Option<&mut VoicePool> {
    match hosted.held.get_mut(usize::try_from(h).ok()?) {
        Some(Some(Foreign::Vocal(pool))) => Some(pool),
        _ => None,
    }
}

// The module's callbacks to the host for its foreign units: a direct input (`InputSource`: no
// notes, no params, its sound the input added in) or a vocal channel's pool.
#[unsafe(no_mangle)]
pub extern "C" fn host_ch_on(h: c_int, note: f64, freq: f64, vel: f64, frame: f64) {
    hosted(|x| pool_at(x, h).map(|p| p.note_on(note, freq, vel, frame)));
}
#[unsafe(no_mangle)]
pub extern "C" fn host_ch_off(h: c_int, note: f64) {
    hosted(|x| pool_at(x, h).map(|p| p.note_off(note)));
}
#[unsafe(no_mangle)]
pub extern "C" fn host_ch_alloff(h: c_int) {
    hosted(|x| pool_at(x, h).map(|p| p.all_notes_off()));
}
#[unsafe(no_mangle)]
pub extern "C" fn host_ch_param(h: c_int, name: c_int, value: f64) {
    hosted(|x| {
        let index = usize::try_from(name).ok().and_then(|n| x.names.get(n)).map_or(-1, |n| vocal::param_index(n));
        pool_at(x, h).map(|p| p.set_param(index, value))
    });
}
/// # Safety
///
/// The module calls it while it renders, with `l` and `r` its block's buffers (`block` frames each).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn host_ch_process(h: c_int, l: *mut f32, r: *mut f32, from: c_int, to: c_int) {
    hosted(|hosted| {
        let n = hosted.block;
        let (from, to) = (from.max(0), to.max(0).min(n as c_int));
        if let Some(pool) = pool_at(hosted, h) {
            unsafe { pool.process(l, r, from, to) };
            return;
        }
        let Some(Some(Foreign::Input(input))) = hosted.held.get(h as usize) else { return };
        let Some(bound) = hosted.inputs.get(input - 1) else { return };
        let Some(in_l) = bound.first() else { return };
        let in_r = bound.get(1).unwrap_or(in_l);
        let (l, r) = unsafe { (std::slice::from_raw_parts_mut(l, n), std::slice::from_raw_parts_mut(r, n)) };
        for i in from as usize..to as usize {
            l[i] += in_l.get(i).copied().unwrap_or(f32::NAN);
            r[i] += in_r.get(i).copied().unwrap_or(f32::NAN);
        }
    });
}
#[unsafe(no_mangle)]
pub extern "C" fn host_fx_process(_h: c_int, _l: *mut f32, _r: *mut f32, _n: c_int) {}
