//! `seq/markov.ts`'s melody helpers: a stepwise transition matrix and a weighted walk over it with
//! chord-tone gravity. (Its `Markov` chain no node uses.)

use super::error;
use super::prng::Rng;
use latch_core::NodeError;
use latch_value::number::to_number;
use latch_value::{Value, js_gt, js_lt};

/// `buildStepwiseMatrix(states, rng, { leapChance, repeatPenalty })` over `n` positions: steps
/// weigh 1, repeats `0.5 · (1 − repeatPenalty)`, leaps `leapChance / (distance − 1)`, each times a
/// seeded jitter in [0.75, 1.25). The options are the controls as they stand, compared and
/// multiplied as JavaScript does: '0.5' is a half, 'x' passes the range check and weighs `NaN`.
pub fn build_stepwise_matrix(
    n: usize,
    rng: &mut Rng,
    leap_chance: &Value,
    repeat_penalty: &Value,
) -> Result<Vec<Vec<f64>>, NodeError> {
    if n == 0 {
        return Err(error("buildStepwiseMatrix: states is empty"));
    }
    let leap = if leap_chance.is_nullish() { &Value::Num(0.25) } else { leap_chance };
    let repeat = if repeat_penalty.is_nullish() { &Value::Num(0.5) } else { repeat_penalty };
    let (zero, one) = (Value::Num(0.0), Value::Num(1.0));
    if js_lt(leap, &zero) || js_lt(repeat, &zero) || js_gt(repeat, &one) {
        return Err(error("buildStepwiseMatrix: leapChance must be >= 0 and repeatPenalty in [0, 1]"));
    }
    let (leap, repeat) = (to_number(leap), to_number(repeat));
    Ok((0..n)
        .map(|i| {
            (0..n)
                .map(|j| {
                    let dist = j.abs_diff(i);
                    let base = match dist {
                        0 => 0.5 * (1.0 - repeat),
                        1 => 1.0,
                        _ => leap / (dist - 1) as f64,
                    };
                    base * (0.75 + rng.draw() * 0.5)
                })
                .collect()
        })
        .collect())
}

/// `weightedWalk(matrix, state, rng, gravitySet, gravityGain)`: the next position, the columns
/// in `gravity` weighted `gain` times (no change at a gain of exactly 1).
pub fn weighted_walk(
    matrix: &[Vec<f64>],
    state: usize,
    rng: &mut Rng,
    gravity: &[bool],
    gain: f64,
) -> Result<usize, NodeError> {
    let row = matrix.get(state).ok_or_else(|| error("weightedWalk: state out of range"))?;
    if gain == 1.0 {
        return Ok(rng.weighted(row));
    }
    let adjusted: Vec<f64> =
        row.iter().enumerate().map(|(j, &w)| if gravity.get(j) == Some(&true) { w * gain } else { w }).collect();
    Ok(rng.weighted(&adjusted))
}
