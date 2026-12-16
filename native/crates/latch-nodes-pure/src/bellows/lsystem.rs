//! `seq/lsystem.ts`: Lindenmayer systems, every symbol rewritten in parallel each generation.
//!
//! The L-System Melody node keeps only the first [`grow`]'s `keep` UTF-16 units of what
//! `lsystem()` grows, and a rule like `A=AAAA` grows past any memory in a few generations. So this
//! doesn't build the string: it counts each generation's length (to throw where V8's `join` would)
//! and writes out the kept prefix alone. A string near V8's limit takes JavaScript gigabytes of
//! parts to build, and the tab can die of that first; here it costs nothing.

use super::error;
use latch_core::NodeError;
use std::collections::HashMap;

/// V8's longest string (`String::kMaxLength` on 64-bit): `join` past it throws.
const MAX_STRING_LENGTH: u64 = (1 << 29) - 24;

/// What one symbol becomes, generation by generation, measured in UTF-16 units.
struct Grower<'a> {
    rules: &'a HashMap<char, String>,
    lengths: HashMap<(char, usize), u64>,
}

impl Grower<'_> {
    /// The length of `c` after `g` generations (saturating: only "past the limit" matters).
    fn length(&mut self, c: char, g: usize) -> u64 {
        let Some(rule) = self.rules.get(&c).filter(|_| g > 0) else {
            return c.len_utf16() as u64;
        };
        if let Some(&n) = self.lengths.get(&(c, g)) {
            return n;
        }
        let n = rule.chars().fold(0u64, |n, rc| n.saturating_add(self.length(rc, g - 1)));
        self.lengths.insert((c, g), n);
        n
    }

    /// Appends what `c` becomes after `g` generations, up to `keep` units in all.
    fn write(&mut self, c: char, g: usize, out: &mut Vec<u16>, keep: usize) {
        if out.len() >= keep {
            return;
        }
        let rule = match self.rules.get(&c) {
            Some(rule) if g > 0 => rule,
            _ => {
                let mut buf = [0u16; 2];
                out.extend_from_slice(c.encode_utf16(&mut buf));
                return;
            }
        };
        for rc in rule.chars() {
            if out.len() >= keep {
                return;
            }
            // Symbols that grow to nothing cost nothing to skip, however many there are.
            if self.length(rc, g - 1) > 0 {
                self.write(rc, g - 1, out, keep);
            }
        }
    }
}

/// `lsystem(axiom, rules, generations).slice(0, keep)`, as UTF-16 units, for plain rules (each
/// key a single character, as the node's rule parser makes them).
pub fn grow(
    axiom: &str,
    rules: &HashMap<char, String>,
    generations: usize,
    keep: usize,
) -> Result<Vec<u16>, NodeError> {
    let mut grower = Grower { rules, lengths: HashMap::new() };
    for g in 1..=generations {
        let total = axiom.chars().fold(0u64, |n, c| n.saturating_add(grower.length(c, g)));
        if total > MAX_STRING_LENGTH {
            return Err(error("Invalid string length"));
        }
    }
    let mut out = Vec::new();
    for c in axiom.chars() {
        grower.write(c, generations, &mut out, keep);
    }
    out.truncate(keep);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(pairs: &[(char, &str)]) -> HashMap<char, String> {
        pairs.iter().map(|&(k, v)| (k, v.to_owned())).collect()
    }

    #[test]
    fn grows_the_kept_prefix_and_throws_where_v8_would() {
        let algae = rules(&[('A', "AB"), ('B', "A")]);
        let s = grow("A", &algae, 5, 4096).unwrap();
        assert_eq!(String::from_utf16(&s).unwrap(), "ABAABABAABAAB");
        let doubling = rules(&[('A', "AA")]);
        assert_eq!(grow("A", &doubling, 20, 10).unwrap().len(), 10);
        assert_eq!(grow("A", &doubling, 29, 10).unwrap_err().0, "Invalid string length");
        // A symbol that vanishes, and one outside the BMP that no rule can name, cut in half as
        // `slice` cuts it.
        let vanish = rules(&[('A', "B🎵B"), ('B', "")]);
        assert_eq!(grow("AA", &vanish, 2, 3).unwrap(), [0xd83c, 0xdfb5, 0xd83c]);
    }
}
