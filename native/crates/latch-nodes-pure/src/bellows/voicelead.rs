//! `theory/voicelead.ts`: inversion, and voicing the next chord with the least voice motion.

use super::notes::mod12;
use super::{error, includes, sorted};
use latch_core::NodeError;

/// `invert`: positive inversions move bottom notes up an octave, negative ones top notes down.
pub fn invert(chord_midis: &[f64], inversion: f64) -> Vec<f64> {
    let mut out = sorted(chord_midis);
    if out.is_empty() {
        return out;
    }
    let mut i = 0.0;
    while i < inversion {
        let low = out.remove(0);
        out.push(low + 12.0);
        i += 1.0;
    }
    let mut i = 0.0;
    while i > inversion {
        let high = out.pop().expect("not empty");
        out.insert(0, high - 12.0);
        i -= 1.0;
    }
    out
}

/// `pcOrder`: the chord's pitch classes, by first appearance from the bottom.
fn pc_order(chord_midis: &[f64]) -> Vec<f64> {
    let mut pcs = Vec::new();
    for m in sorted(chord_midis) {
        let pc = mod12(m);
        if !includes(&pcs, pc) {
            pcs.push(pc);
        }
    }
    pcs
}

/// `closedVoicings`: every closed voicing of `size` voices over the pitch classes inside
/// [low, high], one per rotation and bass octave.
fn closed_voicings(pcs: &[f64], size: usize, low: f64, high: f64) -> Vec<Vec<f64>> {
    let mut out = Vec::new();
    let n = pcs.len();
    for r in 0..n {
        let order: Vec<f64> = (0..n).map(|i| pcs[(r + i) % n]).collect();
        let mut bass = low + mod12(order[0] - low);
        while bass <= high {
            let mut notes = vec![bass];
            let mut ok = true;
            for k in 1..size {
                let prev = notes[k - 1];
                let next = prev + 1.0 + mod12(order[k % n] - prev - 1.0);
                if next > high {
                    ok = false;
                    break;
                }
                notes.push(next);
            }
            if ok {
                out.push(notes);
            }
            bass += 12.0;
        }
    }
    out
}

/// `motionCost`: voice to voice in order when the sizes match, else each new note to its nearest
/// old one (plus `crossPenalty` per crossing, which the module's notes show can't happen).
fn motion_cost(prev: &[f64], notes: &[f64], cross_penalty: f64) -> f64 {
    if prev.len() == notes.len() {
        return notes.iter().zip(prev).fold(0.0, |c, (n, p)| c + (n - p).abs());
    }
    let mut c = 0.0;
    let mut assigned = Vec::with_capacity(notes.len());
    for &note in notes {
        let mut best_j = 0;
        let mut best_d = f64::INFINITY;
        for (j, &p) in prev.iter().enumerate() {
            let d = (note - p).abs();
            if d < best_d {
                best_d = d;
                best_j = j;
            }
        }
        c += best_d;
        assigned.push(best_j);
    }
    for i in 0..assigned.len() {
        for j in i + 1..assigned.len() {
            if assigned[i] > assigned[j] {
                c += cross_penalty;
            }
        }
    }
    c
}

/// `voiceLead(prev, candidates, { low, high })`: the voicing of a candidate chord with the least
/// motion from `prev` (or, with no `prev`, nearest the middle of the range), doubling penalised.
pub fn voice_lead(prev_voicing: &[f64], candidates: &[Vec<f64>], low: f64, high: f64) -> Result<Vec<f64>, NodeError> {
    const CROSS_PENALTY: f64 = 2.0;
    const DOUBLE_PENALTY: f64 = 3.0;
    let prev = sorted(prev_voicing);
    let center = (low + high) / 2.0;
    let mut best: Option<Vec<f64>> = None;
    let mut best_cost = f64::INFINITY;
    for cand in candidates {
        let pcs = pc_order(cand);
        if pcs.is_empty() {
            continue;
        }
        let size = prev.len().max(pcs.len());
        for notes in closed_voicings(&pcs, size, low, high) {
            let mut cost = (size - pcs.len()) as f64 * DOUBLE_PENALTY;
            if prev.is_empty() {
                let mean = notes.iter().fold(0.0, |s, m| s + m);
                cost += (mean / notes.len() as f64 - center).abs();
            } else {
                cost += motion_cost(&prev, &notes, CROSS_PENALTY);
            }
            if cost < best_cost {
                best_cost = cost;
                best = Some(notes);
            }
        }
    }
    best.ok_or_else(|| error("no voicing fits the range"))
}
