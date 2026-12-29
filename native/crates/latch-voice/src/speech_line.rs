//! speech-line.ts: a spoken line as syllables and notes, before any clock.

use crate::data_types::Accent;
use crate::lyrics::numbers::{IPA_SPAN, spell_out};
use crate::lyrics::read::{LyricOptions, lyrics_to_syllables};
use crate::lyrics::speech::{Breath, SpeechOptions, speech_plan};
use crate::lyrics::types::{Dictionary, Syllable};
use crate::re;
use latch_value::jsstr::{from_units, units};

/// `SPOKEN_CONSONANT_SCALE`.
pub const SPOKEN_CONSONANT_SCALE: f64 = 1.0;

/// `SpeechLineOptions`.
#[derive(Clone, Copy)]
pub struct SpeechLineOptions<'a> {
    pub dictionary: Option<&'a Dictionary>,
    pub accent: &'static Accent,
    pub hz: f64,
    pub rate: Option<f64>,
    pub allophones: Option<bool>,
    pub breath: Breath,
    pub numbers: Option<bool>,
}

/// `SpeechLine`: each note `None` for a rest.
pub struct SpeechLine {
    pub syllables: Vec<Syllable>,
    pub notes: Vec<(Option<f64>, f64)>,
}

/// `speechLine(text, opts)`.
pub fn speech_line(text: &str, opts: SpeechLineOptions) -> Result<SpeechLine, String> {
    let accent = opts.accent;
    let mut syllables: Vec<Syllable> = Vec::new();
    let mut questions: Vec<bool> = Vec::new();
    let words = if opts.numbers == Some(false) { text.to_owned() } else { spell_out(text) };
    let phrase = re!(&format!(r"(?:{IPA_SPAN}|[^.!?;:,\n])+[.!?;:,\n]*"), "gu");
    let su = units(&words);
    let mut last = 0;
    while let Some(m) = phrase.exec_at(&su, last) {
        last = if m.end == m.start { latch_value::jsstr::advance(&su, m.end, true) } else { m.end };
        let part_text = from_units(&su[m.start..m.end]);
        let mut part = lyrics_to_syllables(
            &part_text,
            LyricOptions {
                numbers: Some(false),
                dictionary: opts.dictionary,
                allophones: opts.allophones,
                accent: Some(accent),
                reduce: true,
            },
        )?;
        let Some(end) = part.last_mut() else { continue };
        end.phrase_end = true;
        syllables.append(&mut part);
        questions.push(part_text.contains('?'));
    }
    let plan = speech_plan(
        &syllables,
        &SpeechOptions {
            hz: Some(opts.hz),
            rate: opts.rate,
            prosody: accent.prosody,
            question: None,
            breath: opts.breath,
        },
        &questions,
    );
    Ok(SpeechLine {
        syllables: plan.syllables,
        notes: plan.notes.iter().map(|n| (if n.rest { None } else { Some(n.note.hz) }, n.note.dur)).collect(),
    })
}
