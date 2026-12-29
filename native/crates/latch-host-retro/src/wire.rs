//! What the helper and the host say over the helper's pipes: each message a tag byte, its length
//! (u32, little-endian) and its body.

use std::io::{self, Read, Write};

/// From the helper (its stdout).
#[derive(Debug, Clone, PartialEq)]
pub enum Up {
    /// The game runs: its frame rate, its sound's rate.
    Started { fps: f64, sample_rate: f64 },
    /// A picture, RGBA rows top first.
    Frame { width: u32, height: u32, rgba: Vec<u8> },
    /// Sound, interleaved stereo at the started rate.
    Sound(Vec<i16>),
    /// It couldn't start, or stopped: why.
    Failed(String),
}

/// To the helper (its stdin). Its stdin closing ends it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Down {
    /// `simulateInput(seat, index, value)`: a button (0–15) as 0 or 1, a half-axis (16–23) up to
    /// `0x7fff`.
    Input {
        seat: u8,
        index: u8,
        value: i16,
    },
    Reset,
}

fn put(w: &mut impl Write, tag: u8, body: &[u8]) -> io::Result<()> {
    w.write_all(&[tag])?;
    w.write_all(&(body.len() as u32).to_le_bytes())?;
    w.write_all(body)
}

fn take(r: &mut impl Read) -> io::Result<(u8, Vec<u8>)> {
    let mut head = [0u8; 5];
    r.read_exact(&mut head)?;
    let len = u32::from_le_bytes([head[1], head[2], head[3], head[4]]) as usize;
    let mut body = vec![0u8; len];
    r.read_exact(&mut body)?;
    Ok((head[0], body))
}

fn bad() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "a malformed message")
}

impl Up {
    pub fn write(&self, w: &mut impl Write) -> io::Result<()> {
        match self {
            Up::Started { fps, sample_rate } => {
                let mut b = fps.to_le_bytes().to_vec();
                b.extend_from_slice(&sample_rate.to_le_bytes());
                put(w, 1, &b)
            }
            Up::Frame { width, height, rgba } => {
                let mut b = Vec::with_capacity(8 + rgba.len());
                b.extend_from_slice(&width.to_le_bytes());
                b.extend_from_slice(&height.to_le_bytes());
                b.extend_from_slice(rgba);
                put(w, 2, &b)
            }
            Up::Sound(s) => {
                let b: Vec<u8> = s.iter().flat_map(|v| v.to_le_bytes()).collect();
                put(w, 3, &b)
            }
            Up::Failed(m) => put(w, 4, m.as_bytes()),
        }
    }

    pub fn read(r: &mut impl Read) -> io::Result<Up> {
        let (tag, b) = take(r)?;
        let f64_at = |i: usize| b.get(i..i + 8).map(|s| f64::from_le_bytes(s.try_into().expect("8 bytes")));
        let u32_at = |i: usize| b.get(i..i + 4).map(|s| u32::from_le_bytes(s.try_into().expect("4 bytes")));
        Ok(match tag {
            1 => Up::Started { fps: f64_at(0).ok_or_else(bad)?, sample_rate: f64_at(8).ok_or_else(bad)? },
            2 => {
                let (width, height) = (u32_at(0).ok_or_else(bad)?, u32_at(4).ok_or_else(bad)?);
                if b.len() != 8 + width as usize * height as usize * 4 {
                    return Err(bad());
                }
                Up::Frame { width, height, rgba: b[8..].to_vec() }
            }
            3 => Up::Sound(b.chunks_exact(2).map(|p| i16::from_le_bytes([p[0], p[1]])).collect()),
            4 => Up::Failed(String::from_utf8_lossy(&b).into_owned()),
            _ => return Err(bad()),
        })
    }
}

impl Down {
    pub fn write(&self, w: &mut impl Write) -> io::Result<()> {
        match *self {
            Down::Input { seat, index, value } => {
                let v = value.to_le_bytes();
                put(w, 1, &[seat, index, v[0], v[1]])
            }
            Down::Reset => put(w, 2, &[]),
        }
    }

    pub fn read(r: &mut impl Read) -> io::Result<Down> {
        let (tag, b) = take(r)?;
        Ok(match (tag, b.as_slice()) {
            (1, [seat, index, a, c]) => Down::Input { seat: *seat, index: *index, value: i16::from_le_bytes([*a, *c]) },
            (2, []) => Down::Reset,
            _ => return Err(bad()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_go_through_whole() {
        let ups = [
            Up::Started { fps: 60.0988, sample_rate: 48000.0 },
            Up::Frame { width: 2, height: 1, rgba: vec![1, 2, 3, 255, 4, 5, 6, 255] },
            Up::Sound(vec![-32768, 0, 32767, 5]),
            Up::Failed("no core".into()),
        ];
        let mut buf = Vec::new();
        for u in &ups {
            u.write(&mut buf).expect("written");
        }
        let mut r = buf.as_slice();
        for u in &ups {
            assert_eq!(&Up::read(&mut r).expect("read"), u);
        }
        let downs = [
            Down::Input { seat: 1, index: 8, value: 1 },
            Down::Input { seat: 0, index: 16, value: 0x7fff },
            Down::Reset,
        ];
        let mut buf = Vec::new();
        for d in &downs {
            d.write(&mut buf).expect("written");
        }
        let mut r = buf.as_slice();
        for d in &downs {
            assert_eq!(&Down::read(&mut r).expect("read"), d);
        }
        // A frame whose pixels don't fill its size is refused.
        let mut buf = Vec::new();
        put(&mut buf, 2, &[2, 0, 0, 0, 2, 0, 0, 0, 1]).expect("written");
        assert!(Up::read(&mut buf.as_slice()).is_err());
    }
}
