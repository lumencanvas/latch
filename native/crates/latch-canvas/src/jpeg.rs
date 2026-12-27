//! `canvas.toDataURL('image/jpeg', quality)`: the canvas's pixels as a baseline JPEG. Chrome's
//! encoder (libjpeg-turbo) can't be matched byte for byte, nor need it be: the picture goes to a
//! model, which sees the same picture. Alpha is dropped, as a JPEG has none.

/// A `data:image/jpeg;base64,` URL of `rgba` (`width` × `height`, unpremultiplied), at `quality`
/// (0–1, as the canvas takes it); `data:,` for a side of 0 or a size the encoder refuses.
pub fn data_url(width: u32, height: u32, rgba: &[u8], quality: f64) -> String {
    let (Ok(w), Ok(h)) = (u16::try_from(width), u16::try_from(height)) else { return "data:,".into() };
    if w == 0 || h == 0 {
        return "data:,".into();
    }
    // The canvas's quality is 0–1; outside it (or not a number) Chrome uses its default, 0.92.
    let q = if (0.0..=1.0).contains(&quality) { quality } else { 0.92 };
    let mut out = Vec::new();
    let encoder = jpeg_encoder::Encoder::new(&mut out, (q * 100.0).round().clamp(1.0, 100.0) as u8);
    if encoder.encode(rgba, w, h, jpeg_encoder::ColorType::Rgba).is_err() {
        return "data:,".into();
    }
    format!("data:image/jpeg;base64,{}", latch_value::base64::encode(&out))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_jpeg_of_a_small_picture() {
        let url = super::data_url(2, 2, &[255, 0, 0, 255].repeat(4), 0.85);
        assert!(url.starts_with("data:image/jpeg;base64,/9j/"), "{url}");
        assert_eq!(super::data_url(0, 2, &[], 0.85), "data:,");
    }
}
