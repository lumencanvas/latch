//! lyrics/types.ts: text and notes in, timed phonemes out.

/// One of Wells's lexical sets (lexical-sets.ts), by its name.
pub type LexicalSet = &'static str;

/// `Segment`: one phoneme, as IPA.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Segment {
    pub ipa: String,
    /// A vowel's lexical stress (0, 1, 2); `None` on a consonant, which has no such field.
    pub stress: Option<u8>,
    /// A duration override, seconds.
    pub dur: Option<f64>,
    pub set: Option<LexicalSet>,
    /// A two-vowel nucleus's share of its time on the first vowel.
    pub hold: Option<f64>,
}

impl Segment {
    pub fn new(ipa: impl Into<String>) -> Segment {
        Segment { ipa: ipa.into(), ..Segment::default() }
    }

    pub fn stressed(ipa: impl Into<String>, stress: u8) -> Segment {
        Segment { ipa: ipa.into(), stress: Some(stress), ..Segment::default() }
    }
}

/// `Syllable`: what one note (or a melisma of notes) carries.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Syllable {
    pub text: String,
    pub onset: Vec<Segment>,
    pub nucleus: Segment,
    pub coda: Vec<Segment>,
    /// `melisma: true`, or absent.
    pub melisma: bool,
    pub word_end: bool,
    pub phrase_end: bool,
    /// Read by the English front end (read.ts keeps these in a WeakSet; a copy is not one).
    pub english: bool,
}

/// `SungNote`: a note already resolved to absolute seconds and Hz.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SungNote {
    pub time: f64,
    pub dur: f64,
    pub hz: f64,
    pub vel: Option<f64>,
}

/// `SungSpan['kind']`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SpanKind {
    Onset,
    Nucleus,
    Coda,
}

impl SpanKind {
    pub fn name(self) -> &'static str {
        match self {
            SpanKind::Onset => "onset",
            SpanKind::Nucleus => "nucleus",
            SpanKind::Coda => "coda",
        }
    }
}

/// `SungSpan`: one timed phoneme.
#[derive(Clone, Debug, PartialEq)]
pub struct SungSpan {
    pub ipa: String,
    pub start: f64,
    pub end: f64,
    pub kind: SpanKind,
}

/// `SungPitch`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SungPitch {
    pub time: f64,
    pub hz: f64,
}

/// `SungPhrase`: a stretch sung on one breath.
#[derive(Clone, Debug, PartialEq)]
pub struct SungPhrase {
    pub start: f64,
    pub end: f64,
    pub vel: f64,
    pub spans: Vec<SungSpan>,
    pub pitches: Vec<SungPitch>,
}

/// `SungPlan`.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct SungPlan {
    pub phrases: Vec<SungPhrase>,
    pub lead_in: f64,
}

/// `PronouncingDictionary`: lower-case word to ARPAbet with stress digits.
pub type Dictionary = std::collections::HashMap<String, String>;
