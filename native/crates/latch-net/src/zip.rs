//! fflate's `unzipSync`, as the app reads a zip (a Live2D model's folder, Frames to Video's frames).

/// A little-endian read past the end reads zeros, as JavaScript's `undefined | 0` does.
fn b2(d: &[u8], at: i64) -> u64 {
    let byte = |i: i64| usize::try_from(i).ok().and_then(|i| d.get(i)).map_or(0, |b| u64::from(*b));
    byte(at) | (byte(at + 1) << 8)
}

fn b4(d: &[u8], at: i64) -> u64 {
    b2(d, at) | (b2(d, at + 2) << 16)
}

fn b8(d: &[u8], at: i64) -> u64 {
    b4(d, at) + b4(d, at + 4) * 4_294_967_296
}

pub const BAD_ZIP: &str = "invalid zip data";

/// `subarray(start, end)` clamped to the bytes.
fn slice(d: &[u8], start: u64, end: u64) -> &[u8] {
    let len = d.len() as u64;
    let s = start.min(len) as usize;
    let e = end.min(len).max(start.min(len)) as usize;
    &d[s..e]
}

/// fflate's `strFromU8(bytes, latin1)`.
fn name_of(bytes: &[u8], latin1: bool) -> String {
    if latin1 { bytes.iter().map(|b| char::from(*b)).collect() } else { latch_value::jsstr::text_decode(bytes) }
}

/// Whether a key is an array index, which a JavaScript object lists first, in order.
fn index_key(k: &str) -> Option<u32> {
    let n: u32 = k.parse().ok()?;
    (n != u32::MAX && n.to_string() == k).then_some(n)
}

/// `files[name] = bytes` on a JavaScript object: set again in place; indices first.
pub(crate) fn put(files: &mut Vec<(String, Vec<u8>)>, name: String, bytes: Vec<u8>) {
    if let Some(e) = files.iter_mut().find(|(k, _)| *k == name) {
        e.1 = bytes;
        return;
    }
    match index_key(&name) {
        Some(n) => {
            let at = files.iter().position(|(k, _)| index_key(k).is_none_or(|m| m > n)).unwrap_or(files.len());
            files.insert(at, (name, bytes));
        }
        None => files.push((name, bytes)),
    }
}

/// fflate's `unzipSync(bytes, { filter })`: each file `filter` keeps (given its name and its size
/// unpacked; an `Err` is what it threw), in the order a JavaScript object lists them, or the
/// message fflate threw.
pub fn unzip_sync(
    d: &[u8],
    filter: &mut dyn FnMut(&str, u64) -> Result<bool, String>,
) -> Result<Vec<(String, Vec<u8>)>, String> {
    let len = d.len() as i64;
    let mut e = len - 22;
    while b4(d, e) != 0x0605_4b50 {
        if e == 0 || len - e > 65558 {
            return Err(BAD_ZIP.into());
        }
        e -= 1;
    }
    let mut files = Vec::new();
    let mut c = b2(d, e + 8);
    if c == 0 {
        return Ok(files);
    }
    let mut o = b4(d, e + 16);
    let mut z = b4(d, e - 20) == 0x0706_4b50;
    if z {
        let ze = b4(d, e - 12) as i64;
        z = b4(d, ze) == 0x0606_4b50;
        if z {
            c = b4(d, ze + 32);
            o = b4(d, ze + 48);
        }
    }
    for _ in 0..c {
        let b = o as i64;
        let fnl = b2(d, b + 28);
        let efl = b2(d, b + 30);
        let name = name_of(slice(d, b as u64 + 46, b as u64 + 46 + fnl), b2(d, b + 8) & 2048 == 0);
        let es = b + 46 + fnl as i64;
        let (mut sc, mut su, mut off) = (b4(d, b + 20), b4(d, b + 24), b4(d, b + 42));
        let (nsc, nsu, noff) = (sc == 0xFFFF_FFFF, su == 0xFFFF_FFFF, off == 0xFFFF_FFFF);
        if z && (nsc || nsu || noff) {
            let end = es + efl as i64;
            let mut x = es;
            let mut found = false;
            while x + 4 < end {
                if b2(d, x) == 1 {
                    let (u, s) = (u64::from(nsu), u64::from(nsc));
                    if nsc {
                        sc = b8(d, x + 4 + 8 * u as i64);
                    }
                    if nsu {
                        su = b8(d, x + 4);
                    }
                    if noff {
                        off = b8(d, x + 4 + 8 * (u + s) as i64);
                    }
                    found = true;
                    break;
                }
                x += 4 + b2(d, x + 2) as i64;
            }
            if !found {
                return Err(BAD_ZIP.into());
            }
        }
        let compression = b2(d, b + 10);
        o = (es + efl as i64 + b2(d, b + 32) as i64) as u64;
        let at = off as i64;
        let start = (at + 30 + b2(d, at + 26) as i64 + b2(d, at + 28) as i64) as u64;
        if !filter(&name, su)? {
            continue;
        }
        let data = slice(d, start, start + sc);
        let bytes = match compression {
            0 => data.to_vec(),
            8 => {
                // Into a buffer of the size the header gives: what inflates is what's kept.
                miniz_oxide::inflate::decompress_to_vec_with_limit(data, su as usize)
                    .map_err(|_| "unexpected EOF".to_owned())?
            }
            n => return Err(format!("unknown compression type {n}")),
        };
        put(&mut files, name, bytes);
    }
    Ok(files)
}
