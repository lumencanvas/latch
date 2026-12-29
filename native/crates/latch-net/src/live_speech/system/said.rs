//! What SAPI is given to say: the text, as XML when its pitch is changed (SAPI has no other way), with
//! the character of the text each of its own stands for, since a word's place is said in SAPI's.

use super::setting;
use latch_value::math::log10;

pub(super) struct Said {
    /// In UTF-16, ended by a 0.
    pub wide: Vec<u16>,
    /// For each of those, its index in the text (UTF-16).
    from: Vec<usize>,
    pub xml: bool,
}

/// Chromium's scales (content/browser/speech/tts_win.cc): a rate of 0.1 to 10 as -10 to 10, and a
/// pitch of 0 to 2 as the same.
pub(super) fn rate(rate: f64) -> i32 {
    (10.0 * log10(if rate > 0.0 { setting(rate, 0.1, 10.0) } else { 1.0 })) as i32
}
fn pitch(pitch: f64) -> i32 {
    (setting(pitch, 0.0, 2.0) * 10.0 - 10.0) as i32
}

impl Said {
    pub fn new(text: &str, at_pitch: f64) -> Said {
        let pitch = pitch(at_pitch);
        let mut said = Said { wide: Vec::new(), from: Vec::new(), xml: pitch != 0 };
        if said.xml {
            said.put(&format!("<pitch absmiddle=\"{pitch}\">"), 0);
        }
        let mut at = 0;
        for c in text.chars() {
            match c {
                // (it would end the text)
                '\0' => said.put(" ", at),
                '&' if said.xml => said.put("&amp;", at),
                '<' if said.xml => said.put("&lt;", at),
                '>' if said.xml => said.put("&gt;", at),
                _ => said.put(c.encode_utf8(&mut [0; 4]), at),
            }
            at += c.len_utf16();
        }
        if said.xml {
            said.put("</pitch>", at);
        }
        said.wide.push(0);
        said
    }

    fn put(&mut self, s: &str, at: usize) {
        self.wide.extend(s.encode_utf16());
        self.from.resize(self.wide.len(), at);
    }

    /// Where in the text SAPI's character `i` is.
    pub fn index(&self, i: usize) -> Option<usize> {
        self.from.get(i).copied()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(s: &Said) -> String {
        String::from_utf16(&s.wide[..s.wide.len() - 1]).unwrap()
    }

    #[test]
    fn rates_and_pitches_are_chromes() {
        assert_eq!([0.1, 0.5, 1.0, 2.0, 10.0].map(rate), [-10, -3, 0, 3, 10]);
        assert_eq!([0.0, f64::NAN, -1.0, 99.0].map(rate), [0, 0, 0, 10]);
        assert_eq!([0.0, 0.5, 1.0, 2.0, f64::NAN].map(pitch), [-10, -5, 0, 10, 0]);
    }

    #[test]
    fn a_plain_text_is_said_as_it_is() {
        let s = Said::new("a < b", 1.0);
        assert_eq!((text(&s).as_str(), s.xml, s.index(4), s.index(5)), ("a < b", false, Some(4), None));
    }

    #[test]
    fn a_words_place_is_the_texts_own() {
        let s = Said::new("\u{1f600} R&B <now>", 2.0);
        let xml = text(&s);
        assert_eq!(xml, "<pitch absmiddle=\"10\">\u{1f600} R&amp;B &lt;now&gt;</pitch>");
        let wide = |part: &str| xml[..xml.find(part).unwrap()].encode_utf16().count();
        assert_eq!([s.index(wide("R&")), s.index(wide("B ")), s.index(wide("now"))], [Some(3), Some(5), Some(8)]);
    }
}
