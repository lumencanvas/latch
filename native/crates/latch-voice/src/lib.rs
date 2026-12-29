//! bellows-voice's text layer and sung-event planner, natively: lyrics and text to syllables (the
//! English reader, IPA, accents, allophones, numbers), sung and spoken timing, beatbox lines, and
//! the kernel events that sing a plan on the vocal engine. Transcribed from bellows-voice 0.9.0's
//! TypeScript (`native/third_party/bellows-voice`); the vectors in `_voice/` are its own outputs.

// `!(a > b)` is how the TypeScript says "not greater, or NaN": kept as written.
#![allow(clippy::neg_cmp_op_on_partial_ord)]

pub mod js;

pub mod cmudict;
pub mod data;
pub mod data_types;
pub mod lyrics;
pub mod speech_line;
pub mod sung_events;
pub mod vocal;
pub mod vocal_lead;
