//! `data:` URLs, read as the Fetch standard's data: URL processor reads them: 3D Model decodes
//! one in place, and a live host's fetch does.

/// The Fetch standard's data: URL processor: the MIME type as written (not normalised) and the
/// body's bytes, or `None` (a network error).
pub fn data_url(url: &str) -> Option<(String, Vec<u8>)> {
    let parsed = url::Url::parse(url).ok()?;
    if parsed.scheme() != "data" {
        return None;
    }
    // The URL serialised without its fragment, less the scheme.
    let input = &parsed[url::Position::AfterScheme..url::Position::AfterQuery][1..];
    let (mime, body) = input.split_once(',')?;
    let mut mime = mime.trim_matches(|c: char| c.is_ascii_whitespace()).to_owned();
    let mut bytes = percent_decode(body.as_bytes());
    if let Some(semi) = mime.rfind(';')
        && mime[semi + 1..].trim_start_matches(' ').eq_ignore_ascii_case("base64")
    {
        bytes = forgiving_base64(&bytes)?;
        mime.truncate(semi);
    }
    if mime.starts_with(';') {
        mime.insert_str(0, "text/plain");
    }
    if mime.is_empty() {
        mime = "text/plain;charset=US-ASCII".into();
    }
    Some((mime, bytes))
}

/// URL percent-decoding: `%` and two hex digits is that byte; anything else stays.
fn percent_decode(input: &[u8]) -> Vec<u8> {
    let hex = |b: u8| (b as char).to_digit(16);
    let mut out = Vec::with_capacity(input.len());
    let mut i = 0;
    while i < input.len() {
        if input[i] == b'%'
            && let (Some(h), Some(l)) = (input.get(i + 1).and_then(|&b| hex(b)), input.get(i + 2).and_then(|&b| hex(b)))
        {
            out.push((h * 16 + l) as u8);
            i += 3;
        } else {
            out.push(input[i]);
            i += 1;
        }
    }
    out
}

/// Infra's forgiving-base64 decode: whitespace dropped, padding optional, anything outside the
/// alphabet (or a length that leaves one digit over) a failure.
pub(crate) fn forgiving_base64(input: &[u8]) -> Option<Vec<u8>> {
    let mut data: Vec<u8> = input.iter().copied().filter(|b| !b.is_ascii_whitespace()).collect();
    if data.len().is_multiple_of(4) {
        for _ in 0..2 {
            if data.last() == Some(&b'=') {
                data.pop();
            }
        }
    }
    if data.len() % 4 == 1 {
        return None;
    }
    let digit = |b: u8| -> Option<u32> {
        Some(match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let mut out = Vec::with_capacity(data.len() * 3 / 4);
    let (mut buffer, mut bits) = (0u32, 0);
    for &b in &data {
        buffer = (buffer << 6) | digit(b)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    Some(out)
}
