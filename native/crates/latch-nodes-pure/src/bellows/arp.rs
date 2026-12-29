//! `seq/arp.ts`: an arpeggiator over MIDI notes. `updown` and `downup` don't repeat their ends.

use super::prng::Rng;
use super::{error, sorted};
use latch_core::NodeError;
use latch_value::Value;
use latch_value::number::to_js_string;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Mode {
    Up,
    Down,
    UpDown,
    DownUp,
    Random,
    Order,
}

pub struct Arpeggiator {
    mode: Mode,
    octaves: f64,
    /// The notes across the octaves, which `random` draws from.
    pool: Vec<f64>,
    /// The order the other modes play.
    cycle: Vec<f64>,
    index: usize,
}

impl Arpeggiator {
    /// `new Arpeggiator({ mode, octaves })`: the mode one of bellows' six strings, the octaves a
    /// whole number from 1.
    pub fn new(mode: &Value, octaves: f64) -> Result<Arpeggiator, NodeError> {
        let mode = match mode {
            Value::Str(s) => match s.as_str() {
                "up" => Some(Mode::Up),
                "down" => Some(Mode::Down),
                "updown" => Some(Mode::UpDown),
                "downup" => Some(Mode::DownUp),
                "random" => Some(Mode::Random),
                "order" => Some(Mode::Order),
                _ => None,
            },
            _ => None,
        }
        .ok_or_else(|| error(format!("Arpeggiator: unknown mode \"{}\"", to_js_string(mode))))?;
        // `!Number.isInteger(octaves) || octaves < 1` (a NaN or infinite fraction isn't 0).
        if octaves.fract() != 0.0 || octaves < 1.0 {
            return Err(error("Arpeggiator: octaves must be a positive integer"));
        }
        Ok(Arpeggiator { mode, octaves, pool: Vec::new(), cycle: Vec::new(), index: 0 })
    }

    /// `setNotes`: the held notes (finite; the node filters them), the position kept modulo the new
    /// cycle so a chord change doesn't restart the pattern.
    pub fn set_notes(&mut self, midis: &[f64]) {
        let base = if self.mode == Mode::Order { midis.to_vec() } else { sorted(midis) };
        let mut pool = Vec::new();
        let mut k = 0.0;
        while k < self.octaves {
            pool.extend(base.iter().map(|m| m + 12.0 * k));
            k += 1.0;
        }
        let desc: Vec<f64> = pool.iter().rev().copied().collect();
        // `v.slice(1, v.length - 1)`: nothing from fewer than three.
        let inner = |v: &[f64]| if v.len() >= 3 { v[1..v.len() - 1].to_vec() } else { Vec::new() };
        self.cycle = match self.mode {
            Mode::Up | Mode::Order | Mode::Random => pool.clone(),
            Mode::Down => desc,
            Mode::UpDown => [pool.clone(), inner(&desc)].concat(),
            Mode::DownUp => [desc, inner(&pool)].concat(),
        };
        self.pool = pool;
        self.index = if self.cycle.is_empty() { 0 } else { self.index % self.cycle.len() };
    }

    /// `next(rng)`: the next note; `random` draws from the pool with the rng.
    pub fn next(&mut self, rng: Option<&mut Rng>) -> Result<f64, NodeError> {
        if self.cycle.is_empty() {
            return Err(error("Arpeggiator: no notes set"));
        }
        if self.mode == Mode::Random {
            let rng = rng.ok_or_else(|| error("Arpeggiator: random mode requires an rng"))?;
            let i = rng.int(self.pool.len() as f64);
            return Ok(self.pool[i as usize]);
        }
        let v = self.cycle[self.index];
        self.index = (self.index + 1) % self.cycle.len();
        Ok(v)
    }

    /// `reset`: back to the start of the cycle.
    pub fn reset(&mut self) {
        self.index = 0;
    }
}
