//! A host's 2D canvases: what a renderer keeps for the overlay nodes' canvas calls
//! (`latch_core::gfx::Gfx::canvas_new` and the rest), without the GPU. Each canvas is a
//! [`Surface`] with its owner (the node it was made for) and, once uploaded, its texture, which the
//! host names and uploads. The system's fonts are loaded once, when a canvas first draws or
//! measures (about a quarter of a second).
//!
//! A `drawImage` source naming another canvas's texture draws that canvas as it stands: one overlay
//! chained into another has a canvas as its texture's `image`, which `drawableOf`
//! (`registry/visual/overlayCanvas.ts`) draws directly. Any other source is the host's to read
//! back ([`Images`]), as a render target is.

use crate::{Fonts, Image, Images, Surface};
use latch_core::canvas::{CanvasId, Op};
use latch_core::gfx::texture_name;
use latch_value::Value;
use std::collections::HashMap;

/// The canvases, by id.
#[derive(Default)]
pub struct Canvases {
    canvases: HashMap<CanvasId, Canvas>,
    made: u64,
    /// The faces text is set in: the system's, loaded on first use, unless given.
    fonts: Option<Fonts>,
}

struct Canvas {
    owner: String,
    surface: Surface,
    texture: Option<Value>,
}

impl Canvases {
    /// Canvases setting text in `fonts` rather than the system's.
    pub fn with_fonts(fonts: Fonts) -> Canvases {
        Canvases { fonts: Some(fonts), ..Canvases::default() }
    }

    /// A new canvas for `owner`: 300 × 150 and blank, as `document.createElement('canvas')` is.
    pub fn create(&mut self, owner: &str) -> CanvasId {
        self.made += 1;
        let id = CanvasId(self.made);
        self.canvases.insert(id, Canvas { owner: owner.to_owned(), surface: Surface::new(300, 150), texture: None });
        id
    }

    /// Draws `ops` on canvas `id`, in order; `host` reads back the sources that aren't canvases.
    pub fn draw(&mut self, id: CanvasId, ops: &[Op], host: &mut dyn Images) {
        // Out of the map while it draws, so the others can be read. A canvas drawing its own
        // texture (no node does) gets what the host has of it: its last upload.
        let Some(mut c) = self.canvases.remove(&id) else { return };
        let fonts = self.fonts.get_or_insert_with(Fonts::system);
        let mut sources = Sources { canvases: &self.canvases, host };
        for op in ops {
            c.surface.apply(op, &mut sources, fonts);
        }
        self.canvases.insert(id, c);
    }

    /// `measureText(text).width` on canvas `id` as it stands; 0 for a canvas not here.
    pub fn measure(&mut self, id: CanvasId, text: &str) -> f64 {
        let fonts = self.fonts.get_or_insert_with(Fonts::system);
        self.canvases.get(&id).map_or(0.0, |c| c.surface.measure(text, fonts).width)
    }

    /// The node canvas `id` was made for.
    pub fn owner(&self, id: CanvasId) -> Option<&str> {
        self.canvases.get(&id).map(|c| c.owner.as_str())
    }

    /// Canvas `id`'s texture, once the host has given it one.
    pub fn texture(&self, id: CanvasId) -> Option<&Value> {
        self.canvases.get(&id)?.texture.as_ref()
    }

    /// Gives canvas `id` its texture, at its first upload.
    pub fn set_texture(&mut self, id: CanvasId, texture: Value) {
        if let Some(c) = self.canvases.get_mut(&id) {
            c.texture = Some(texture);
        }
    }

    /// Canvas `id`'s picture as an upload reads it: unpremultiplied RGBA, rows top first.
    pub fn picture(&self, id: CanvasId) -> Option<Image> {
        self.canvases.get(&id).map(|c| picture(&c.surface))
    }

    /// `getImageData` of `rect` (`[x, y, w, h]`, both sides positive) on canvas `id` as it stands:
    /// unpremultiplied RGBA, rows top first, transparent black where the rectangle leaves the canvas.
    pub fn read(&self, id: CanvasId, rect: [i64; 4]) -> Option<Vec<u8>> {
        let p = picture(&self.canvases.get(&id)?.surface);
        let [x0, y0, w, h] = rect;
        let mut out = vec![0u8; (w * h * 4) as usize];
        let (pw, ph) = (i64::from(p.width), i64::from(p.height));
        for row in 0..h {
            let y = y0 + row;
            if !(0..ph).contains(&y) {
                continue;
            }
            // The columns of this row inside the canvas.
            let (from, to) = (x0.max(0), (x0 + w).min(pw));
            if from >= to {
                continue;
            }
            let src = ((y * pw + from) * 4) as usize;
            let dst = ((row * w + from - x0) * 4) as usize;
            let n = ((to - from) * 4) as usize;
            out[dst..dst + n].copy_from_slice(&p.rgba[src..src + n]);
        }
        Some(out)
    }

    /// Frees canvas `id`; its texture, for the host to free.
    pub fn free(&mut self, id: CanvasId) -> Option<Value> {
        self.canvases.remove(&id)?.texture
    }
}

fn picture(s: &Surface) -> Image {
    let (width, height) = s.size();
    Image { width, height, rgba: s.rgba() }
}

/// A canvas's sources: the other canvases, by their textures, then the host's.
struct Sources<'a> {
    canvases: &'a HashMap<CanvasId, Canvas>,
    host: &'a mut dyn Images,
}

impl Images for Sources<'_> {
    fn image(&mut self, source: &Value) -> Option<Image> {
        let name = texture_name(source);
        let canvas =
            self.canvases.values().find(|c| name.is_some() && c.texture.as_ref().and_then(texture_name) == name);
        match canvas {
            // Its pixels pass through unpremultiplied and back exactly.
            Some(c) => Some(picture(&c.surface)),
            None => self.host.image(source),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::NoImages;
    use latch_core::canvas::Prop;
    use latch_core::gfx::texture;

    fn fill(color: &str, x: f64, y: f64, w: f64, h: f64) -> Vec<Op> {
        vec![Op::Set(Prop::FillStyle, color.into()), Op::FillRect(x, y, w, h)]
    }

    fn pixel(c: &Canvases, id: CanvasId, x: u32, y: u32) -> [u8; 4] {
        let p = c.picture(id).unwrap();
        let at = ((y * p.width + x) * 4) as usize;
        p.rgba[at..at + 4].try_into().unwrap()
    }

    #[test]
    fn a_canvas_draws_another_by_its_texture_as_it_stands() {
        let mut c = Canvases::with_fonts(Fonts::none());
        let (a, b) = (c.create("a"), c.create("b"));
        assert_eq!(c.owner(a), Some("a"));
        c.draw(a, &fill("rgba(255,0,0,0.5)", 0.0, 0.0, 150.0, 150.0), &mut NoImages);
        c.set_texture(a, texture("a/canvas1"));
        // Drawn after the upload: the source is the canvas, not what was uploaded.
        c.draw(a, &fill("#0000ff", 150.0, 0.0, 150.0, 150.0), &mut NoImages);
        c.draw(b, &[Op::DrawImage(texture("a/canvas1"), 0.0, 0.0, 300.0, 150.0)], &mut NoImages);
        assert_eq!(pixel(&c, b, 10, 10), [255, 0, 0, 128]);
        assert_eq!(pixel(&c, b, 200, 10), [0, 0, 255, 255]);
        // A texture no canvas has is the host's: here, none.
        c.draw(
            b,
            &[Op::ClearRect(0.0, 0.0, 300.0, 150.0), Op::DrawImage(texture("x/1"), 0.0, 0.0, 300.0, 150.0)],
            &mut NoImages,
        );
        assert_eq!(pixel(&c, b, 10, 10), [0, 0, 0, 0]);
    }

    #[test]
    fn other_sources_come_from_the_host() {
        struct Host;
        impl Images for Host {
            fn image(&mut self, source: &Value) -> Option<Image> {
                (texture_name(source) == Some("fx/1")).then(|| Image {
                    width: 1,
                    height: 1,
                    rgba: vec![0, 255, 0, 255],
                })
            }
        }
        let mut c = Canvases::with_fonts(Fonts::none());
        let a = c.create("a");
        c.draw(a, &[Op::Width(4.0), Op::Height(2.0), Op::DrawImage(texture("fx/1"), 0.0, 0.0, 4.0, 2.0)], &mut Host);
        let p = c.picture(a).unwrap();
        assert_eq!((p.width, p.height), (4, 2));
        assert_eq!(pixel(&c, a, 3, 1), [0, 255, 0, 255]);
    }

    #[test]
    fn a_read_is_the_picture_with_transparent_black_outside() {
        let mut c = Canvases::with_fonts(Fonts::none());
        let a = c.create("a");
        let mut ops = vec![Op::Width(3.0), Op::Height(2.0)];
        ops.extend(fill("#ff0000", 0.0, 0.0, 1.0, 2.0));
        ops.extend(fill("rgba(0,0,255,0.5)", 1.0, 0.0, 2.0, 2.0));
        c.draw(a, &ops, &mut NoImages);
        let all = c.read(a, [0, 0, 3, 2]).unwrap();
        assert_eq!(all, c.picture(a).unwrap().rgba);
        // One column left of the canvas, two past its bottom.
        let r = c.read(a, [-1, 1, 3, 2]).unwrap();
        assert_eq!(&r[0..4], &[0, 0, 0, 0]);
        assert_eq!(&r[4..8], &[255, 0, 0, 255]);
        assert_eq!(&r[8..12], &pixel(&c, a, 1, 1));
        assert!(r[12..].iter().all(|&b| b == 0));
        assert_eq!(c.read(a, [5, 5, 1, 1]), Some(vec![0, 0, 0, 0]));
        assert_eq!(c.read(CanvasId(99), [0, 0, 1, 1]), None);
    }

    #[test]
    fn freeing_hands_back_the_texture() {
        let mut c = Canvases::with_fonts(Fonts::none());
        let (a, b) = (c.create("a"), c.create("b"));
        c.set_texture(a, texture("a/canvas1"));
        assert_eq!(c.free(a), Some(texture("a/canvas1")));
        assert_eq!(c.free(b), None);
        assert_eq!((c.picture(a).is_none(), c.measure(a, "x")), (true, 0.0));
    }
}
