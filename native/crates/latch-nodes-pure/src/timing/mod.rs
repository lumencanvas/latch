use latch_core::registry::Ported;

pub mod cue_list;
pub mod delay;
pub mod euclidean;
pub mod interval;
pub mod lfo;
pub mod metronome;
pub mod ramp;
pub mod repeat;
pub mod start;
pub mod step_sequencer;
pub mod tap_tempo;
pub mod time;
pub mod timeline;
pub mod timer;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[
    cue_list::NODES,
    delay::NODES,
    euclidean::NODES,
    interval::NODES,
    lfo::NODES,
    metronome::NODES,
    ramp::NODES,
    repeat::NODES,
    start::NODES,
    step_sequencer::NODES,
    tap_tempo::NODES,
    time::NODES,
    timeline::NODES,
    timer::NODES,
];
