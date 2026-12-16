//! A canvas's pixels: the [`Op`]s a node made, drawn as the HTML standard's drawing model says, on
//! tiny-skia (premultiplied 8-bit, as Chrome keeps a canvas). For each shape:
//! 1. its shadow, when the shadow colour isn't transparent and `shadowBlur` isn't 0 (no node sets
//!    a shadow offset): the shape's coverage, blurred, in the shadow colour;
//! 2. the shape.
//!
//! Each is composited with `globalAlpha` and `globalCompositeOperation`. Source-over draws straight
//! onto the canvas; any other operator composites a canvas-sized layer, so the operators that
//! change what's outside the shape (`copy`, `source-in`, …) clear it, as in the browser.
//!
//! Text (`fillText`, `measureText`) is the next step's (E.4): it draws nothing yet.

use crate::blur;
use crate::color::Rgba;
use crate::path::Path;
use crate::state::State;
use latch_core::canvas::{Op, reflect_size};
use latch_value::Value;
use tiny_skia::{
    BlendMode, ColorU8, FillRule, FilterQuality, IntSize, LineCap, LineJoin, Paint, PathBuilder, Pattern, Pixmap,
    PixmapMut, PixmapPaint, PremultipliedColorU8, Rect, SpreadMode, Stroke, Transform,
};

/// An image a node draws (`drawImage`): a texture's pixels, unpremultiplied RGBA, rows top first.
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// Where `drawImage` finds its sources: the host's textures, read back.
pub trait Images {
    fn image(&mut self, source: &Value) -> Option<Image>;
}

/// No sources: `drawImage` draws nothing.
pub struct NoImages;

impl Images for NoImages {
    fn image(&mut self, _: &Value) -> Option<Image> {
        None
    }
}

enum Shape {
    Fill(tiny_skia::Path),
    Stroke(tiny_skia::Path, Stroke),
    /// An image's pixels (premultiplied), the rectangle it's drawn into, and the transform taking
    /// its pixels there.
    Image(Pixmap, Rect, Transform),
}

/// A canvas and its 2D context.
pub struct Surface {
    width: u32,
    height: u32,
    /// `None` while the canvas is 0 wide or high: there's nothing to draw on.
    pixmap: Option<Pixmap>,
    state: State,
    stack: Vec<State>,
    path: Path,
}

impl Surface {
    /// A transparent canvas of that size, its context in the default state.
    pub fn new(width: u32, height: u32) -> Surface {
        Surface {
            width,
            height,
            pixmap: Pixmap::new(width, height),
            state: State::default(),
            stack: Vec::new(),
            path: Path::default(),
        }
    }

    pub fn size(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    /// Draws `op`, finding `drawImage`'s sources in `images`.
    pub fn apply(&mut self, op: &Op, images: &mut dyn Images) {
        match op {
            // Setting either, even to what it was, clears the canvas and resets the context.
            Op::Width(v) => *self = Surface::new(reflect_size(*v, 300), self.height),
            Op::Height(v) => *self = Surface::new(self.width, reflect_size(*v, 150)),
            Op::Set(prop, v) => self.state.set(*prop, v),
            Op::Save => self.stack.push(self.state.clone()),
            Op::Restore => {
                if let Some(s) = self.stack.pop() {
                    self.state = s;
                }
            }
            Op::FillRect(x, y, w, h) => {
                if let Some(r) = rect(*x, *y, *w, *h) {
                    self.draw(Shape::Fill(PathBuilder::from_rect(r)), Some(self.state.fill));
                }
            }
            Op::StrokeRect(x, y, w, h) => {
                if let Some(p) = stroke_rect(*x, *y, *w, *h) {
                    self.draw(Shape::Stroke(p, self.stroke()), Some(self.state.stroke));
                }
            }
            Op::ClearRect(x, y, w, h) => self.clear_rect(*x, *y, *w, *h),
            Op::BeginPath => self.path.begin(),
            Op::ClosePath => self.path.close(),
            Op::MoveTo(x, y) => self.path.move_to(*x, *y),
            Op::LineTo(x, y) => self.path.line_to(*x, *y),
            Op::Arc(x, y, r, a0, a1) => self.path.arc(*x, *y, *r, *a0, *a1),
            Op::Rect(x, y, w, h) => self.path.rect(*x, *y, *w, *h),
            Op::Fill => {
                if let Some(p) = self.path.to_skia() {
                    self.draw(Shape::Fill(p), Some(self.state.fill));
                }
            }
            Op::Stroke => {
                if let Some(p) = self.path.to_skia() {
                    self.draw(Shape::Stroke(p, self.stroke()), Some(self.state.stroke));
                }
            }
            Op::FillText(..) | Op::MeasureText(_) => {}
            Op::DrawImage(source, x, y, w, h) => self.draw_image(source, [*x, *y, *w, *h], images),
        }
    }

    /// The pixels, unpremultiplied RGBA rows top first, as `getImageData` and a texture upload
    /// read a canvas.
    pub fn rgba(&self) -> Vec<u8> {
        let Some(p) = &self.pixmap else { return Vec::new() };
        p.pixels()
            .iter()
            .flat_map(|c| {
                let c = c.demultiply();
                [c.red(), c.green(), c.blue(), c.alpha()]
            })
            .collect()
    }

    /// The stroke `lineWidth` makes: butt caps, miter joins, a miter limit of 10 (the defaults; no
    /// node changes them).
    fn stroke(&self) -> Stroke {
        Stroke {
            width: self.state.line_width as f32,
            miter_limit: 10.0,
            line_cap: LineCap::Butt,
            line_join: LineJoin::Miter,
            dash: None,
        }
    }

    fn draw(&mut self, shape: Shape, colour: Option<Rgba>) {
        let Surface { pixmap: Some(canvas), state, .. } = self else { return };
        if state.shadow_color.a > 0.0 && state.shadow_blur > 0.0 {
            if let Some((shadow, x, y)) = shadow(&shape, colour, state, canvas.width(), canvas.height()) {
                composite(canvas, &shadow, x, y, state);
            }
        }
        if state.composite == BlendMode::SourceOver {
            render(canvas.as_mut(), &shape, colour, state.global_alpha as f32, Transform::identity());
        } else if let Some(mut layer) = Pixmap::new(canvas.width(), canvas.height()) {
            render(layer.as_mut(), &shape, colour, 1.0, Transform::identity());
            composite(canvas, &layer, 0, 0, state);
        }
    }

    /// Transparent black over the rectangle: no shadow, alpha or operator.
    fn clear_rect(&mut self, x: f64, y: f64, w: f64, h: f64) {
        let (Some(canvas), Some(r)) = (&mut self.pixmap, rect(x, y, w, h)) else { return };
        let paint = Paint { blend_mode: BlendMode::Clear, anti_alias: true, ..Paint::default() };
        canvas.fill_rect(r, &paint, Transform::identity(), None);
    }

    /// `drawImage(source, dx, dy, dw, dh)`, sampled bilinearly (`imageSmoothingQuality` low).
    fn draw_image(&mut self, source: &Value, d: [f64; 4], images: &mut dyn Images) {
        let [x, y, w, h] = d;
        if !d.iter().all(|v| v.is_finite()) || w == 0.0 || h == 0.0 {
            return;
        }
        let Some(img) = images.image(source) else { return };
        let Some(px) = premultiplied(&img) else { return };
        let (x, w) = if w < 0.0 { (x + w, -w) } else { (x, w) };
        let (y, h) = if h < 0.0 { (y + h, -h) } else { (y, h) };
        let Some(dest) = Rect::from_xywh(x as f32, y as f32, w as f32, h as f32) else { return };
        let to = Transform::from_row(
            (w / f64::from(img.width)) as f32,
            0.0,
            0.0,
            (h / f64::from(img.height)) as f32,
            x as f32,
            y as f32,
        );
        self.draw(Shape::Image(px, dest, to), None);
    }
}

/// `fillRect`'s and `clearRect`'s rectangle: nothing unless every value is finite and it has an
/// area. A negative width or height reaches the other way.
fn rect(x: f64, y: f64, w: f64, h: f64) -> Option<Rect> {
    if ![x, y, w, h].iter().all(|v| v.is_finite()) || w == 0.0 || h == 0.0 {
        return None;
    }
    Rect::from_ltrb(x.min(x + w) as f32, y.min(y + h) as f32, x.max(x + w) as f32, y.max(y + h) as f32)
}

/// `strokeRect`'s path: a closed rectangle; a line when it's 0 one way; nothing when 0 both ways.
fn stroke_rect(x: f64, y: f64, w: f64, h: f64) -> Option<tiny_skia::Path> {
    if ![x, y, w, h].iter().all(|v| v.is_finite()) || (w == 0.0 && h == 0.0) {
        return None;
    }
    let mut b = PathBuilder::new();
    b.move_to(x as f32, y as f32);
    if w == 0.0 || h == 0.0 {
        b.line_to((x + w) as f32, (y + h) as f32);
    } else {
        b.line_to((x + w) as f32, y as f32);
        b.line_to((x + w) as f32, (y + h) as f32);
        b.line_to(x as f32, (y + h) as f32);
        b.close();
    }
    b.finish()
}

/// An image's pixels premultiplied, as the browser keeps a decoded image.
fn premultiplied(img: &Image) -> Option<Pixmap> {
    let size = IntSize::from_wh(img.width, img.height)?;
    let mut data = Vec::with_capacity(img.rgba.len());
    for p in img.rgba.chunks_exact(4) {
        let c = ColorU8::from_rgba(p[0], p[1], p[2], p[3]).premultiply();
        data.extend_from_slice(&[c.red(), c.green(), c.blue(), c.alpha()]);
    }
    Pixmap::from_vec(data, size)
}

/// Draws `shape` on `target` in its colour (or its image's), source-over, at `opacity`.
fn render(mut target: PixmapMut, shape: &Shape, colour: Option<Rgba>, opacity: f32, ts: Transform) {
    let mut paint = Paint { anti_alias: true, ..Paint::default() };
    if let Some(c) = colour {
        paint.set_color(Rgba { a: c.a * opacity, ..c }.to_skia());
    }
    match shape {
        Shape::Fill(p) => target.fill_path(p, &paint, FillRule::Winding, ts, None),
        Shape::Stroke(p, s) => target.stroke_path(p, &paint, s, ts, None),
        Shape::Image(px, _, to) => {
            paint.shader =
                Pattern::new(px.as_ref(), SpreadMode::Pad, FilterQuality::Bilinear, opacity, Transform::identity());
            let Some(r) = Rect::from_xywh(0.0, 0.0, px.width() as f32, px.height() as f32) else { return };
            target.fill_rect(r, &paint, to.post_concat(ts), None);
        }
    }
}

/// `layer`, placed at (`x`, `y`), composited onto the canvas with the state's alpha and operator.
fn composite(canvas: &mut Pixmap, layer: &Pixmap, x: i32, y: i32, st: &State) {
    let paint =
        |blend_mode| PixmapPaint { opacity: st.global_alpha as f32, blend_mode, quality: FilterQuality::Nearest };
    if st.composite == BlendMode::SourceOver {
        canvas.draw_pixmap(x, y, layer.as_ref(), &paint(BlendMode::SourceOver), Transform::identity(), None);
        return;
    }
    // Other operators act on the whole canvas: outside the layer, they meet transparent black.
    let whole = (x, y, layer.width(), layer.height()) == (0, 0, canvas.width(), canvas.height());
    let mut full = None;
    if !whole {
        let Some(mut f) = Pixmap::new(canvas.width(), canvas.height()) else { return };
        f.draw_pixmap(x, y, layer.as_ref(), &PixmapPaint::default(), Transform::identity(), None);
        full = Some(f);
    }
    let src = full.as_ref().unwrap_or(layer);
    canvas.draw_pixmap(0, 0, src.as_ref(), &paint(st.composite), Transform::identity(), None);
}

/// The shape's shadow, and where it goes: its coverage blurred, in the shadow colour. Only the part
/// that can reach the canvas is drawn (the shape's bounds and the blur's reach, within the canvas
/// and that reach around it).
fn shadow(shape: &Shape, colour: Option<Rgba>, st: &State, cw: u32, ch: u32) -> Option<(Pixmap, i32, i32)> {
    let sigma = blur::sigma(st.shadow_blur);
    let r = blur::reach(sigma) as f32 + 1.0;
    let b = match shape {
        Shape::Fill(p) => p.bounds(),
        Shape::Stroke(p, s) => p.stroke(s, 1.0)?.bounds(),
        Shape::Image(_, dest, _) => *dest,
    };
    let x0 = (b.left() - r).max(-r).floor();
    let y0 = (b.top() - r).max(-r).floor();
    let x1 = (b.right() + r).min(cw as f32 + r).ceil();
    let y1 = (b.bottom() + r).min(ch as f32 + r).ceil();
    if !(x1 > x0 && y1 > y0) {
        return None;
    }
    let (w, h) = ((x1 - x0) as u32, (y1 - y0) as u32);
    let mut layer = Pixmap::new(w, h)?;
    render(layer.as_mut(), shape, colour, 1.0, Transform::from_translate(-x0, -y0));
    let mut a: Vec<f32> = layer.pixels().iter().map(|p| f32::from(p.alpha()) / 255.0).collect();
    blur::gaussian(&mut a, w as usize, h as usize, sigma);
    let sc = st.shadow_color;
    let byte = |v: f32| (v * 255.0).round().clamp(0.0, 255.0) as u8;
    let mut data = Vec::with_capacity(a.len() * 4);
    for v in a {
        let alpha = sc.a * v.clamp(0.0, 1.0);
        let px =
            PremultipliedColorU8::from_rgba(byte(sc.r * alpha), byte(sc.g * alpha), byte(sc.b * alpha), byte(alpha))?;
        data.extend_from_slice(&[px.red(), px.green(), px.blue(), px.alpha()]);
    }
    Some((Pixmap::from_vec(data, IntSize::from_wh(w, h)?)?, x0 as i32, y0 as i32))
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::canvas::Prop;

    fn draw(w: u32, h: u32, ops: &[Op]) -> Surface {
        let mut s = Surface::new(w, h);
        for op in ops {
            s.apply(op, &mut NoImages);
        }
        s
    }

    fn at(s: &Surface, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * s.width + x) * 4) as usize;
        s.rgba()[i..i + 4].try_into().unwrap()
    }

    #[test]
    fn a_fill_save_restore_and_a_resize() {
        let set = |p, v: &str| Op::Set(p, v.into());
        let s = draw(
            8,
            8,
            &[
                set(Prop::FillStyle, "#f00"),
                Op::Save,
                set(Prop::FillStyle, "#00f"),
                Op::Restore,
                Op::FillRect(0.0, 0.0, 4.0, 4.0),
            ],
        );
        assert_eq!(at(&s, 1, 1), [255, 0, 0, 255]);
        assert_eq!(at(&s, 6, 6), [0, 0, 0, 0]);
        let s = draw(
            8,
            8,
            &[
                set(Prop::FillStyle, "#f00"),
                Op::FillRect(0.0, 0.0, 8.0, 8.0),
                Op::Width(8.0),
                Op::FillRect(0.0, 0.0, 2.0, 2.0),
            ],
        );
        assert_eq!((at(&s, 1, 1), at(&s, 6, 6)), ([0, 0, 0, 255], [0, 0, 0, 0]), "cleared, and black again");
    }

    #[test]
    fn copy_clears_outside_the_shape() {
        let set = |p, v: &str| Op::Set(p, v.into());
        let s = draw(
            8,
            8,
            &[
                Op::FillRect(0.0, 0.0, 8.0, 8.0),
                set(Prop::GlobalCompositeOperation, "copy"),
                set(Prop::FillStyle, "#0f0"),
                Op::FillRect(0.0, 0.0, 2.0, 2.0),
            ],
        );
        assert_eq!((at(&s, 1, 1), at(&s, 5, 5)), ([0, 255, 0, 255], [0, 0, 0, 0]));
    }

    #[test]
    fn a_shadow_spreads_past_its_shape() {
        let set = |p, v: Value| Op::Set(p, v);
        let s = draw(
            40,
            40,
            &[
                set(Prop::ShadowColor, "#00f".into()),
                set(Prop::ShadowBlur, Value::Num(8.0)),
                Op::FillRect(15.0, 15.0, 10.0, 10.0),
            ],
        );
        assert_eq!(at(&s, 20, 20), [0, 0, 0, 255]);
        let near = at(&s, 27, 20);
        assert!(near[2] == 255 && near[3] > 0 && near[3] < 255, "{near:?}");
        assert_eq!(at(&s, 39, 20)[3], 0);
    }
}
