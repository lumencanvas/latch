//! `fileNameFor` (services/capture/recorder.ts): the name a recorder gives the file it writes.

use latch_value::date::{Zone, local_fields};
use latch_value::number::{js_trim, number_to_string};

/// The template an empty one stands for.
const FALLBACK: &str = "latch-{date}-{time}";
/// Characters a file name can't hold, besides control characters.
const UNSAFE: &str = "\\/:*?\"<>|";

/// `fileNameFor(template, ext, new Date(t))`: `{date}` and `{time}` filled in at `t` in `zone`'s
/// local time (`2027-01-15`, `03-46-41`), each run of characters a file name can't hold made one
/// `-`, leading dots dropped, cut to 120 UTF-16 units (`latch` if nothing is left), then `.ext`.
///
/// A cut through a surrogate pair leaves half a character in JS; here it is U+FFFD.
pub fn file_name_for(template: &str, ext: &str, t: f64, zone: &dyn Zone) -> String {
    let f = local_fields(t, zone);
    let pad = |n: f64| format!("{:0>2}", number_to_string(n));
    let date = format!("{}-{}-{}", number_to_string(f.year), pad(f.month + 1.0), pad(f.date));
    let time = format!("{}-{}-{}", pad(f.hours), pad(f.minutes), pad(f.seconds));
    let template = match js_trim(template) {
        "" => FALLBACK,
        t => t,
    };
    let base = template.replace("{date}", &date).replace("{time}", &time);

    let mut cleaned = String::with_capacity(base.len());
    let mut in_run = false;
    for ch in base.chars() {
        if (ch as u32) < 32 || UNSAFE.contains(ch) {
            if !in_run {
                cleaned.push('-');
            }
            in_run = true;
        } else {
            cleaned.push(ch);
            in_run = false;
        }
    }
    let mut safe = String::new();
    let mut units = 0;
    for ch in cleaned.trim_start_matches('.').chars() {
        let n = ch.len_utf16();
        if units + n > 120 {
            if units < 120 {
                safe.push('\u{fffd}');
            }
            break;
        }
        units += n;
        safe.push(ch);
    }
    if safe.is_empty() {
        safe.push_str("latch");
    }
    format!("{safe}.{ext}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_value::date::Utc;

    /// 2027-01-05 03:04:09.500 UTC.
    const T: f64 = 1_799_118_249_500.0;

    #[test]
    fn fills_in_the_date_and_time() {
        assert_eq!(file_name_for("latch-midi-{date}-{time}", "mid", T, &Utc), "latch-midi-2027-01-05-03-04-09.mid");
        assert_eq!(file_name_for(" \u{a0}\n ", "mid", T, &Utc), "latch-2027-01-05-03-04-09.mid");
        assert_eq!(file_name_for("{time}{time}{date}", "wav", T, &Utc), "03-04-0903-04-092027-01-05.wav");
        assert_eq!(file_name_for("{date}", "mid", f64::NAN, &Utc), "NaN-NaN-NaN.mid");
    }

    #[test]
    fn makes_a_name_a_file_can_hold() {
        assert_eq!(file_name_for("  my/take:*?  ", "mid", T, &Utc), "my-take-.mid");
        assert_eq!(file_name_for("a\u{0}\u{1f}b\u{7f}", "mid", T, &Utc), "a-b\u{7f}.mid");
        assert_eq!(file_name_for("..take", "mid", T, &Utc), "take.mid");
        assert_eq!(file_name_for("/..x", "mid", T, &Utc), "-..x.mid");
        assert_eq!(file_name_for("...", "mid", T, &Utc), "latch.mid");
        assert_eq!(file_name_for(&"x".repeat(130), "mid", T, &Utc), format!("{}.mid", "x".repeat(120)));
        let astral = format!("{}\u{1f3b9}", "x".repeat(119));
        assert_eq!(file_name_for(&astral, "mid", T, &Utc), format!("{}\u{fffd}.mid", "x".repeat(119)));
        assert_eq!(
            file_name_for(&format!("{}\u{1f3b9}", "x".repeat(118)), "mid", T, &Utc),
            format!("{}\u{1f3b9}.mid", "x".repeat(118))
        );
    }
}
