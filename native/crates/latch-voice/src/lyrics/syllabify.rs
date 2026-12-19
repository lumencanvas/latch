//! lyrics/syllabify.ts: one word's segments into onset, nucleus and coda, and its spelling split
//! to match.

use super::ipa::{PAUSE, is_vowel};
use super::types::Segment;
use crate::js::{nfd, to_lower};

/// `SyllableParts`.
#[derive(Clone, Debug, PartialEq)]
pub struct SyllableParts {
    pub onset: Vec<Segment>,
    pub nucleus: Segment,
    pub coda: Vec<Segment>,
}

/// `ONSETS`.
const ONSETS: &[&str] = &[
    "p", "b", "t", "d", "k", "g", "f", "v", "θ", "ð", "s", "z", "ʃ", "ʒ", "h", "m", "n", "l", "ɹ", "w", "j", "tʃ",
    "dʒ", "pl", "bl", "kl", "gl", "fl", "sl", "pɹ", "bɹ", "tɹ", "dɹ", "kɹ", "gɹ", "fɹ", "θɹ", "ʃɹ", "sp", "st", "sk",
    "sm", "sn", "sw", "sf", "tw", "kw", "dw", "gw", "θw", "pj", "bj", "kj", "gj", "mj", "nj", "fj", "vj", "hj", "lj",
    "spl", "spɹ", "stɹ", "skɹ", "skw", "skj", "spj",
];

fn cluster_spelling(ipa: &str) -> &str {
    match ipa {
        "r" => "ɹ",
        "ɫ" => "l",
        other => other,
    }
}

const SONORANTS: &str = "mɱnɳɲŋɴlɫɭʎɹɻrʀʙɾɽjwʋɥɰ";
const FRICATIVES: &str = "ɸβfvθðszʃʒʂʐçʝxɣχʁħʕhɦɬɮɕʑ";

/// `SONORANTS.has(ipa)`: a set of single characters, so a longer token is never in it.
fn one_of(set: &str, ipa: &str) -> bool {
    let mut cs = ipa.chars();
    matches!((cs.next(), cs.next()), (Some(c), None) if set.contains(c))
}

fn sonority(ipa: &str) -> u8 {
    if one_of(SONORANTS, ipa) {
        2
    } else if one_of(FRICATIVES, ipa) {
        1
    } else {
        0
    }
}

/// `vowelless(segs)`.
pub fn vowelless(segs: &[Segment]) -> Option<SyllableParts> {
    if segs.is_empty() {
        return None;
    }
    let mut n = 0;
    for i in 1..segs.len() {
        if sonority(&segs[i].ipa) > sonority(&segs[n].ipa) {
            n = i;
        }
    }
    Some(SyllableParts { onset: segs[..n].to_vec(), nucleus: segs[n].clone(), coda: segs[n + 1..].to_vec() })
}

const MAX_ONSET: usize = 3;

/// `syllabifySegments(segs)`.
pub fn syllabify_segments(segs: &[Segment]) -> Vec<SyllableParts> {
    let vowels: Vec<usize> = (0..segs.len()).filter(|&i| is_vowel(&segs[i].ipa)).collect();
    let mut out = Vec::new();
    let mut start = 0;
    for n in 0..vowels.len() {
        let v = vowels[n];
        let mut end = segs.len();
        if n + 1 < vowels.len() {
            let next = vowels[n + 1];
            let between = next - (v + 1);
            let mut k = 0;
            for len in (1..=MAX_ONSET.min(between)).rev() {
                if legal_onset(segs, next - len, next) {
                    k = len;
                    break;
                }
            }
            end = next - k;
        }
        out.push(SyllableParts {
            onset: segs[start..v].to_vec(),
            nucleus: segs[v].clone(),
            coda: segs[v + 1..end].to_vec(),
        });
        start = end;
    }
    out
}

fn legal_onset(segs: &[Segment], from: usize, to: usize) -> bool {
    if to - from == 1 {
        let ipa = &segs[from].ipa;
        return ipa != "ŋ" && ipa != PAUSE;
    }
    let joined: String = segs[from..to].iter().map(|s| cluster_spelling(&s.ipa)).collect();
    ONSETS.contains(&joined.as_str())
}

const DIGRAPHS: [&str; 7] = ["th", "sh", "ch", "ph", "wh", "ck", "gh"];

/// `splitSpelling(word, n)`.
pub fn split_spelling(word: &str, n: f64) -> Vec<String> {
    let count = n.floor();
    if !(count > 1.0) || !count.is_finite() {
        return vec![word.to_owned()];
    }
    let count = count as usize;
    let w: Vec<char> = word.chars().collect();
    let len = w.len();
    let mut groups: Vec<[usize; 2]> = Vec::new();
    let mut i = 0;
    while i < len {
        if !is_vowel_letter(w[i]) {
            i += 1;
            continue;
        }
        let s = i;
        loop {
            i += 1;
            if !(i < len && is_vowel_letter(w[i]) && !has_diaeresis(w[i])) {
                break;
            }
        }
        groups.push([s, i]);
    }
    let final_e = len >= 2 && (w[len - 1] == 'e' || w[len - 1] == 'E');
    let silent_e = final_e && !is_vowel_letter(w[len - 2]);
    let consonant_le = final_e
        && len >= 3
        && (w[len - 2] == 'l' || w[len - 2] == 'L')
        && !is_vowel_letter(w[len - 3])
        && w[len - 3] != 'l'
        && w[len - 3] != 'L';
    if groups.len() > 1 && silent_e && !consonant_le && groups[groups.len() - 1][0] + 1 == len {
        groups.pop();
    }
    if groups.len() < count {
        let mut out = vec![word.to_owned()];
        out.extend(std::iter::repeat_n("~".to_owned(), count - 1));
        return out;
    }
    while groups.len() > count {
        let last = groups.pop().expect("more than count");
        let n = groups.len();
        groups[n - 1][1] = last[1];
    }
    let mut cuts = vec![0];
    for i in 0..groups.len() - 1 {
        let a = groups[i][1];
        let b = groups[i + 1][0];
        let gap = b - a;
        let digraph =
            gap >= 2 && DIGRAPHS.contains(&to_lower(&[w[b - 2], w[b - 1]].iter().collect::<String>()).as_str());
        cuts.push(if digraph { b - 2 } else { a + if gap <= 1 { 0 } else { gap / 2 } });
    }
    cuts.push(len);
    (0..cuts.len() - 1).map(|i| w[cuts[i]..cuts[i + 1]].iter().collect()).collect()
}

/// `isVowelLetter(c)`: a e i o u y in either case, with any accent.
fn is_vowel_letter(c: char) -> bool {
    let base = if (c as u32) < 0x80 { c } else { nfd(&c.to_string()).chars().next().unwrap_or(c) };
    matches!(base, 'a' | 'e' | 'i' | 'o' | 'u' | 'y' | 'A' | 'E' | 'I' | 'O' | 'U' | 'Y')
}

/// `hasDiaeresis(c)`.
fn has_diaeresis(c: char) -> bool {
    if (c as u32) < 0xC0 {
        return false;
    }
    nfd(&c.to_string()).contains('\u{308}')
}
