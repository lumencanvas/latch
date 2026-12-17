//! `Intl.NumberFormat` and `Intl.Collator` as LATCH's executors use them, on ICU4X: Format Number
//! (`registry/data/format-number`) and Array Sort (`registry/data/array-sort`).
//!
//! V8 formats with ICU4C and its own copy of CLDR; this crate with ICU4X, Unicode's Rust ICU, and
//! the CLDR it compiles in. The algorithms follow ECMA-402 as V8 runs them (the shortest decimal
//! of a number, rounded half away from zero, padded to the digits asked for), and what V8 resolves
//! a locale to comes from V8 itself: `native/defs/intl.json` lists the languages it has data for
//! (anything else falls back to the default locale, as `Intl` does) and the few locales whose "not
//! a number" isn't `NaN`. The data can still differ where the two CLDR releases do, which
//! `_semantics/intl.json` measures (`latch-nodes/tests/semantics.rs`, `intl_number_formats`).
//!
//! Known gaps, measured there rather than hidden (2026-12-16 audit):
//! - Some 50 of V8's 240 languages (gsw, dz, agq, fur, kl, se, zgh, ...) have no data in ICU4X's
//!   compiled set, so they format with root's symbols and patterns. Closing this needs data
//!   generated for every CLDR locale (icu4x-datagen), not code.
//! - ICU's region-to-script aliases (uz-AF and pa-PK formatting in Arabic script) and some `-u-`
//!   keywords (`nu-fullwide`, arabext's own separators, `va-posix`) aren't applied.
//! - ICU4X's collation data is Unicode 18, Node's ICU 77 is 16: characters new in 17 and 18 sort
//!   by script here, after Han by code point in V8.
//! - A live run's default locale comes from `LANG`; a macOS app started from Finder has none.
//!
//! The default locale is the host's: a replay's is the one its vectors were recorded in, a live
//! run's the system's (`latch_core::clock::system_locale`).

pub mod collate;
pub mod nodes;
pub mod number;

use icu_locale::Locale;
use latch_core::registry::Ported;

/// `RangeError`'s message for a tag `Intl` won't take.
pub const BAD_LOCALE: &str = "Incorrect locale information provided";

/// V8's two messages for a tag it won't take: a tag that starts with a well-formed language id
/// and goes wrong only after it, at a singleton with nothing after it (`en-a`, `en-u`) or a
/// trailing hyphen, is an "Invalid language tag" (lower-cased); anything else is [`BAD_LOCALE`].
fn rejection(tag: &str) -> String {
    let subtags: Vec<&str> = tag.split('-').collect();
    let alpha = |s: &str, n: core::ops::RangeInclusive<usize>| {
        n.contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphabetic())
    };
    let alnum = |s: &str| s.bytes().all(|b| b.is_ascii_alphanumeric());
    let mut k = 0;
    if subtags.first().is_some_and(|l| alpha(l, 2..=3) || alpha(l, 5..=8)) {
        k = 1;
        if subtags.get(k).is_some_and(|s| alpha(s, 4..=4)) {
            k += 1;
        }
        if subtags.get(k).is_some_and(|s| alpha(s, 2..=2) || (s.len() == 3 && s.bytes().all(|b| b.is_ascii_digit()))) {
            k += 1;
        }
        while subtags.get(k).is_some_and(|s| {
            alnum(s) && ((5..=8).contains(&s.len()) || (s.len() == 4 && s.as_bytes()[0].is_ascii_digit()))
        }) {
            k += 1;
        }
    }
    let rest = &subtags[k..];
    let singleton = rest.first().is_some_and(|s| s.len() == 1 && alnum(s));
    if k > 0 && (singleton || rest == [""]) {
        format!("Invalid language tag: {}", tag.to_ascii_lowercase())
    } else {
        BAD_LOCALE.to_owned()
    }
}

/// What V8 knows, from V8: `npm run docs:native` writes it (`tests/unit/docs/nativeDefs.test.ts`).
struct Data {
    languages: Vec<String>,
    nan: Vec<(String, String)>,
    infinity: Vec<(String, String)>,
}

fn data() -> &'static Data {
    static DATA: std::sync::OnceLock<Data> = std::sync::OnceLock::new();
    DATA.get_or_init(|| {
        let doc: serde_json::Value =
            serde_json::from_str(include_str!("../../../defs/intl.json")).expect("intl.json is JSON");
        let strings = |v: &serde_json::Value| v.as_str().expect("a string").to_owned();
        let pairs = |key: &str| {
            let map = doc[key].as_object().unwrap_or_else(|| panic!("intl.json has no {key}"));
            map.iter().map(|(k, v)| (k.clone(), strings(v))).collect()
        };
        let languages = doc["languages"].as_array().expect("intl.json lists languages").iter().map(strings).collect();
        Data { languages, nan: pairs("nan"), infinity: pairs("infinity") }
    })
}

/// The locale `Intl` resolves `tag` to (`''` = the default): the tag canonicalised, or the default
/// when V8 has no data for its language.
///
/// # Errors
/// V8's message for a tag that isn't a well-formed BCP 47 language tag ([`BAD_LOCALE`], or an
/// "Invalid language tag").
pub fn resolve(tag: &str, default: &str) -> Result<Locale, String> {
    let fallback = || default.parse::<Locale>().unwrap_or_else(|_| "en-US".parse().expect("en-US parses"));
    if tag.is_empty() {
        return Ok(fallback());
    }
    let mut locale: Locale = tag.parse().map_err(|_| rejection(tag))?;
    // As `Intl.getCanonicalLocales`: `iw` is `he`, `in` is `id`.
    canonicalizer().canonicalize(&mut locale);
    let language = locale.id.language.as_str();
    if data().languages.iter().any(|l| l == language) { Ok(locale) } else { Ok(fallback()) }
}

fn canonicalizer() -> &'static icu_locale::LocaleCanonicalizer {
    static C: std::sync::OnceLock<icu_locale::LocaleCanonicalizer> = std::sync::OnceLock::new();
    C.get_or_init(icu_locale::LocaleCanonicalizer::new_extended)
}

/// The most specific entry of `table` for `locale`: the whole tag, language and script, then the
/// language.
fn lookup<'a>(table: &'a [(String, String)], locale: &Locale) -> Option<&'a str> {
    let language = locale.id.language.as_str();
    let script = locale.id.script.map(|s| format!("{language}-{}", s.as_str()));
    let whole = locale.id.to_string();
    [Some(whole), script, Some(language.to_owned())]
        .into_iter()
        .flatten()
        .find_map(|key| table.iter().find(|(k, _)| *k == key).map(|(_, v)| v.as_str()))
}

/// The nodes this crate ports.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    nodes::NODES.iter()
}
