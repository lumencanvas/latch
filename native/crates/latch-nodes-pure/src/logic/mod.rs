use latch_core::registry::Ported;

pub mod and;
pub mod catch_errors;
pub mod chance;
pub mod changed;
pub mod coalesce;
pub mod compare;
pub mod default_value;
pub mod dispatch;
pub mod edge;
pub mod equals;
pub mod gate;
pub mod in_range;
pub mod is_empty;
pub mod is_null;
pub mod latch;
pub mod match_value;
pub mod not;
pub mod or;
pub mod pass_if;
pub mod sample_hold;
pub mod select;
pub mod switch;
pub mod type_of;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[
    and::NODES,
    catch_errors::NODES,
    chance::NODES,
    changed::NODES,
    coalesce::NODES,
    compare::NODES,
    default_value::NODES,
    dispatch::NODES,
    edge::NODES,
    equals::NODES,
    gate::NODES,
    in_range::NODES,
    is_empty::NODES,
    is_null::NODES,
    latch::NODES,
    match_value::NODES,
    not::NODES,
    or::NODES,
    pass_if::NODES,
    sample_hold::NODES,
    select::NODES,
    switch::NODES,
    type_of::NODES,
];
