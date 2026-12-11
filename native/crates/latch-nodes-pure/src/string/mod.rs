use latch_core::registry::Ported;

pub mod str_helpers;

pub mod string_case;
pub mod string_concat;
pub mod string_contains;
pub mod string_length;
pub mod string_match;
pub mod string_pad;
pub mod string_replace;
pub mod string_slice;
pub mod string_split;
pub mod string_starts_ends;
pub mod string_template;
pub mod string_trim;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[
    string_case::NODES,
    string_concat::NODES,
    string_contains::NODES,
    string_length::NODES,
    string_match::NODES,
    string_pad::NODES,
    string_replace::NODES,
    string_slice::NODES,
    string_split::NODES,
    string_starts_ends::NODES,
    string_template::NODES,
    string_trim::NODES,
];
