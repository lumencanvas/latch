//! A WAV reader: what a host without a browser's decoder hands nodes for `decodeAudioData`, and
//! the recordings' decoder (tests/helpers/fakeDecode.ts), written to match it number for number.
//! It reads PCM WAV (8, 16, 24 and 32-bit integers, 32 and 64-bit floats, plain or extensible)
//! and resamples to the rate asked for linearly, where a browser uses its own resampler.

use crate::net::DecodedAudio;

/// What a browser rejects a file it can't read with (an `EncodingError`).
pub const UNDECODABLE: &str = "Unable to decode audio data";

/// FNV-1a over the bytes, as the decode call logs them.
pub fn fnv(bytes: &[u8]) -> u32 {
    bytes.iter().fold(0x811c_9dc5u32, |h, &b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193))
}

fn u16_at(b: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([b[at], b[at + 1]])
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

/// The file's audio at `rate`, or [`UNDECODABLE`].
pub fn decode(bytes: &[u8], rate: f64) -> Result<DecodedAudio, String> {
    let fail = || UNDECODABLE.to_owned();
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(fail());
    }
    let (mut format, mut channels, mut src_rate, mut block, mut bits) = (None, 0usize, 0u32, 0usize, 0usize);
    let mut data = None;
    let mut at = 12usize;
    while at + 8 <= bytes.len() {
        let id = &bytes[at..at + 4];
        let size = u32_at(bytes, at + 4) as usize;
        let body = at + 8;
        if id == b"fmt " {
            if size < 16 || body + 16 > bytes.len() {
                return Err(fail());
            }
            let mut tag = u16_at(bytes, body);
            channels = usize::from(u16_at(bytes, body + 2));
            src_rate = u32_at(bytes, body + 4);
            block = usize::from(u16_at(bytes, body + 12));
            bits = usize::from(u16_at(bytes, body + 14));
            // WAVE_FORMAT_EXTENSIBLE: the format is the sub-format GUID's first two bytes.
            if tag == 0xfffe {
                if size < 40 || body + 40 > bytes.len() {
                    return Err(fail());
                }
                tag = u16_at(bytes, body + 24);
            }
            format = Some(tag);
        } else if id == b"data" {
            // A file cut short (or streamed, its size unknown) has what it has.
            data = Some((body, size.min(bytes.len() - body)));
            break;
        }
        at = body + size + (size & 1);
    }
    let (Some(format), Some((start, len))) = (format, data) else { return Err(fail()) };
    if channels < 1 || src_rate < 1 || block < 1 {
        return Err(fail());
    }
    // JS's `bits / 8`: a width that isn't whole is no format it knows.
    let width = if bits % 8 == 0 { bits / 8 } else { 0 };
    let known = match format {
        1 => (1..=4).contains(&width),
        3 => width == 4 || width == 8,
        _ => false,
    };
    if !known || block < width * channels {
        return Err(fail());
    }
    let frames = len / block;
    if frames < 1 {
        return Err(fail());
    }
    let read = |p: usize| -> f64 {
        let b = &bytes[p..];
        match (format, width) {
            (3, 4) => f64::from(f32::from_le_bytes([b[0], b[1], b[2], b[3]])),
            (3, _) => f64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]),
            (_, 1) => (f64::from(b[0]) - 128.0) / 128.0,
            (_, 2) => f64::from(i16::from_le_bytes([b[0], b[1]])) / 32768.0,
            (_, 3) => f64::from(i32::from_le_bytes([0, b[0], b[1], b[2]]) >> 8) / 8_388_608.0,
            _ => f64::from(i32::from_le_bytes([b[0], b[1], b[2], b[3]])) / 2_147_483_648.0,
        }
    };
    let src: Vec<Vec<f32>> =
        (0..channels).map(|c| (0..frames).map(|i| read(start + i * block + c * width) as f32).collect()).collect();
    let src_rate = f64::from(src_rate);
    if src_rate == rate {
        return Ok(DecodedAudio { sample_rate: rate, channels: src });
    }
    let n = ((frames as f64 * rate) / src_rate).round().max(1.0) as usize;
    let channels = src
        .iter()
        .map(|x| {
            (0..n)
                .map(|i| {
                    let pos = (i as f64 * src_rate) / rate;
                    let j = pos.floor();
                    let a = f64::from(x[(j as usize).min(frames - 1)]);
                    let b = f64::from(x[(j as usize + 1).min(frames - 1)]);
                    (a + (b - a) * (pos - j)) as f32
                })
                .collect()
        })
        .collect();
    Ok(DecodedAudio { sample_rate: rate, channels })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(format: u16, bits: u16, channels: u16, rate: u32, data: &[u8]) -> Vec<u8> {
        let block = bits / 8 * channels;
        let mut out = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
        out.extend(16u32.to_le_bytes());
        out.extend(format.to_le_bytes());
        out.extend(channels.to_le_bytes());
        out.extend(rate.to_le_bytes());
        out.extend((rate * u32::from(block)).to_le_bytes());
        out.extend(block.to_le_bytes());
        out.extend(bits.to_le_bytes());
        out.extend(b"data");
        out.extend((data.len() as u32).to_le_bytes());
        out.extend(data);
        out
    }

    #[test]
    fn reads_and_resamples() {
        let pcm: Vec<u8> = [0i16, 16384, -32768, 32767].iter().flat_map(|v| v.to_le_bytes()).collect();
        let a = decode(&wav(1, 16, 1, 4, &pcm), 4.0).unwrap();
        assert_eq!(a.channels, vec![vec![0.0, 0.5, -1.0, 32767.0 / 32768.0]]);
        // Twice the rate: every other sample is halfway.
        let b = decode(&wav(1, 16, 1, 4, &pcm), 8.0).unwrap();
        assert_eq!(b.channels[0][..4], [0.0, 0.25, 0.5, -0.25]);
        assert_eq!(b.channels[0].len(), 8);
        // Stereo 8-bit, and a cut-short data chunk.
        let c = decode(&wav(1, 8, 2, 4, &[128, 0, 255, 64, 7]), 4.0).unwrap();
        assert_eq!(c.channels, vec![vec![0.0, 127.0 / 128.0], vec![-1.0, -0.5]]);
    }

    #[test]
    fn what_it_cannot_read_says_so() {
        for bad in
            [&b"RIFF"[..], &wav(2, 16, 1, 4, &[0, 0])[..], &wav(1, 12, 1, 4, &[0, 0])[..], &wav(1, 16, 1, 4, &[])[..]]
        {
            assert_eq!(decode(bad, 4.0).unwrap_err(), UNDECODABLE);
        }
        assert_eq!(fnv(b""), 0x811c_9dc5);
        assert_eq!(fnv(b"a"), 0xe40c_292c);
    }
}
