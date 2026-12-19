//! The music theory and sequencing of bellowsjs 0.5.2 (`node_modules/bellowsjs`, MIT) that the
//! timing nodes call through `src/renderer/services/audio/bellowsTheory.ts`, and the MIDI file
//! reader and writer the MIDI file nodes reach through `services/midi/midiFile.ts`: one module per
//! bellowsjs source file (its `src/theory/*.ts`, `src/seq/*.ts`, `src/core/prng.ts`,
//! `src/io/midifile.ts`), holding what the nodes reach of it. The C++ bellows is the DSP only; this half exists only in TypeScript.
//!
//! Numbers stay `f64` and are worked as JavaScript works them, because the nodes hand bellows raw
//! control values: a scale root of `1.5` gives fractional pitch classes, an array read at a
//! fractional index is `undefined` ([`at`]), and a missing interval makes a note `NaN`.
//!
//! bellows keeps its tables (`SCALES`, `CHORD_TYPES`) in plain objects, so `SCALES['constructor']`
//! finds `Object.prototype`'s function: truthy, so it gets past bellows' checks, and not an array,
//! so the array method called on it next throws ([`Entry::Inherited`]). The vectors record those
//! messages as the bundle words them (its minified names: `s.slice is not a function`).

use latch_core::NodeError;

pub mod arp;
pub mod automata;
pub mod chords;
pub mod fft;
pub mod lsystem;
pub mod markov;
pub mod midifile;
pub mod notes;
pub mod prng;
pub mod progressions;
pub mod scales;
pub mod sf2;
pub mod sfz;
pub mod spectral;
pub mod voicelead;

/// What reading a key of one of bellows' plain-object tables finds.
pub enum Entry<T> {
    /// The table's own entry.
    Own(T),
    /// A property every object inherits from `Object.prototype` (a function, or `Object.prototype`
    /// itself for `__proto__`): truthy, but nothing bellows can use.
    Inherited,
    /// `undefined`.
    Missing,
}

/// `Object.getOwnPropertyNames(Object.prototype)` in V8.
const OBJECT_PROTOTYPE: &[&str] = &[
    "constructor",
    "__defineGetter__",
    "__defineSetter__",
    "hasOwnProperty",
    "__lookupGetter__",
    "__lookupSetter__",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
    "__proto__",
    "toLocaleString",
];

/// `table[key]`, `key` being the property key (the value's string).
pub fn lookup<T: Copy>(table: &[(&str, T)], key: &str) -> Entry<T> {
    match table.iter().find(|(k, _)| *k == key) {
        Some((_, v)) => Entry::Own(*v),
        None if OBJECT_PROTOTYPE.contains(&key) => Entry::Inherited,
        None => Entry::Missing,
    }
}

/// An array read at index `i`: the element when `i` is a whole number in range, else `undefined`.
pub fn at(i: f64, len: usize) -> Option<usize> {
    (i >= 0.0 && i < len as f64 && i.fract() == 0.0).then_some(i as usize)
}

/// `arr.includes(x)` on numbers: SameValueZero, so `NaN` finds `NaN`.
pub fn includes(arr: &[f64], x: f64) -> bool {
    arr.iter().any(|&v| v == x || (v.is_nan() && x.is_nan()))
}

/// `arr.slice().sort((a, b) => a - b)`, as V8 sorts (a `NaN` among the numbers compares as equal to
/// everything, and where it ends up is the algorithm's).
pub fn sorted(arr: &[f64]) -> Vec<f64> {
    let mut out = arr.to_vec();
    latch_value::sort::sort_by(&mut out, |a, b| a - b);
    out
}

/// A thrown `Error`'s message, as the node's error event carries it.
fn error(msg: impl Into<String>) -> NodeError {
    NodeError::new(msg)
}
