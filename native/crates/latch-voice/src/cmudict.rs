//! dict/cmudict.ts and lyrics/cmudict.ts: the CMU Pronouncing Dictionary, as bellows-voice ships it
//! (only the words its reader gets wrong without it), and CMUdict's own text format.

use crate::lyrics::types::Dictionary;
use crate::re;
#[cfg(target_arch = "wasm32")]
use std::sync::OnceLock;

/// The dictionary built in, where a program carries it. In a page it would be 570 KB of every visit's download, for
/// what few flows use: there the host fetches it when a singer asks (`Net::pronunciations`), and [`give`]s it.
#[cfg(not(target_arch = "wasm32"))]
mod built_in {
    use super::Dictionary;
    use std::sync::LazyLock;

    /// bellows-voice's src/dict/cmudict-data.gen.ts, from the submodule.
    const DATA_TS: &str = include_str!("../../../third_party/bellows-voice/src/dict/cmudict-data.gen.ts");

    const VOWELS: [&str; 15] =
        ["AA", "AE", "AH", "AO", "AW", "AY", "EH", "ER", "EY", "IH", "IY", "OW", "OY", "UH", "UW"];
    const CONSONANTS: [&str; 24] = [
        "B", "CH", "D", "DH", "F", "G", "HH", "JH", "K", "L", "M", "N", "NG", "P", "R", "S", "SH", "T", "TH", "V", "W",
        "Y", "Z", "ZH",
    ];
    const PHONE_CHARS: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#%&()*+";

    /// `CMUDICT_DATA`: the string literal, its JSON escapes read.
    fn data() -> String {
        let start = DATA_TS.find("CMUDICT_DATA = \"").expect("the data") + "CMUDICT_DATA = \"".len();
        let end = DATA_TS[start..].rfind("\";").expect("the data's end") + start;
        let mut out = String::with_capacity(end - start);
        let mut chars = DATA_TS[start..end].chars();
        while let Some(c) = chars.next() {
            if c != '\\' {
                out.push(c);
                continue;
            }
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some(other) => out.push(other),
                None => {}
            }
        }
        out
    }

    pub static DICT: LazyLock<Dictionary> = LazyLock::new(|| {
        let mut phones: Vec<String> = Vec::new();
        for v in VOWELS {
            for s in 0..3 {
                phones.push(format!("{v}{s}"));
            }
        }
        phones.extend(CONSONANTS.iter().map(|c| (*c).to_owned()));
        let phone_of: std::collections::HashMap<char, &str> =
            PHONE_CHARS.chars().zip(phones.iter().map(String::as_str)).collect();
        let mut map = Dictionary::new();
        let mut prev: Vec<u16> = Vec::new();
        for line in data().split('\n') {
            let units: Vec<u16> = line.encode_utf16().collect();
            let tab = units.iter().position(|&u| u == 9).unwrap_or(units.len());
            let keep = (units.first().copied().unwrap_or(48) as usize).saturating_sub(48).min(prev.len());
            let mut word: Vec<u16> = prev[..keep].to_vec();
            word.extend_from_slice(&units[1.min(tab)..tab]);
            let ph: Vec<&str> = line[line.find('\t').map_or(line.len(), |t| t + 1)..]
                .chars()
                .map(|c| phone_of.get(&c).copied().unwrap_or("undefined"))
                .collect();
            map.insert(String::from_utf16_lossy(&word), ph.join(" "));
            prev = word;
        }
        map
    });
}

#[cfg(target_arch = "wasm32")]
static GIVEN: OnceLock<Dictionary> = OnceLock::new();

/// The page's dictionary: a line a word, `word<tab>phones`. A program with its own keeps that.
pub fn give(lines: &str) {
    #[cfg(target_arch = "wasm32")]
    let _ = GIVEN.set(from_lines(lines));
    #[cfg(not(target_arch = "wasm32"))]
    let _ = lines;
}

/// Whether [`cmudict`] has its words.
pub fn is_here() -> bool {
    #[cfg(target_arch = "wasm32")]
    return GIVEN.get().is_some();
    #[cfg(not(target_arch = "wasm32"))]
    true
}

#[cfg(any(target_arch = "wasm32", test))]
fn from_lines(lines: &str) -> Dictionary {
    lines
        .lines()
        .filter_map(|l| l.split_once('\t'))
        .map(|(word, phones)| (word.to_owned(), phones.to_owned()))
        .collect()
}

/// `cmudict()`: decoded on first use, once. Empty in a page that hasn't been given it.
pub fn cmudict() -> &'static Dictionary {
    #[cfg(target_arch = "wasm32")]
    return GIVEN.get().unwrap_or_else(|| {
        static NONE: OnceLock<Dictionary> = OnceLock::new();
        NONE.get_or_init(Dictionary::new)
    });
    #[cfg(not(target_arch = "wasm32"))]
    &built_in::DICT
}

/// `parseCmudict(text)`.
pub fn parse_cmudict(text: &str) -> Dictionary {
    let mut out = Dictionary::new();
    for raw in text.split('\n') {
        let line = crate::js::trim(raw);
        if line.is_empty() || line.starts_with(";;;") {
            continue;
        }
        let entry = re!(r"^(\S+)\s+(.+)$", "");
        let (Some(word), Some(rest)) = (crate::js::exec_group(entry, line, 1), crate::js::exec_group(entry, line, 2))
        else {
            continue;
        };
        if re!(r"\(\d+\)$", "").test(&word) {
            continue;
        }
        let body = match rest.find('#') {
            Some(h) => &rest[..h],
            None => &rest[..],
        };
        let phones = crate::js::split_space(crate::js::trim(body)).join(" ");
        if phones.is_empty() {
            continue;
        }
        let key = crate::js::to_lower(&word);
        out.entry(key).or_insert(phones);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_reads_the_same_dictionary_from_lines() {
        let lines: Vec<String> = cmudict().iter().map(|(word, phones)| format!("{word}\t{phones}")).collect();
        assert!(lines.len() > 10_000, "{}", lines.len());
        assert_eq!(&from_lines(&lines.join("\n")), cmudict());
    }
}
