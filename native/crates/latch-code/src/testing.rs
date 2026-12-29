//! Running a node for one frame in a unit test.

use latch_core::errors::ErrorEvents;
use latch_core::net::NoNet;
use latch_core::shared::SharedState;
use latch_core::{Clock, Ctx, EdgeState, Env, Node, NodeError, Outputs, RandomSource, TimeZone};
use latch_value::{Map, Value};

/// A clock fixed at known readings: 2027-01-15 08:00 UTC, in St. John's (UTC−3:30).
struct Fixed(TimeZone);
impl Clock for Fixed {
    fn date_now(&mut self) -> f64 {
        1_800_000_000_000.0
    }
    fn performance_now(&mut self) -> f64 {
        1234.5
    }
    fn time_zone(&self) -> &TimeZone {
        &self.0
    }
}
/// Random numbers 0.125, 0.25, 0.375, …
struct Counting(f64);
impl RandomSource for Counting {
    fn next_f64(&mut self) -> f64 {
        self.0 += 0.125;
        self.0
    }
}

fn zone() -> TimeZone {
    TimeZone::named("America/St_Johns").expect("the system's time-zone database has St. John's")
}

pub fn map(pairs: &[(&str, Value)]) -> Map {
    pairs.iter().map(|(k, v)| ((*k).to_owned(), v.clone())).collect()
}

/// One frame of `node` at time 2 s (frame 7, 16 ms after the last), as node `n`.
pub fn run(node: &mut dyn Node, inputs: &[(&str, Value)], controls: &[(&str, Value)]) -> Result<Outputs, NodeError> {
    run_in(&mut SharedState::default(), node, inputs, controls)
}

/// [`run`], with what the flow's nodes share.
pub fn run_in(
    shared: &mut SharedState,
    node: &mut dyn Node,
    inputs: &[(&str, Value)],
    controls: &[(&str, Value)],
) -> Result<Outputs, NodeError> {
    let (inputs, controls) = (map(inputs), map(controls));
    let (mut random, mut clock, errors, mut net) = (Counting(0.0), Fixed(zone()), ErrorEvents::default(), NoNet);
    let mut edges = EdgeState::default();
    let env = Env {
        delta_time: 0.016,
        total_time: 2.0,
        frame_count: 7.0,
        random: &mut random,
        clock: &mut clock,
        errors: &errors,
        shared,
        net: &mut net,
    };
    let mut ctx = Ctx::running("n", &inputs, &controls, None, &mut edges, env);
    node.run(&mut ctx)
}
