use latch_core::registry::Ported;

pub mod path_helpers;
pub mod sequence;
pub mod value_helpers;

pub mod array_contains;
pub mod array_filter_nulls;
pub mod array_first_last;
pub mod array_get;
pub mod array_join;
pub mod array_length;
pub mod array_push;
pub mod array_range;
pub mod array_reverse;
pub mod array_slice;
pub mod array_unique;
pub mod batch;
pub mod debounce;
pub mod join;
pub mod json_parse;
pub mod json_stringify;
pub mod object_create;
pub mod object_entries;
pub mod object_get;
pub mod object_has;
pub mod object_keys;
pub mod object_merge;
pub mod object_set;
pub mod object_values;
pub mod parse_float;
pub mod parse_int;
pub mod router;
pub mod scene_morph;
pub mod split;
pub mod store;
pub mod store_values;
pub mod throttle;
pub mod to_array;
pub mod to_boolean;
pub mod to_number;
pub mod to_string;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[
    array_contains::NODES,
    array_filter_nulls::NODES,
    array_first_last::NODES,
    array_get::NODES,
    array_join::NODES,
    array_length::NODES,
    array_push::NODES,
    array_range::NODES,
    array_reverse::NODES,
    array_slice::NODES,
    array_unique::NODES,
    batch::NODES,
    debounce::NODES,
    join::NODES,
    json_parse::NODES,
    json_stringify::NODES,
    object_create::NODES,
    object_entries::NODES,
    object_get::NODES,
    object_has::NODES,
    object_keys::NODES,
    object_merge::NODES,
    object_set::NODES,
    object_values::NODES,
    parse_float::NODES,
    parse_int::NODES,
    router::NODES,
    scene_morph::NODES,
    split::NODES,
    store::NODES,
    throttle::NODES,
    to_array::NODES,
    to_boolean::NODES,
    to_number::NODES,
    to_string::NODES,
];
