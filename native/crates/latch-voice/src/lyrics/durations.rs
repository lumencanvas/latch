//! lyrics/durations.ts: CHIMERA's default consonant durations, and the sung scales.

/// `DEFAULT_CONSONANT_DURATION`.
pub const DEFAULT_CONSONANT_DURATION: f64 = 0.07;
/// `SUNG_CONSONANT_SCALE`.
pub const SUNG_CONSONANT_SCALE: f64 = 0.8;
/// `LIVE_CONSONANT_SCALE`.
pub const LIVE_CONSONANT_SCALE: f64 = 0.7;

/// `CONSONANT_DURATIONS[ipa]`.
fn table(ipa: &str) -> Option<f64> {
    Some(match ipa {
        "p" => 0.085,
        "b" => 0.07,
        "t" => 0.075,
        "d" => 0.06,
        "ʈ" => 0.075,
        "ɖ" => 0.065,
        "c" => 0.08,
        "ɟ" => 0.07,
        "k" => 0.08,
        "g" => 0.07,
        "q" => 0.085,
        "ɢ" => 0.075,
        "ʔ" => 0.06,
        "m" => 0.075,
        "ɱ" => 0.075,
        "n" => 0.07,
        "ɳ" => 0.07,
        "ɲ" => 0.075,
        "ŋ" => 0.08,
        "ɴ" => 0.08,
        "ɸ" => 0.11,
        "β" => 0.09,
        "f" => 0.11,
        "v" => 0.08,
        "θ" => 0.11,
        "ð" => 0.07,
        "s" => 0.12,
        "z" => 0.09,
        "ʃ" => 0.12,
        "ʒ" => 0.09,
        "ʂ" => 0.12,
        "ʐ" => 0.09,
        "ç" => 0.12,
        "ʝ" => 0.09,
        "x" => 0.12,
        "ɣ" => 0.09,
        "χ" => 0.12,
        "ʁ" => 0.09,
        "ħ" => 0.12,
        "ʕ" => 0.09,
        "h" => 0.09,
        "ɦ" => 0.08,
        "ɬ" => 0.12,
        "ɮ" => 0.09,
        "ts" => 0.14,
        "dz" => 0.12,
        "tʃ" => 0.15,
        "dʒ" => 0.13,
        "ɕ" => 0.12,
        "ʑ" => 0.09,
        "tɕ" => 0.14,
        "dʑ" => 0.12,
        "tʂ" => 0.14,
        "dʐ" => 0.12,
        "pf" => 0.14,
        "w" => 0.06,
        "ʋ" => 0.06,
        "ɹ" => 0.065,
        "ɻ" => 0.065,
        "j" => 0.055,
        "ɥ" => 0.055,
        "ɰ" => 0.06,
        "l" => 0.065,
        "ɫ" => 0.075,
        "ɭ" => 0.065,
        "ʎ" => 0.07,
        "ɾ" => 0.025,
        "ɽ" => 0.03,
        "r" => 0.11,
        "ʀ" => 0.11,
        "ʙ" => 0.12,
        _ => return None,
    })
}

fn lookup(ipa: &str) -> Option<f64> {
    table(ipa).or_else(|| {
        let alias = match ipa {
            "ɡ" => "g",
            "ʣ" => "dz",
            "ʤ" => "dʒ",
            "ʥ" => "dʑ",
            "ʦ" => "ts",
            "ʧ" => "tʃ",
            "ʨ" => "tɕ",
            _ => return None,
        };
        table(alias)
    })
}

/// `consonantDuration(ipa)`.
pub fn consonant_duration(ipa: &str) -> f64 {
    lookup(ipa)
        .or_else(|| {
            let bare: String = ipa.chars().filter(|c| !('\u{2B0}'..='\u{36F}').contains(c)).collect();
            lookup(&bare)
        })
        .unwrap_or(DEFAULT_CONSONANT_DURATION)
}
