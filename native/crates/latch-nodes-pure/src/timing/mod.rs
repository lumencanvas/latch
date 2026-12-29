use latch_core::registry::Ported;

pub mod arpeggiator;
pub mod cellular_rhythm;
pub mod chord;
pub mod chord_detect;
pub mod cue_list;
pub mod delay;
pub mod euclidean;
pub mod interval;
pub mod lfo;
pub mod lsystem_melody;
pub mod melody_walk;
pub mod metronome;
pub mod progression;
pub mod ramp;
pub mod repeat;
pub mod scale_quantize;
pub mod start;
pub mod step_sequencer;
pub mod tap_tempo;
mod theory;
pub mod time;
pub mod timeline;
pub mod timer;

/// This category's nodes, file by file.
pub const NODES: &[&[Ported]] = &[
    arpeggiator::NODES,
    cellular_rhythm::NODES,
    chord::NODES,
    chord_detect::NODES,
    cue_list::NODES,
    delay::NODES,
    euclidean::NODES,
    interval::NODES,
    lfo::NODES,
    lsystem_melody::NODES,
    melody_walk::NODES,
    metronome::NODES,
    progression::NODES,
    ramp::NODES,
    repeat::NODES,
    scale_quantize::NODES,
    start::NODES,
    step_sequencer::NODES,
    tap_tempo::NODES,
    time::NODES,
    timeline::NODES,
    timer::NODES,
];
