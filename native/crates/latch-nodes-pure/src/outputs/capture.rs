//! services/capture/recorder.ts: what Record Video and Record Audio share. A take's file name,
//! its extension from its type, and the sound to record as a stream of the audio graph.

use latch_core::TimeZone;
use latch_core::net::Net;
use latch_value::date::local_fields;
use latch_value::number::js_trim;
use latch_value::{Map, Value};

use crate::audio::audio_node;

/// What `Tone.connect` throws for a source that isn't an audio node (a value wired into Audio).
pub const NO_OUTPUTS: &str = "Cannot connect from node with no outputs";

/// `extensionFor(mime)`.
pub fn extension_for(mime: &str) -> &'static str {
    if mime.starts_with("video/mp4") {
        "mp4"
    } else if mime.starts_with("audio/mp4") {
        "m4a"
    } else if mime.starts_with("audio/ogg") {
        "ogg"
    } else if mime.starts_with("audio/wav") {
        "wav"
    } else if mime.starts_with("application/zip") {
        "zip"
    } else {
        "webm"
    }
}

/// `fileNameFor(template, ext, new Date(now))`: `{date}` and `{time}` filled in (local time), what
/// a file name can't hold made `-`, leading dots dropped, cut to 120 UTF-16 units.
pub fn file_name_for(template: &str, ext: &str, now: f64, zone: &TimeZone) -> String {
    let f = local_fields(now, zone);
    let pad = |n: f64| format!("{:02}", n as i64);
    let date = format!("{}-{}-{}", f.year as i64, pad(f.month + 1.0), pad(f.date));
    let time = format!("{}-{}-{}", pad(f.hours), pad(f.minutes), pad(f.seconds));
    let trimmed = js_trim(template);
    let base = if trimmed.is_empty() { "latch-{date}-{time}" } else { trimmed };
    let base = base.replace("{date}", &date).replace("{time}", &time);
    // Each code point: a control character or one of `\/:*?"<>|` is a gap, and each run of gaps
    // becomes one `-`.
    let mut safe = String::new();
    let mut gap = false;
    for ch in base.chars() {
        if (ch as u32) < 32 || "\\/:*?\"<>|".contains(ch) {
            gap = true;
            continue;
        }
        if gap {
            safe.push('-');
            gap = false;
        }
        safe.push(ch);
    }
    if gap {
        safe.push('-');
    }
    let safe = safe.trim_start_matches('.');
    // `.slice(0, 120)` counts UTF-16 units; a pair it would cut in two is left out (a Rust string
    // can't end in half of one).
    let mut units = 0;
    let mut cut = String::new();
    for ch in safe.chars() {
        units += ch.len_utf16();
        if units > 120 {
            break;
        }
        cut.push(ch);
    }
    let safe = if cut.is_empty() { "latch".to_owned() } else { cut };
    format!("{safe}.{ext}")
}

/// `audioStreamOf(node)`: a `MediaStreamDestination` the node's sound (LATCH's master when it's
/// falsy) is connected to, as `(source, destination)`; `None` from a host without audio, and
/// [`NO_OUTPUTS`] for a value that isn't an audio node, once the destination is made. The
/// browser's keep-alive (a constant source, so a silent output still sends frames) isn't made:
/// the recorded context has none.
pub fn audio_stream_of(net: &mut dyn Net, node: &Value) -> Result<Option<(String, String)>, String> {
    let source = if node.truthy() { audio_node(node).map(str::to_owned) } else { Some("master".to_owned()) };
    let dest = net.audio_new("MediaStreamDestination", &Value::Null);
    if dest.is_empty() {
        return Ok(None);
    }
    let Some(source) = source else { return Err(NO_OUTPUTS.into()) };
    net.audio_connect(&source, &dest, 0, 0);
    Ok(Some((source, dest)))
}

/// The stream's `release()`: the source let go of (its tracks stop with it).
pub fn release_audio(net: &mut dyn Net, audio: Option<(String, String)>) {
    if let Some((source, dest)) = audio {
        net.audio_disconnect(&source, Some(&dest));
    }
}

/// `controlsFor(s, given)`'s reads: a button's given value (`k in given`), else the latest
/// frame's; then the default unless it's of the type asked for.
pub fn typed(controls: Option<&Map>, given: Option<&Map>, k: &str) -> Value {
    match given.and_then(|g| g.get(k)) {
        Some(v) => v.clone(),
        None if given.is_some_and(|g| g.contains_key(k)) => Value::Undefined,
        None => controls.and_then(|c| c.get(k)).cloned().unwrap_or(Value::Undefined),
    }
}
pub fn typed_str(controls: Option<&Map>, given: Option<&Map>, k: &str, d: &str) -> String {
    match typed(controls, given, k) {
        Value::Str(s) => s,
        _ => d.to_owned(),
    }
}
pub fn typed_num(controls: Option<&Map>, given: Option<&Map>, k: &str, d: f64) -> f64 {
    match typed(controls, given, k) {
        Value::Num(n) => n,
        _ => d,
    }
}
pub fn typed_bool(controls: Option<&Map>, given: Option<&Map>, k: &str, d: bool) -> bool {
    match typed(controls, given, k) {
        Value::Bool(b) => b,
        _ => d,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_fill_in_the_time_and_clean_what_a_file_cant_hold() {
        let utc = TimeZone::utc();
        let t = 1_800_000_000_000.0; // 2027-01-15 08:00:00 UTC
        assert_eq!(file_name_for("", "webm", t, &utc), "latch-2027-01-15-08-00-00.webm");
        assert_eq!(file_name_for("  take {time}?<>  ", "zip", t, &utc), "take 08-00-00-.zip");
        assert_eq!(file_name_for("..a/b\u{1}c", "mp4", t, &utc), "a-b-c.mp4");
        assert_eq!(file_name_for("...", "mp4", t, &utc), "latch.mp4");
        assert_eq!(file_name_for(&"x".repeat(130), "m4a", t, &utc), format!("{}.m4a", "x".repeat(120)));
    }
}
