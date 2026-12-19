//! `theory/progressions.ts`: seeded functional-harmony progressions over scale degrees 0…6.

use super::prng::Rng;

/// `FUNCTIONAL_WEIGHTS[from][to]`: predominants pull to the dominant, the dominant home.
const FUNCTIONAL_WEIGHTS: [[f64; 7]; 7] = [
    [0.5, 1.5, 1.0, 3.0, 3.0, 2.0, 0.5],
    [0.5, 0.25, 0.25, 0.5, 4.0, 0.5, 1.0],
    [0.5, 0.5, 0.1, 2.0, 1.0, 3.0, 0.1],
    [2.0, 1.5, 0.25, 0.25, 4.0, 0.5, 1.0],
    [5.0, 0.25, 0.1, 0.5, 0.25, 1.5, 0.25],
    [0.5, 3.0, 0.5, 2.5, 1.5, 0.1, 0.25],
    [4.0, 0.25, 0.5, 0.25, 1.0, 0.5, 0.1],
];

/// The penultimate chord of a cadence: IV, V or viio.
const CADENCE_WEIGHTS: [f64; 7] = [0.0, 0.0, 0.0, 1.0, 5.0, 0.0, 1.5];

/// `buildProgression(rng, bars, { cadence })`: one degree per bar from the tonic; with a cadence
/// the last two bars close the phrase (two bars get a half cadence).
pub fn build_progression(rng: &mut Rng, bars: usize, cadence: bool) -> Vec<usize> {
    if bars == 0 {
        return Vec::new();
    }
    // `ChordWalker`: a Markov walk over FUNCTIONAL_WEIGHTS from the tonic.
    let mut walker = 0;
    let mut out = vec![0];
    for i in 1..bars {
        if cadence && (i + 2 == bars || bars == 2) {
            let d = rng.weighted(&CADENCE_WEIGHTS);
            out.push(d);
            walker = d;
        } else if cadence && i + 1 == bars {
            out.push(0);
        } else {
            walker = rng.weighted(&FUNCTIONAL_WEIGHTS[walker]);
            out.push(walker);
        }
    }
    out
}
