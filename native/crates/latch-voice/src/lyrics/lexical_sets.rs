//! lyrics/lexical-sets.ts: Wells's lexical sets, tagged on a General American reading.

use super::ipa::is_vowel;
use super::types::{LexicalSet, Segment};
use crate::js::to_lower;
use latch_value::regexp::RegExp;
use std::sync::LazyLock;

/// `LEXICAL_SETS`.
pub const LEXICAL_SETS: [LexicalSet; 27] = [
    "KIT", "DRESS", "TRAP", "LOT", "STRUT", "FOOT", "BATH", "CLOTH", "NURSE", "FLEECE", "FACE", "PALM", "THOUGHT",
    "GOAT", "GOOSE", "PRICE", "CHOICE", "MOUTH", "NEAR", "SQUARE", "START", "NORTH", "FORCE", "CURE", "happY",
    "lettER", "commA",
];

/// The set named `name`, as the static string the sets are.
pub fn lexical_set(name: &str) -> Option<LexicalSet> {
    LEXICAL_SETS.iter().copied().find(|s| *s == name)
}

const BATH_WORDS: &[&str] = &[
    "dance",
    "dancer",
    "dancing",
    "chance",
    "glance",
    "lance",
    "prance",
    "trance",
    "france",
    "advance",
    "enhance",
    "plant",
    "grant",
    "slant",
    "chant",
    "aunt",
    "can't",
    "shan't",
    "branch",
    "answer",
    "example",
    "sample",
    "demand",
    "command",
    "commander",
    "remand",
    "rather",
    "father",
    "half",
    "calf",
    "laugh",
    "laughter",
    "banana",
    "drama",
];
const BATH_BEFORE_VOWEL: &[&str] =
    &["after", "nasty", "master", "disaster", "plaster", "pastor", "rafter", "castle", "fasten"];

static THOUGHT_SPELLING: LazyLock<RegExp> =
    LazyLock::new(|| RegExp::new("au|aw|al[lkt]|ough|augh|oa|wa", "").expect("compiles"));
static W_A: LazyLock<RegExp> = LazyLock::new(|| RegExp::new("(w|qu)a", "").expect("compiles"));
static A_NOT_UW: LazyLock<RegExp> = LazyLock::new(|| RegExp::new("a(?!u|w)", "").expect("compiles"));

struct Context<'a> {
    w: &'a str,
    next: Option<&'a str>,
    after: Option<&'a str>,
    r_coda: bool,
    stressed: bool,
    last: bool,
    single: bool,
}

/// `tagLexicalSets(word, segs)`, in place.
pub fn tag_lexical_sets(word: &str, segs: &mut [Segment]) {
    let w = to_lower(word);
    let vowels: Vec<usize> = (0..segs.len()).filter(|&i| is_vowel(&segs[i].ipa)).collect();
    for n in 0..vowels.len() {
        let i = vowels[n];
        let next = segs.get(i + 1).map(|s| s.ipa.clone());
        let after = segs.get(i + 2).map(|s| s.ipa.clone());
        let r = next.as_deref() == Some("ɹ");
        let r_coda = r && after.as_deref().is_none_or(|a| !is_vowel(a));
        let stressed = segs[i].stress.is_some_and(|s| s > 0);
        let set = classify(
            &segs[i].ipa,
            &Context {
                w: &w,
                next: next.as_deref(),
                after: after.as_deref(),
                r_coda,
                stressed,
                last: n == vowels.len() - 1,
                single: vowels.len() == 1,
            },
        );
        segs[i].set = set;
    }
}

fn classify(v: &str, c: &Context) -> Option<LexicalSet> {
    Some(match v {
        "i" => {
            if c.r_coda {
                "NEAR"
            } else if !c.stressed && c.last {
                "happY"
            } else {
                "FLEECE"
            }
        }
        "ɪ" => {
            if c.r_coda {
                "NEAR"
            } else {
                "KIT"
            }
        }
        "ɛ" => {
            if c.r_coda {
                "SQUARE"
            } else {
                "DRESS"
            }
        }
        "eɪ" => {
            if c.r_coda {
                "SQUARE"
            } else {
                "FACE"
            }
        }
        "æ" => {
            if BATH_WORDS.contains(&c.w) || BATH_BEFORE_VOWEL.contains(&c.w) {
                return Some("BATH");
            }
            let fric = matches!(c.next, Some("f" | "θ" | "s"));
            if fric && c.after.is_none_or(|a| !is_vowel(a)) { "BATH" } else { "TRAP" }
        }
        "ɑ" => {
            if c.r_coda {
                "START"
            } else if W_A.test(c.w) || (c.w.contains('o') && !A_NOT_UW.test(c.w)) {
                "LOT"
            } else if c.w.contains('a') && !c.w.contains('o') {
                "PALM"
            } else {
                "LOT"
            }
        }
        "ɔ" => {
            if c.r_coda {
                "NORTH"
            } else if THOUGHT_SPELLING.test(c.w) {
                "THOUGHT"
            } else {
                "CLOTH"
            }
        }
        "oʊ" => {
            if c.r_coda {
                "FORCE"
            } else {
                "GOAT"
            }
        }
        "ʌ" => "STRUT",
        "ʊ" => {
            if c.r_coda {
                "CURE"
            } else {
                "FOOT"
            }
        }
        "u" => {
            if c.r_coda {
                "CURE"
            } else {
                "GOOSE"
            }
        }
        "ɝ" | "ɚ" => {
            if c.stressed {
                "NURSE"
            } else {
                "lettER"
            }
        }
        "ə" if c.last && c.next.is_none() && !c.single => "commA",
        "aɪ" => "PRICE",
        "aʊ" => "MOUTH",
        "ɔɪ" => "CHOICE",
        _ => return None,
    })
}
