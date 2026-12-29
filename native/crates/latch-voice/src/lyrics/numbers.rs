//! lyrics/numbers.ts: numbers, symbols and letter names as words, before a line is read.

use crate::js::{exec_group, group, replace_fn, to_lower};
use crate::re;
use latch_value::jsstr::{from_units, units};
use latch_value::number::{number_to_string, string_to_number};

const ONES: [&str; 20] = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
];
const TENS: [&str; 10] = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES: [&str; 6] = ["", "thousand", "million", "billion", "trillion", "quadrillion"];

fn ordinal_word(w: &str) -> Option<&'static str> {
    Some(match w {
        "one" => "first",
        "two" => "second",
        "three" => "third",
        "five" => "fifth",
        "eight" => "eighth",
        "nine" => "ninth",
        "twelve" => "twelfth",
        _ => return None,
    })
}

const MAX_SAFE_INTEGER: f64 = 9007199254740991.0;

fn under1000(n: f64) -> String {
    let h = (n / 100.0).floor();
    let r = n % 100.0;
    let mut parts: Vec<String> = Vec::new();
    if h > 0.0 {
        parts.push(ONES[h as usize].to_owned());
        parts.push("hundred".to_owned());
    }
    if r > 0.0 || h == 0.0 {
        parts.push(if r < 20.0 {
            ONES[r as usize].to_owned()
        } else {
            let ones = r % 10.0;
            format!(
                "{}{}",
                TENS[(r / 10.0).floor() as usize],
                if ones != 0.0 { format!(" {}", ONES[ones as usize]) } else { String::new() }
            )
        });
    }
    parts.join(" ")
}

/// `cardinal(n)`.
pub fn cardinal(n: f64) -> String {
    if !n.is_finite() {
        return String::new();
    }
    if n < 0.0 {
        return format!("minus {}", cardinal(-n));
    }
    let mut n = n.floor();
    if n == 0.0 {
        return "zero".to_owned();
    }
    if n > MAX_SAFE_INTEGER {
        return digits(&number_to_string(n));
    }
    let mut groups: Vec<String> = Vec::new();
    let mut s = 0;
    while n > 0.0 && s < SCALES.len() {
        let g = n % 1000.0;
        if g > 0.0 {
            let scale = if SCALES[s].is_empty() { String::new() } else { format!(" {}", SCALES[s]) };
            groups.insert(0, under1000(g) + &scale);
        }
        n = (n / 1000.0).floor();
        s += 1;
    }
    groups.join(" ")
}

/// `ordinal(n)`.
pub fn ordinal(n: f64) -> String {
    let words = cardinal(n);
    let Some(last) = exec_group(re!("([a-z]+)$", ""), &words, 1) else { return words };
    let ord = match ordinal_word(&last) {
        Some(o) => o.to_owned(),
        None if last.ends_with('y') => format!("{}ieth", &last[..last.len() - 1]),
        None => format!("{last}th"),
    };
    format!("{}{}", &words[..words.len() - last.len()], ord)
}

/// `year(n)`.
pub fn year(n: f64) -> String {
    if n.fract() != 0.0 || !n.is_finite() || !(1000.0..=9999.0).contains(&n) {
        return cardinal(n);
    }
    if (2000.0..=2009.0).contains(&n) {
        return cardinal(n);
    }
    let hi = (n / 100.0).floor();
    let lo = n % 100.0;
    if lo == 0.0 {
        return format!("{} hundred", cardinal(hi));
    }
    format!("{} {}", cardinal(hi), if lo < 10.0 { format!("oh {}", ONES[lo as usize]) } else { cardinal(lo) })
}

fn letter(c: char) -> Option<&'static str> {
    Some(match c {
        'a' => "eɪ",
        'b' => "bi",
        'c' => "si",
        'd' => "di",
        'e' => "i",
        'f' => "ɛf",
        'g' => "dʒi",
        'h' => "eɪtʃ",
        'i' => "aɪ",
        'j' => "dʒeɪ",
        'k' => "keɪ",
        'l' => "ɛl",
        'm' => "ɛm",
        'n' => "ɛn",
        'o' => "oʊ",
        'p' => "pi",
        'q' => "kju",
        'r' => "ɑɹ",
        's' => "ɛs",
        't' => "ti",
        'u' => "ju",
        'v' => "vi",
        'w' => "dʌ.bəl.ju",
        'x' => "ɛks",
        'y' => "waɪ",
        'z' => "zi",
        _ => return None,
    })
}

const INITIALISMS: &[&str] = &[
    "USA", "UK", "EU", "AI", "ID", "IOU", "CEO", "UFO", "DIY", "FAQ", "ATM", "URL", "API", "USB", "GPU", "CPU", "BBQ",
    "DJ", "MC", "TBA", "ETA", "EP", "LP", "OK", "FBI", "CIA", "IRS", "ICU", "IQ", "IT", "PE", "PA", "RIP", "MVP",
    "VIP", "RV", "BA", "MA", "NY", "NYC", "NYU", "NYPD", "LA", "DC",
];

fn vowel_letter(s: &str) -> bool {
    s.chars().any(|c| matches!(c, 'A' | 'E' | 'I' | 'O' | 'U' | 'Y'))
}

/// `letters(word, plural)`.
pub fn letters(word: &str, plural: &str) -> String {
    let names: Vec<&str> = to_lower(word).chars().filter_map(letter).collect();
    if names.is_empty() {
        return word.to_owned();
    }
    let last = names.len() - 1;
    let shown: Vec<String> =
        names.iter().enumerate().map(|(i, n)| if i == last { format!("ˈ{n}") } else { (*n).to_owned() }).collect();
    format!("/{}{plural}/", shown.join("."))
}

/// `IPA_SPAN`.
pub const IPA_SPAN: &str = r"(?<![\p{L}\p{M}\p{N}])\/(?![\s/])[^/\n\r]*(?<!\s)\/";

/// `spellOut(text)`.
pub fn spell_out(text: &str) -> String {
    let split = re!(&format!("({IPA_SPAN})"), "u");
    split
        .split(text, None)
        .into_iter()
        .enumerate()
        .map(|(i, part)| {
            let part = part.unwrap_or_default();
            if i % 2 == 1 { part } else { spell_part(&part) }
        })
        .collect()
}

const INTERJECTIONS: &[&str] =
    &["HMM", "HM", "MM", "MMM", "SHH", "SH", "PSST", "BRR", "TSK", "ZZZ", "GRR", "PFFT", "PFF", "HMPH"];

/// `keepStop(str, end)`, `end` in UTF-16 units.
fn keep_stop(su: &[u16], end: usize) -> &'static str {
    let rest = from_units(&su[end.min(su.len())..]);
    if re!(r"^\s*($|[A-Z])", "").test(&rest) { "." } else { "" }
}

const MERIDIEM: &str = r"(?:([ap])\.?m\b(\.)?|([AP])\.?M\b(\.)?)";

fn num(d: &str) -> f64 {
    string_to_number(d)
}

fn spell_part(s: &str) -> String {
    let mut s = s.to_owned();
    s = re!(r"\bMrs\.", "g").replace(&s, "missus");
    s = re!(r"\bMr\.", "g").replace(&s, "mister");
    s = re!(r"\bMs\.", "g").replace(&s, "miz");
    s = re!(r"\bDr\.", "g").replace(&s, "doctor");
    s = re!(r"\bProf\.", "g").replace(&s, "professor");
    s = re!(r"\bSt\.(?=\s+[A-Z])", "g").replace(&s, "saint");
    s = re!(r"\be\.g\.", "gi").replace(&s, "for example");
    s = re!(r"\bi\.e\.", "gi").replace(&s, "that is");
    s = re!(r"\betc\.", "gi").replace(&s, "et cetera");
    s = re!(r"\bvs\.", "gi").replace(&s, "versus");

    s = re!("&", "g").replace(&s, " and ");
    s = re!(r"(^|[\s(])[-−](?=\d)", "g").replace(&s, "$1minus ");
    s = replace_fn(re!(r"(?<![\p{L}.])((?:[A-Z]\.){2,})(?=[^\p{L}]|$)", "gu"), &s, |m, su| {
        let w = group(m, su, 0).unwrap_or_default();
        letters(&w.replace('.', ""), "") + keep_stop(su, m.end)
    });
    s = replace_fn(re!(r"\b\d+(?:\.\d+){2,}\b", "g"), &s, |m, su| {
        let d = group(m, su, 0).unwrap_or_default();
        d.split('.').map(number).collect::<Vec<_>>().join(" point ")
    });
    s = replace_fn(re!(r"\$(\d+(?:\.\d+)?)\s+(thousand|million|billion|trillion)\b", "gi"), &s, |m, su| {
        let d = group(m, su, 1).unwrap_or_default();
        let sc = group(m, su, 2).unwrap_or_default();
        format!("{} {} dollars", number(&d), to_lower(&sc))
    });
    s = replace_fn(re!(r"\$(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(?![\d.,]*\d)", "g"), &s, |m, su| {
        let d = group(m, su, 1).unwrap_or_default();
        let c = group(m, su, 2);
        let dollars = num(&d.replace(',', ""));
        let say = format!("{} {}", cardinal(dollars), if dollars == 1.0 { "dollar" } else { "dollars" });
        let cents = match c.filter(|c| !c.is_empty()) {
            Some(c) => num(&c),
            None => 0.0,
        };
        let cs = format!("{} {}", cardinal(cents), if cents == 1.0 { "cent" } else { "cents" });
        if cents != 0.0 && !cents.is_nan() { if dollars == 0.0 { cs } else { format!("{say} and {cs}") } } else { say }
    });
    s = replace_fn(re!(r"\$(\d+(?:\.\d+)?)", "g"), &s, |m, su| {
        format!("{} dollars", number(&group(m, su, 1).unwrap_or_default()))
    });
    s = replace_fn(re!(&format!(r"\b(\d{{1,2}})(?::(\d{{2}}))?[ \t]?{MERIDIEM}"), "g"), &s, |m, su| {
        let h = group(m, su, 1).unwrap_or_default();
        let mm = group(m, su, 2);
        let ap =
            to_lower(&group(m, su, 3).or_else(|| group(m, su, 5)).unwrap_or_else(|| "a".to_owned())).to_uppercase();
        let dotted = group(m, su, 4).is_some_and(|d| !d.is_empty()) || group(m, su, 6).is_some_and(|d| !d.is_empty());
        let stop = if dotted { keep_stop(su, m.end) } else { "" };
        format!("{} {}{stop}", clock(&h, mm.as_deref(), true), letters(&format!("{ap}M"), ""))
    });
    s = replace_fn(re!(r"\b(\d{1,2}):(\d{2})\b", "g"), &s, |m, su| {
        clock(&group(m, su, 1).unwrap_or_default(), group(m, su, 2).as_deref(), false)
    });
    s = replace_fn(re!(r"\b(\d{1,3}(?:,\d{3})+|\d+)(st|nd|rd|th)\b", "gi"), &s, |m, su| {
        ordinal(num(&group(m, su, 1).unwrap_or_default().replace(',', "")))
    });
    s = replace_fn(re!(r"'?\b(\d+)'?s\b", "g"), &s, |m, su| {
        let d = group(m, su, 1).unwrap_or_default();
        let n = num(&d);
        plural(&if d.len() == 4 && (1100.0..=2099.0).contains(&n) { year(n) } else { cardinal(n) })
    });
    s = replace_fn(re!(r"\b(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)%", "g"), &s, |m, su| {
        format!("{} percent", number(&group(m, su, 1).unwrap_or_default()))
    });
    s = re!(r"(\d)\s?x\s?(?=\d)", "g").replace(&s, "$1 by ");
    s = replace_fn(re!(r"(?<!\p{L})([A-Za-z])(?=\d)|(?<=\d)([A-Za-z])(?!\p{L})", "gu"), &s, |m, su| {
        let c = group(m, su, 1).or_else(|| group(m, su, 2)).unwrap_or_default();
        format!(" {} ", letters(&c.to_uppercase(), ""))
    });
    s = re!(r"(\p{L})(?=\d)", "gu").replace(&s, "$1 ");
    s = re!(r"(\d)(?=\p{L})", "gu").replace(&s, "$1 ");
    s = replace_fn(re!(r"\b\d{1,3}(?:,\d{3})+\b|\b\d+\.\d+\b|\b\d+\b", "g"), &s, |m, su| {
        let d = group(m, su, 0).unwrap_or_default();
        if d.len() == 4 && d.bytes().all(|b| b.is_ascii_digit()) && (1100.0..=2099.0).contains(&num(&d)) {
            return year(num(&d));
        }
        number(&d)
    });
    s = replace_fn(re!(r"\b([A-Z]{2,6})('?s)?\b", "g"), &s, |m, su| {
        let w = group(m, su, 0).unwrap_or_default();
        let caps = group(m, su, 1).unwrap_or_default();
        let pl = group(m, su, 2).is_some_and(|p| !p.is_empty());
        if INTERJECTIONS.contains(&caps.as_str()) {
            return w;
        }
        let shouted = caps_neighbour(su, m.start, m.end);
        if !vowel_letter(&caps) || (!shouted && INITIALISMS.contains(&caps.as_str())) {
            letters(&caps, if pl { "z" } else { "" })
        } else {
            w
        }
    });
    re!(" {2,}", "g").replace(&s, " ")
}

/// `capsNeighbour(str, from, to)`, in UTF-16 units.
fn caps_neighbour(su: &[u16], from: usize, to: usize) -> bool {
    let before = exec_group(re!(r"([A-Za-z']+)[^A-Za-z]*$", ""), &from_units(&su[..from]), 1);
    let after = exec_group(re!(r"^[^A-Za-z]*([A-Za-z']+)", ""), &from_units(&su[to..]), 1);
    let me = from_units(&su[from..to]);
    let caps = |w: &Option<String>| {
        w.as_ref().is_some_and(|w| {
            w.len() > 1 && *w == w.to_uppercase() && vowel_letter(w) && (!INITIALISMS.contains(&w.as_str()) || *w == me)
        })
    };
    caps(&before) || caps(&after)
}

fn clock(h: &str, m: Option<&str>, meridiem: bool) -> String {
    let mm = m.map_or(0.0, num);
    let tail = if mm == 0.0 {
        if meridiem { String::new() } else { " o'clock".to_owned() }
    } else if mm < 10.0 {
        format!(" oh {}", ONES[mm as usize])
    } else {
        format!(" {}", cardinal(mm))
    };
    format!("{}{tail}", cardinal(num(h)))
}

fn plural(words: &str) -> String {
    match words.strip_suffix('y') {
        Some(stem) => format!("{stem}ies"),
        None => format!("{words}s"),
    }
}

fn digits(d: &str) -> String {
    d.chars().filter(char::is_ascii_digit).map(|c| ONES[(c as u8 - b'0') as usize]).collect::<Vec<_>>().join(" ")
}

fn number(d: &str) -> String {
    let clean = d.replace(',', "");
    let mut parts = clean.split('.');
    let whole = parts.next().unwrap_or("");
    let frac = parts.next();
    let wl = units(whole).len();
    let w = if (wl > 1 && whole.starts_with('0') && !d.contains(',')) || wl > 15 {
        digits(whole)
    } else {
        cardinal(num(whole))
    };
    match frac {
        Some(f) if !f.is_empty() => format!("{w} point {}", digits(f)),
        _ => w,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spells_as_the_package_documents() {
        assert_eq!(cardinal(123.0), "one hundred twenty three");
        assert_eq!(ordinal(21.0), "twenty first");
        assert_eq!(year(1984.0), "nineteen eighty four");
        assert_eq!(year(2005.0), "two thousand five");
        assert_eq!(letters("TV", ""), "/ti.ˈvi/");
    }
}
