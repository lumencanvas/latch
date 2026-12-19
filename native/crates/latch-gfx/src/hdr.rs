//! three r187's `HDRLoader` (examples/jsm/loaders/HDRLoader.js, Radiance RGBE): a `.hdr` file's
//! header and its run-length scanlines, turned to half floats (`HalfFloatType`, the loader's
//! default) as `DataUtils.toHalfFloat` writes them. Rows stay in the file's order (top first);
//! the texture's `flipY` is the uploader's to apply.

/// A read HDRI: its size and RGBA half floats, `width * height * 4` of them.
#[derive(Debug, Clone, PartialEq)]
pub struct Hdr {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u16>,
}

fn read_error(msg: &str) -> String {
    format!("THREE.HDRLoader: Read Error: {msg}")
}

fn format_error(msg: &str) -> String {
    format!("THREE.HDRLoader: Bad File Format: {msg}")
}

/// `fgets`: the line from `pos` (bytes read as Latin-1, as `String.fromCharCode` does), `pos`
/// moved past its newline; `None` without a newline in the next 1152 bytes (`lineLimit` 1024,
/// read 128 at a time) or at the end.
fn fgets(buf: &[u8], pos: &mut usize) -> Option<String> {
    let start = *pos;
    if start >= buf.len() {
        return None;
    }
    let window = &buf[start..buf.len().min(start + 1152)];
    let i = window.iter().position(|&b| b == b'\n')?;
    *pos = start + i + 1;
    Some(window[..i].iter().map(|&b| char::from(b)).collect())
}

/// JS's `\s` over Latin-1.
fn is_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}')
}

/// `/^\s*FORMAT=(\S+)\s*$/`.
fn format_of(line: &str) -> Option<String> {
    let rest = line.trim_start_matches(is_space).strip_prefix("FORMAT=")?;
    let value = rest.trim_end_matches(is_space);
    (!value.is_empty() && !value.contains(is_space)).then(|| value.to_owned())
}

/// `/^\s*\-Y\s+(\d+)\s+\+X\s+(\d+)\s*$/`: height and width.
fn dimensions_of(line: &str) -> Option<(u32, u32)> {
    let mut words = line.split(is_space).filter(|w| !w.is_empty());
    let digits = |w: &str| w.bytes().all(|b| b.is_ascii_digit()).then(|| w.parse::<u64>().ok()).flatten();
    let (y, h, x, w) = (words.next()?, words.next()?, words.next()?, words.next()?);
    if y != "-Y" || x != "+X" || words.next().is_some() {
        return None;
    }
    // (parseInt of a run of digits; a size past u32 is no texture anyone can make)
    Some((u32::try_from(digits(h)?).ok()?, u32::try_from(digits(w)?).ok()?))
}

/// `RGBE_ReadHeader`: width, height and where the pixels start.
fn header(buf: &[u8]) -> Result<(u32, u32, usize), String> {
    let mut pos = 0;
    let Some(first) = fgets(buf, &mut pos) else { return Err(read_error("no header found")) };
    // /^#\?(\S+)/
    match first.strip_prefix("#?") {
        Some(rest) if rest.starts_with(|c: char| !is_space(c)) => {}
        _ => return Err(format_error("bad initial token")),
    }
    let (mut format, mut size) = (false, None);
    while let Some(line) = fgets(buf, &mut pos) {
        if line.starts_with('#') {
            continue;
        }
        if format_of(&line).is_some() {
            format = true;
        }
        if let Some(d) = dimensions_of(&line) {
            size = Some(d);
        }
        if format && size.is_some() {
            break;
        }
    }
    if !format {
        return Err(format_error("missing format specifier"));
    }
    let Some((h, w)) = size else { return Err(format_error("missing image size specifier")) };
    Ok((w, h, pos))
}

/// `RGBE_ReadPixels_RLE`: the pixels as RGBE bytes; flat (not run-length) data as it is.
fn pixels(buf: &[u8], w: u32, h: u32) -> Result<Vec<u8>, String> {
    let width = w as usize;
    if !(8..=0x7fff).contains(&width) || buf.len() < 3 || buf[0] != 2 || buf[1] != 2 || buf[2] & 0x80 != 0 {
        return Ok(buf.to_vec());
    }
    if buf.len() < 4 || width != (usize::from(buf[2]) << 8 | usize::from(buf[3])) {
        return Err(format_error("wrong scanline width"));
    }
    let mut out = vec![0u8; 4 * width * h as usize];
    let mut scanline = vec![0u8; 4 * width];
    let (mut offset, mut pos, mut left) = (0, 0, h);
    while left > 0 && pos < buf.len() {
        if pos + 4 > buf.len() {
            return Err(read_error(""));
        }
        let start = &buf[pos..pos + 4];
        pos += 4;
        if start[0] != 2 || start[1] != 2 || (usize::from(start[2]) << 8 | usize::from(start[3])) != width {
            return Err(format_error("bad rgbe scanline format"));
        }
        let mut ptr = 0;
        while ptr < 4 * width && pos < buf.len() {
            let mut count = usize::from(buf[pos]);
            pos += 1;
            let run = count > 128;
            if run {
                count -= 128;
            }
            if count == 0 || ptr + count > 4 * width {
                return Err(format_error("bad scanline data"));
            }
            if run {
                // (`buffer[pos++]` past the end reads undefined, stored as 0)
                let byte = buf.get(pos).copied().unwrap_or(0);
                pos += 1;
                scanline[ptr..ptr + count].fill(byte);
            } else {
                // (`subarray` stops at the end; `set` writes what there is)
                let end = buf.len().min(pos + count);
                scanline[ptr..ptr + (end - pos)].copy_from_slice(&buf[pos..end]);
                pos += count;
            }
            ptr += count;
        }
        for i in 0..width {
            for c in 0..4 {
                out[offset + c] = scanline[i + c * width];
            }
            offset += 4;
        }
        left -= 1;
    }
    Ok(out)
}

/// `DataUtils.toHalfFloat` (its base and shift tables: the mantissa truncated, not rounded),
/// for a value already in range.
fn to_half(v: f32) -> u16 {
    let f = v.clamp(-65504.0, 65504.0).to_bits();
    let i = (f >> 23) & 0x1ff;
    let e = (i & 0xff) as i32 - 127;
    let sign = if i & 0x100 != 0 { 0x8000 } else { 0 };
    let (base, shift) = if e < -27 {
        (0, 24)
    } else if e < -14 {
        (0x0400 >> (-e - 14), (-e - 1) as u32)
    } else if e <= 15 {
        (((e + 15) << 10) as u32, 13)
    } else if e < 128 {
        (0x7c00, 24)
    } else {
        (0x7c00, 13)
    };
    ((base | sign) + ((f & 0x007f_ffff) >> shift)) as u16
}

/// `parse(buffer)`: the HDRI, or the loader's message.
pub fn parse(buf: &[u8]) -> Result<Hdr, String> {
    let (width, height, at) = header(buf)?;
    let rgbe = pixels(&buf[at..], width, height)?;
    let one = to_half(1.0);
    let mut rgba = Vec::with_capacity(rgbe.len());
    for p in rgbe.chunks_exact(4) {
        // `Math.pow(2, e - 128) / 255`, each channel times it in doubles, stored as a float32.
        let scale = latch_value::math::pow(2.0, f64::from(p[3]) - 128.0) / 255.0;
        for &c in &p[..3] {
            rgba.push(to_half((f64::from(c) * scale).min(65504.0) as f32));
        }
        rgba.push(one);
    }
    Ok(Hdr { width, height, rgba })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(header: &str, body: &[u8]) -> Vec<u8> {
        let mut f = header.as_bytes().to_vec();
        f.extend_from_slice(body);
        f
    }

    #[test]
    fn halves_truncate_as_three_writes_them() {
        assert_eq!(to_half(1.0), 0x3c00);
        assert_eq!(to_half(0.5), 0x3800);
        assert_eq!(to_half(65504.0), 0x7bff);
        assert_eq!(to_half(0.0), 0);
        // 1 + 2^-11 lies between two halves: three keeps the lower.
        assert_eq!(to_half(1.0 + 1.0 / 2048.0), 0x3c00);
        // A subnormal half.
        assert_eq!(to_half(1.0 / 1_048_576.0), 0x0010);
    }

    #[test]
    fn flat_pixels_read_as_they_are() {
        // A 2 × 1 picture under the 8-wide threshold: no run-length coding.
        let f = file("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n", &[128, 64, 0, 129, 255, 255, 255, 128]);
        let h = parse(&f).unwrap();
        assert_eq!((h.width, h.height), (2, 1));
        // 128 × 2 / 255, 64 × 2 / 255, 0, 1; then 255 / 255 = 1 each.
        let want =
            [128.0 * 2.0 / 255.0, 64.0 * 2.0 / 255.0, 0.0, 1.0, 1.0, 1.0, 1.0, 1.0].map(|x: f64| to_half(x as f32));
        assert_eq!(h.rgba, want);
    }

    #[test]
    fn runs_and_dumps_decode_a_scanline() {
        // One 8-wide scanline: each channel a run of 8 or a dump of 8.
        let mut body = vec![2, 2, 0, 8];
        body.extend_from_slice(&[128 + 8, 10]); // r: eight 10s
        body.push(8); // g: a dump
        body.extend_from_slice(&[0, 1, 2, 3, 4, 5, 6, 7]);
        body.extend_from_slice(&[128 + 8, 0]); // b
        body.extend_from_slice(&[128 + 8, 128]); // e
        let h = parse(&file("#?RGBE\nFORMAT=32-bit_rle_rgbe\n-Y 1 +X 8\n", &body)).unwrap();
        for i in 0..8 {
            let px = &h.rgba[i * 4..i * 4 + 4];
            assert_eq!(px[0], to_half((10.0f64 / 255.0) as f32));
            assert_eq!(px[1], to_half((i as f64 / 255.0) as f32));
        }
    }

    #[test]
    fn bad_files_fail_with_the_loaders_messages() {
        assert_eq!(parse(b""), Err("THREE.HDRLoader: Read Error: no header found".into()));
        assert_eq!(parse(b"P6\n"), Err("THREE.HDRLoader: Bad File Format: bad initial token".into()));
        assert_eq!(
            parse(b"#?RADIANCE\n-Y 1 +X 1\n"),
            Err("THREE.HDRLoader: Bad File Format: missing format specifier".into())
        );
        assert_eq!(
            parse(b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n"),
            Err("THREE.HDRLoader: Bad File Format: missing image size specifier".into())
        );
        let f = file("#?RGBE\nFORMAT=x\n-Y 1 +X 8\n", &[2, 2, 0, 9]);
        assert_eq!(parse(&f), Err("THREE.HDRLoader: Bad File Format: wrong scanline width".into()));
    }
}
