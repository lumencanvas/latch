//! `latch share`: Syphon and Spout for the desktop editor, whose page can reach neither. The app
//! (`src/main/share.ts`) starts it when a node first needs it, and it ends when the app stops
//! reading or writing.
//!
//! Each side sends messages: two little-endian u32s, the lengths of what follows, then JSON, then a
//! picture's pixels (RGBA, the top row first) or nothing. Every request gets one answer, in turn:
//!
//! ```text
//! {"do":"list"}                                                    {"sources":["Arena: Composition"]}
//! {"do":"share","node":"a","name":"LATCH","flip":false,
//!  "width":1920,"height":1080} + pixels, or no size and none       {"looking":true}
//! {"do":"receive","node":"b","source":"","flip":false}             {"here":true,"width":…,"height":…} + pixels
//! {"do":"drop","node":"a"}                                         {}
//! ```
//!
//! An answer with `error` says why it couldn't.

use latch_core::host::{Frame, ShareHost};
use serde_json::{Value, json};
use std::io::{Read, Write};
use std::sync::mpsc::{RecvTimeoutError, sync_channel};
use std::time::Duration;

/// The longest JSON and picture taken (8K).
const MOST_TEXT: usize = 1 << 16;
const MOST_PIXELS: usize = 7680 * 4320 * 4;

/// The next message, or None at the input's end.
fn read(input: &mut impl Read) -> Option<(Value, Vec<u8>)> {
    let mut lengths = [0; 8];
    input.read_exact(&mut lengths).ok()?;
    let n = |i: usize| u32::from_le_bytes([lengths[i], lengths[i + 1], lengths[i + 2], lengths[i + 3]]) as usize;
    if n(0) > MOST_TEXT || n(4) > MOST_PIXELS {
        return None;
    }
    let (mut text, mut pixels) = (vec![0; n(0)], vec![0; n(4)]);
    input.read_exact(&mut text).ok()?;
    input.read_exact(&mut pixels).ok()?;
    Some((serde_json::from_slice(&text).ok()?, pixels))
}

fn write(out: &mut impl Write, text: &Value, pixels: &[u8]) -> std::io::Result<()> {
    let text = text.to_string();
    out.write_all(&(text.len() as u32).to_le_bytes())?;
    out.write_all(&(pixels.len() as u32).to_le_bytes())?;
    out.write_all(text.as_bytes())?;
    out.write_all(pixels)?;
    out.flush()
}

fn answer(host: &mut dyn ShareHost, ask: &Value, pixels: Vec<u8>) -> Result<(Value, Option<Frame>), String> {
    let text = |k: &str| ask[k].as_str().unwrap_or_default();
    let flip = ask["flip"] == true;
    match text("do") {
        "list" => Ok((json!({ "sources": host.sources() }), None)),
        "share" => {
            let looking = host.share(text("node"), text("name"))?;
            let size = |k: &str| ask[k].as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0);
            let (width, height) = (size("width"), size("height"));
            if !pixels.is_empty() && pixels.len() as u64 == u64::from(width) * u64::from(height) * 4 {
                host.picture(text("node"), Frame { width, height, rgba: pixels.into() }, flip);
            }
            Ok((json!({ "looking": looking }), None))
        }
        "receive" => {
            let now = host.receive(text("node"), text("source"), flip)?;
            let size = now.fresh.as_ref().map(|f| (f.width, f.height));
            Ok((json!({ "here": now.here, "width": size.map(|s| s.0), "height": size.map(|s| s.1) }), now.fresh))
        }
        "drop" => {
            host.let_go(text("node"));
            Ok((json!({}), None))
        }
        other => Err(format!("share: nothing called {other:?}")),
    }
}

/// Serves until `input` ends or nobody reads `out`. On the main thread, where a Mac says what other
/// programs share.
pub fn serve(mut input: impl Read + Send + 'static, out: &mut impl Write) -> Result<(), String> {
    let mut host = latch_host_share::Shares::new().ok_or(latch_core::net::NO_SHARING)?;
    let (asks, asked) = sync_channel(1);
    std::thread::spawn(move || {
        while let Some(message) = read(&mut input) {
            if asks.send(message).is_err() {
                return;
            }
        }
    });
    loop {
        host.pump();
        let (ask, pixels) = match asked.recv_timeout(Duration::from_millis(5)) {
            Ok(message) => message,
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
        };
        let (said, picture) = answer(&mut host, &ask, pixels).unwrap_or_else(|e| (json!({ "error": e }), None));
        if write(out, &said, picture.as_ref().map_or(&[], |f| &f.rgba)).is_err() {
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_goes_there_and_back_and_one_too_long_ends_it() {
        let mut bytes = Vec::new();
        write(&mut bytes, &json!({ "do": "list" }), &[1, 2, 3]).unwrap();
        assert_eq!(read(&mut bytes.as_slice()), Some((json!({ "do": "list" }), vec![1, 2, 3])));
        assert_eq!(read(&mut &bytes[..10]), None);
        assert_eq!(read(&mut [255_u8; 64].as_slice()), None);
    }
}
