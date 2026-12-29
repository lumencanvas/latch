//! LATCH's icon on its windows. A Mac shows the app's own in the Dock, and gives a window none.

use winit::window::{Icon, WindowAttributes};

/// As `build.rs` puts it in `latch.exe`: a taskbar shows the window's own first.
const ICO: &[u8] = include_bytes!("../../../../public/icon.ico");

pub fn on(attrs: WindowAttributes) -> WindowAttributes {
    let icon = picture(ICO).and_then(|(pixels, side)| Icon::from_rgba(pixels, side, side).ok());
    #[cfg(windows)]
    let attrs = winit::platform::windows::WindowAttributesExtWindows::with_taskbar_icon(attrs, icon.clone());
    attrs.with_window_icon(icon)
}

/// The first picture of an `.ico` (LATCH's: 48 pixels a side) as RGBA, top row first. It's kept as a
/// bitmap without its file's header: BGRA from the bottom row up, after 40 bytes about it.
fn picture(ico: &[u8]) -> Option<(Vec<u8>, u32)> {
    let side = usize::from(*ico.get(6)?);
    let at = u32::from_le_bytes(ico.get(18..22)?.try_into().ok()?) as usize + 40;
    let rows = ico.get(at..at + side * side * 4)?.chunks(side * 4).rev();
    let pixels = rows.flat_map(|row| row.chunks(4)).flat_map(|p| [p[2], p[1], p[0], p[3]]).collect();
    Some((pixels, side as u32))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn latchs_icon_is_read() {
        let (pixels, side) = picture(ICO).unwrap();
        assert_eq!((side, pixels.len()), (48, 48 * 48 * 4));
        let at = |x: usize, y: usize| &pixels[(y * 48 + x) * 4..][..4];
        assert_eq!(at(0, 0)[3], 0, "clear around it");
        assert_eq!(at(12, 8), [0xf5, 0xf2, 0xeb, 0xff], "a corner mark");
        assert_eq!(at(18, 28), [0xb2, 0x4a, 0x2f, 0x54], "the edge of its red, below the middle");
    }
}
