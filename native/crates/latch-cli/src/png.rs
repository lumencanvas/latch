//! A texture written out as a PNG (`latch_canvas::png`).

use latch_core::gfx::Pixels;

/// The file's bytes. `pixels` has its rows bottom first, as a renderer reads them; a PNG's run top
/// first.
pub fn encode(pixels: &Pixels) -> Vec<u8> {
    let row = (pixels.width as usize * 4).max(1);
    let top_first: Vec<u8> = pixels.rgba.chunks_exact(row).rev().flatten().copied().collect();
    latch_canvas::png::encode(pixels.width, pixels.height, &top_first)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_are_turned_top_first() {
        // Two rows of one pixel, bottom first: red, then green.
        let px = Pixels { width: 1, height: 2, rgba: vec![255, 0, 0, 255, 0, 255, 0, 255] };
        assert_eq!(encode(&px), latch_canvas::png::encode(1, 2, &[0, 255, 0, 255, 255, 0, 0, 255]));
    }
}
