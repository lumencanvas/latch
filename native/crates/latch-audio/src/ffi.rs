//! bellows-wasm's C ABI (`abi.cpp`, `kernel.cpp`, `banks.cpp` in bellowsjs 1.0.0), as the module
//! exports it, and the libc pieces the kernel takes ownership through.

use core::ffi::{c_char, c_int, c_void};

/// `bwasm::Kernel`.
pub type K = c_void;
/// `bwasm::Fx`, an effect unit.
pub type Fx = c_void;
/// `bwasm::Bank`, a sample or grain bank.
pub type Bank = c_void;
/// `bwasm::BankRef`, the kernel's hold on a bank.
pub type BankRef = c_void;

unsafe extern "C" {
    pub fn bw_init();
    pub fn bw_real_bytes() -> c_int;
    pub fn bw_unit_count() -> c_int;
    pub fn bw_manifest_hash() -> u32;
    pub fn bw_abi_version() -> c_int;

    pub fn bw_k_new(rate: f64, n: c_int) -> *mut K;
    pub fn bw_k_free(k: *mut K);
    pub fn bw_k_out(k: *mut K, right: c_int) -> *mut f32;
    pub fn bw_k_direct(k: *mut K, n: c_int) -> c_int;
    pub fn bw_k_direct_counts(k: *mut K) -> *mut i32;
    pub fn bw_k_direct_bufs(k: *mut K) -> *mut f32;
    pub fn bw_k_channel_output(k: *mut K, id: c_int, output: c_int);
    pub fn bw_k_meter(k: *mut K) -> *mut f64;
    pub fn bw_k_set_frame(k: *mut K, frame: f64);
    pub fn bw_k_frame(k: *mut K) -> f64;
    pub fn bw_k_process(k: *mut K);
    pub fn bw_k_voices(k: *mut K) -> c_int;
    pub fn bw_k_name_unit(name: c_int, unit: c_int, index: c_int) -> c_int;
    pub fn bw_k_name_canon(name: c_int, canon: c_int) -> c_int;
    #[allow(clippy::too_many_arguments)]
    pub fn bw_k_channel(
        k: *mut K,
        id: c_int,
        unit: c_int,
        foreign: c_int,
        seed: *const c_char,
        vals: *const f64,
        variant: c_int,
        poly: c_int,
        rec_ids: *const c_int,
        rec_vals: *const f64,
        rec_n: c_int,
        bank: *mut BankRef,
    ) -> c_int;
    pub fn bw_k_bank_add(k: *mut K, bank: *mut Bank) -> *mut BankRef;
    pub fn bw_k_bank_drop(k: *mut K, bank: *mut BankRef);
    pub fn bw_k_channel_remove(k: *mut K, id: c_int);
    pub fn bw_k_channel_param(k: *mut K, id: c_int, name: c_int, value: f64);
    pub fn bw_k_clear_ramps(k: *mut K, id: c_int, name: c_int);
    pub fn bw_k_channel_gain(k: *mut K, id: c_int, gain: f64);
    pub fn bw_k_channel_pan(k: *mut K, id: c_int, pan: f64);
    pub fn bw_k_bus(k: *mut K, id: c_int, return_level: f64) -> c_int;
    pub fn bw_k_send(k: *mut K, channel: c_int, bus: c_int, level: f64);
    pub fn bw_k_master_gain(k: *mut K, gain: f64);
    pub fn bw_k_chain_clear(k: *mut K, kind: c_int, id: c_int) -> c_int;
    pub fn bw_k_chain_push(k: *mut K, kind: c_int, id: c_int, fx: *mut Fx, foreign: c_int) -> c_int;
    pub fn bw_k_event(k: *mut K, time: f64, kind: c_int, target: c_int, a: f64, b: f64, c: f64);
    pub fn bw_k_panic(k: *mut K);

    pub fn bw_fx_new(unit: c_int, sr: f64, vals: *const f64, aux: f64) -> *mut Fx;
    pub fn bw_fx_set(fx: *mut Fx, i: c_int, x: f64);
    pub fn bw_fx_free(fx: *mut Fx);

    pub fn bw_bank_zone_fields() -> c_int;
    pub fn bw_bank_sampler_new(zones: c_int) -> *mut Bank;
    pub fn bw_bank_sampler_zone(
        bank: *mut Bank,
        index: c_int,
        fields: *const f64,
        field_count: c_int,
        data_l: *mut f32,
        data_r: *mut f32,
        frames: u32,
    ) -> c_int;
    pub fn bw_bank_grain_new(data: *mut f32, frames: u32, sample_rate: f64) -> *mut Bank;
    pub fn bw_bank_free(bank: *mut Bank);

    /// The C library's, which the kernel frees bank audio with.
    pub fn malloc(n: usize) -> *mut c_void;
    pub fn free(p: *mut c_void);
}

/// The module's start: its constructors. Native ones run when the program loads.
#[unsafe(no_mangle)]
pub extern "C" fn __wasm_call_ctors() {}
