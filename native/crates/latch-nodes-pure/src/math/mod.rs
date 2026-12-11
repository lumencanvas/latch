use latch_core::registry::Ported;

pub mod abs;
pub mod add;
pub mod atan2;
pub mod clamp;
pub mod divide;
pub mod easing;
pub mod histogram;
pub mod lerp;
pub mod map_range;
pub mod max;
pub mod min;
pub mod modulo;
pub mod multiply;
pub mod noise;
pub mod power;
pub mod quantize;
pub mod random;
pub mod remap;
pub mod signal;
pub mod smooth;
pub mod smoothstep;
pub mod spring;
pub mod step;
pub mod subtract;
pub mod trig;
pub mod vector_math;
pub mod wrap;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[
    abs::NODES,
    add::NODES,
    atan2::NODES,
    clamp::NODES,
    divide::NODES,
    easing::NODES,
    histogram::NODES,
    lerp::NODES,
    map_range::NODES,
    max::NODES,
    min::NODES,
    modulo::NODES,
    multiply::NODES,
    noise::NODES,
    power::NODES,
    quantize::NODES,
    random::NODES,
    remap::NODES,
    signal::NODES,
    smooth::NODES,
    smoothstep::NODES,
    spring::NODES,
    step::NODES,
    subtract::NODES,
    trig::NODES,
    vector_math::NODES,
    wrap::NODES,
];
