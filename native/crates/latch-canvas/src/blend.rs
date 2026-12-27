//! The non-separable blend modes (`hue`, `saturation`, `color`, `luminosity`; Compositing and
//! Blending Level 1), composited here rather than by tiny-skia: tiny-skia 0.11's `clip_color` tests
//! the largest channel where Skia tests the smallest, so a colour whose luminosity pushes a channel
//! below 0 is cut off at 0 instead of being pulled back toward its luminosity (measured against
//! Chrome, which agrees with the spec to a level). The formulas are Skia's (its raster pipeline,
//! which Chrome's GPU shaders match), on premultiplied colours.

use tiny_skia::{BlendMode, Pixmap, PremultipliedColorU8};

/// Whether tiny-skia's own compositing would get `mode` wrong.
pub fn non_separable(mode: BlendMode) -> bool {
    matches!(mode, BlendMode::Hue | BlendMode::Saturation | BlendMode::Color | BlendMode::Luminosity)
}

type Rgb = [f32; 3];

fn sat(c: Rgb) -> f32 {
    c[0].max(c[1]).max(c[2]) - c[0].min(c[1]).min(c[2])
}

fn lum(c: Rgb) -> f32 {
    0.30 * c[0] + 0.59 * c[1] + 0.11 * c[2]
}

/// The smallest channel to 0, the largest to `s`, the middle in proportion.
fn set_sat(c: Rgb, s: f32) -> Rgb {
    let (mn, mx) = (c[0].min(c[1]).min(c[2]), c[0].max(c[1]).max(c[2]));
    let range = mx - mn;
    c.map(|v| if range == 0.0 { 0.0 } else { (v - mn) * s / range })
}

fn set_lum(c: Rgb, l: f32) -> Rgb {
    let d = l - lum(c);
    c.map(|v| v + d)
}

/// Pulls a colour back into 0..=`a` toward its luminosity.
fn clip_color(c: Rgb, a: f32) -> Rgb {
    let (mn, mx, l) = (c[0].min(c[1]).min(c[2]), c[0].max(c[1]).max(c[2]), lum(c));
    c.map(|mut v| {
        if mn < 0.0 && l - mn != 0.0 {
            v = l + (v - l) * l / (l - mn);
        }
        if mx > a && mx - l != 0.0 {
            v = l + (v - l) * (a - l) / (mx - l);
        }
        v.max(0.0)
    })
}

/// `src`, its first pixel at `at`, over `dst` in `mode`, its alpha times `opacity`.
pub fn composite(dst: &mut Pixmap, src: &Pixmap, at: (i32, i32), opacity: f32, mode: BlendMode) {
    let f = |v: u8| f32::from(v) / 255.0;
    let byte = |v: f32| (v * 255.0).round().clamp(0.0, 255.0) as u8;
    let (w, h) = (dst.width() as i32, dst.height() as i32);
    let px = dst.pixels_mut();
    for (i, s) in src.pixels().iter().enumerate() {
        let (x, y) = (at.0 + (i as u32 % src.width()) as i32, at.1 + (i as u32 / src.width()) as i32);
        if x < 0 || y < 0 || x >= w || y >= h {
            continue;
        }
        let d = &mut px[(y * w + x) as usize];
        let (sc, sa) = ([f(s.red()), f(s.green()), f(s.blue())].map(|v| v * opacity), f(s.alpha()) * opacity);
        let (dc, da) = ([f(d.red()), f(d.green()), f(d.blue())], f(d.alpha()));
        if sa == 0.0 {
            continue;
        }
        let mixed = match mode {
            BlendMode::Hue => set_lum(set_sat(sc.map(|v| v * sa), sat(dc) * sa), lum(dc) * sa),
            BlendMode::Saturation => set_lum(set_sat(dc.map(|v| v * sa), sat(sc) * da), lum(dc) * sa),
            BlendMode::Color => set_lum(sc.map(|v| v * da), lum(dc) * sa),
            _ => set_lum(dc.map(|v| v * sa), lum(sc) * da),
        };
        let mixed = clip_color(mixed, sa * da);
        let out: Rgb = std::array::from_fn(|i| sc[i] * (1.0 - da) + dc[i] * (1.0 - sa) + mixed[i]);
        let a = byte(sa + da - sa * da);
        let [r, g, b] = out.map(|v| byte(v).min(a));
        *d = PremultipliedColorU8::from_rgba(r, g, b, a).unwrap_or(*d);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hue_pulls_a_channel_below_zero_back_as_the_spec_does() {
        // Gold at 75% over opaque magenta: the spec gives (0.653, 0.316, 0.25), 166.6 80.6 63.8;
        // Chrome stores 167 80 64 (its GPU's half floats truncate, as with colours: within 1).
        let mut dst = Pixmap::new(1, 1).unwrap();
        dst.fill(tiny_skia::Color::from_rgba8(255, 0, 255, 255));
        let mut src = Pixmap::new(1, 1).unwrap();
        src.fill(tiny_skia::Color::from_rgba8(255, 200, 0, 191));
        composite(&mut dst, &src, (0, 0), 1.0, BlendMode::Hue);
        let p = dst.pixel(0, 0).unwrap();
        assert_eq!((p.red(), p.green(), p.blue(), p.alpha()), (167, 81, 64, 255));
    }
}
