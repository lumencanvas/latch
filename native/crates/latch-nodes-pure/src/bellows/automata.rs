//! `seq/automata.ts`: elementary cellular automata, Wolfram's rule numbering, edges wrapping.

use super::prng::Rng;

/// How the first generation is set.
pub enum Init<'a> {
    /// Each cell live where `rng() >= 0.5`.
    Random(&'a mut Rng),
    /// These cells, live where non-zero.
    Cells(Vec<u8>),
}

/// An `ElementaryCA` for a rule in 0…255 over at least one cell (the node clamps both).
pub struct ElementaryCa {
    pub row: Vec<u8>,
    pub generation: f64,
    table: [u8; 8],
}

impl ElementaryCa {
    pub fn new(rule: u8, width: usize, init: Init<'_>) -> ElementaryCa {
        let table = std::array::from_fn(|b| (rule >> b) & 1);
        let row = match init {
            Init::Random(rng) => (0..width).map(|_| u8::from(rng.draw() >= 0.5)).collect(),
            Init::Cells(cells) => cells.iter().map(|&c| u8::from(c != 0)).collect(),
        };
        ElementaryCa { row, generation: 0.0, table }
    }

    /// One generation.
    pub fn step(&mut self) {
        let w = self.row.len();
        let next = (0..w)
            .map(|i| {
                let (left, right) = (self.row[(i + w - 1) % w], self.row[(i + 1) % w]);
                self.table[usize::from((left << 2) | (self.row[i] << 1) | right)]
            })
            .collect();
        self.row = next;
        self.generation += 1.0;
    }
}
