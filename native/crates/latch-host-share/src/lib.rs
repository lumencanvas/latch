//! Pictures shared with other programs on this computer, as Resolume, MadMapper, OBS and
//! TouchDesigner share them: Syphon on a Mac ([`syphon`]), Spout on Windows (`spout.rs`). Written from the two
//! projects' sources (both BSD licensed), so LATCH carries neither's library.
//!
//! Pictures go in and out as RGBA, the top row first.

#[cfg(target_os = "macos")]
mod syphon;
#[cfg(target_os = "macos")]
use syphon as system;

#[cfg(windows)]
mod spout;
#[cfg(windows)]
use spout as system;

#[cfg(not(any(target_os = "macos", windows)))]
mod none;
#[cfg(not(any(target_os = "macos", windows)))]
use none as system;

pub use system::{NAME, Receiver, Sender, pump, sources};

/// A picture another program (or this one) shares.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    /// What the system knows it by. A program started again has another.
    pub id: String,
    pub name: String,
    /// The program's.
    pub app: String,
}

/// A picture that arrived.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Picture {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// Copies `width` × `height` pixels of 4 bytes with red and blue swapped (RGBA and BGRA are each
/// other's), between buffers whose rows are `from_row` and `to_row` bytes, upside down if `flip`.
#[cfg_attr(not(any(target_os = "macos", windows)), allow(dead_code))]
fn swap_copy(from: &[u8], from_row: usize, to: &mut [u8], to_row: usize, width: usize, height: usize, flip: bool) {
    for y in 0..height {
        let line = if flip { height - 1 - y } else { y };
        let src = &from[line * from_row..][..width * 4];
        let dst = &mut to[y * to_row..][..width * 4];
        for (d, s) in dst.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
            d.copy_from_slice(&[s[2], s[1], s[0], s[3]]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::swap_copy;

    #[test]
    fn a_copy_swaps_red_and_blue_and_minds_the_rows() {
        let from = [1, 2, 3, 4, 0, 0, 5, 6, 7, 8, 0, 0];
        let mut to = [9; 10];
        swap_copy(&from, 6, &mut to, 5, 1, 2, true);
        assert_eq!(to, [7, 6, 5, 8, 9, 3, 2, 1, 4, 9]);
    }
}
