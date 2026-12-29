//! A canvas's pixels: the [`Op`]s a node made, drawn as the HTML standard's drawing model says, in
//! premultiplied 8-bit as Chrome keeps a canvas (a tiny-skia pixmap). A fill covers each pixel by
//! the area inside its path, a stroke by the area inside its outline (`coverage`). For each shape:
//! 1. its shadow, when the shadow colour isn't transparent and `shadowBlur` isn't 0 (no node sets
//!    a shadow offset): the shape's coverage, blurred, in the shadow colour;
//! 2. the shape.
//!
//! Each is composited with `globalAlpha` and `globalCompositeOperation`. Source-over draws straight
//! onto the canvas; any other operator composites a layer: one the shape's size where nothing
//! drawn changes nothing (`lighter`, `multiply`, …), and one the canvas's for the operators that
//! clear what's outside the shape (`copy`, `source-in`, …), as in the browser.
//!
//! Text is set by `text` in the faces `fonts` finds, and `fillText` fills the glyphs' outlines
//! as any other shape.

use crate::blend;
use crate::blur::{self, Area};
use crate::color::Rgba;
use crate::coverage::coverage;
use crate::fonts::Fonts;
use crate::path::Path;
use crate::state::State;
use crate::text::{Line, TextMetrics};
use latch_core::canvas::{Op, reflect_size};
use latch_value::Value;
use tiny_skia::{
    BlendMode, ColorU8, FilterQuality, IntSize, Paint, PathBuilder, Pattern, Pixmap, PixmapPaint, Point,
    PremultipliedColorU8, Rect, SpreadMode, Stroke, Transform,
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
    /// What a fill or a stroke covers: the path, or the outline of the path stroked.
    Region(tiny_skia::Path),
    /// An image's pixels (premultiplied), the rectangle it's drawn into, the transform taking
    /// its pixels there, and how they're sampled.
    Image(Pixmap, Rect, Transform, FilterQuality),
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

    /// Draws `op`, finding `drawImage`'s sources in `images` and text's faces in `fonts`.
    pub fn apply(&mut self, op: &Op, images: &mut dyn Images, fonts: &mut Fonts) {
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
                    self.draw(Shape::Region(PathBuilder::from_rect(r)), Some(self.state.fill), true);
                }
            }
            Op::StrokeRect(x, y, w, h) => {
                if let Some(p) = stroke_rect(*x, *y, *w, *h).and_then(|p| self.outline(&p)) {
                    self.draw(Shape::Region(p), Some(self.state.stroke), true);
                }
            }
            Op::ClearRect(x, y, w, h) => self.clear_rect(*x, *y, *w, *h),
            Op::BeginPath => self.path.begin(),
            Op::ClosePath => self.path.close(),
            Op::MoveTo(x, y) => self.path.move_to(*x, *y, self.state.scale),
            Op::LineTo(x, y) => self.path.line_to(*x, *y, self.state.scale),
            Op::Arc(x, y, r, a0, a1) => self.path.arc(*x, *y, *r, *a0, *a1, self.state.scale),
            Op::Rect(x, y, w, h) => self.path.rect(*x, *y, *w, *h, self.state.scale),
            Op::RoundRect(x, y, w, h, r) => self.path.round_rect(*x, *y, *w, *h, *r, self.state.scale),
            Op::SetLineDash(d) => self.state.set_line_dash(d),
            // The path is on the canvas's pixels already.
            Op::Fill => {
                if let Some(p) = self.path.to_skia() {
                    self.draw(Shape::Region(p), Some(self.state.fill), false);
                }
            }
            // Stroked in the space the transform makes now (its `lineWidth` scaled with it): the
            // path taken back into it, outlined, and the outline drawn through the transform.
            Op::Stroke => {
                let (sx, sy) = self.state.scale;
                if sx != 0.0
                    && sy != 0.0
                    && let Some(p) = self.path.to_skia()
                    && let Some(p) = p.transform(Transform::from_scale((1.0 / sx) as f32, (1.0 / sy) as f32))
                    && let Some(p) = self.outline(&p)
                {
                    self.draw(Shape::Region(p), Some(self.state.stroke), true);
                }
            }
            Op::FillText(text, x, y) => self.fill_text(text, *x, *y, fonts),
            // Answered by `measure`, when it's asked.
            Op::MeasureText(_) => {}
            // The code nodes' other calls draw nothing yet (the plan's layer 3).
            Op::Raw(_) => {}
            Op::DrawImage(source, x, y, w, h) => self.draw_image(source, *x, *y, Some((*w, *h)), images),
            Op::DrawImageAt(source, x, y) => self.draw_image(source, *x, *y, None, images),
            Op::DrawImageCrop(source, src, dst) => self.draw_image_crop(source, *src, *dst, images),
            Op::PutImageData(image, x, y) => self.put_image_data(image, *x, *y),
            Op::PutTexture(source, x, y) => self.put_texture(source, *x, *y, images),
            // Nothing for a factor that isn't finite, as the standard says.
            Op::Scale(x, y) => {
                if x.is_finite() && y.is_finite() {
                    self.state.scale.0 *= x;
                    self.state.scale.1 *= y;
                }
            }
        }
    }

    /// `measureText(text)` on the canvas as it stands (its font, alignment and baseline).
    pub fn measure(&self, text: &str, fonts: &mut Fonts) -> TextMetrics {
        let st = &self.state;
        Line::set(fonts, &st.font, text).metrics(st.text_align, st.text_baseline)
    }

    /// `fillText(text, x, y)`: nothing for a coordinate that isn't finite, as the standard says.
    fn fill_text(&mut self, text: &str, x: f64, y: f64, fonts: &mut Fonts) {
        if !x.is_finite() || !y.is_finite() {
            return;
        }
        let st = &self.state;
        let line = Line::set(fonts, &st.font, text);
        let (dx, dy) = line.origin(st.text_align, st.text_baseline);
        if let Some(p) = line.outline(x as f32 + dx, y as f32 + dy) {
            self.draw(Shape::Region(p), Some(self.state.fill), true);
        }
    }

    /// `putImageData(image, dx, dy)`: the pixels written as they are (no transform, alpha,
    /// compositing or clip), at the corner truncated to whole pixels, what falls outside dropped.
    fn put_image_data(&mut self, image: &latch_core::canvas::ImageData, x: f64, y: f64) {
        let Some(p) = self.pixmap.as_mut() else { return };
        if !x.is_finite() || !y.is_finite() {
            return;
        }
        let (dx, dy) = (x.trunc() as i64, y.trunc() as i64);
        let (w, h) = (i64::from(self.width), i64::from(self.height));
        let pixels = p.pixels_mut();
        for row in 0..i64::from(image.height) {
            for col in 0..i64::from(image.width) {
                let (tx, ty) = (dx + col, dy + row);
                if tx < 0 || ty < 0 || tx >= w || ty >= h {
                    continue;
                }
                let i = ((row * i64::from(image.width) + col) * 4) as usize;
                let [r, g, b, a] = [image.rgba[i], image.rgba[i + 1], image.rgba[i + 2], image.rgba[i + 3]];
                pixels[(ty * w + tx) as usize] = tiny_skia::ColorU8::from_rgba(r, g, b, a).premultiply();
            }
        }
    }

    /// The pixels, unpremultiplied RGBA rows top first, as `getImageData` and a texture upload
    /// read a canvas.
    pub fn rgba(&self) -> Vec<u8> {
        let Some(p) = &self.pixmap else { return Vec::new() };
        // Opaque, premultiplied is the same bytes (a camera's or a screen's frame copied whole).
        if p.data().chunks_exact(4).all(|px| px[3] == 255) {
            return p.data().to_vec();
        }
        let mut out = p.data().to_vec();
        for (px, c) in out.chunks_exact_mut(4).zip(p.pixels()) {
            // Clear and opaque pixels are the same either way: most of most canvases.
            if !matches!(c.alpha(), 0 | 255) {
                let c = c.demultiply();
                px.copy_from_slice(&[c.red(), c.green(), c.blue(), c.alpha()]);
            }
        }
        out
    }

    /// The outline of `path` stroked `lineWidth` wide, with its caps, joins and dashes (from the
    /// path's start: no node sets `lineDashOffset`), a miter limit of 10 (the default; no node
    /// changes it). A dash list of zeros strokes solid.
    fn outline(&self, path: &tiny_skia::Path) -> Option<tiny_skia::Path> {
        let st = &self.state;
        let dash = (!st.dash.is_empty())
            .then(|| tiny_skia::StrokeDash::new(st.dash.iter().map(|v| *v as f32).collect(), 0.0))
            .flatten();
        let stroke = Stroke {
            width: st.line_width as f32,
            miter_limit: 10.0,
            line_cap: st.line_cap,
            line_join: st.line_join,
            dash: None,
        };
        // `Path::stroke` doesn't dash (tiny-skia's own `stroke_path` dashes first): the dashes
        // stroked, each capped.
        match dash {
            Some(d) => path.dash(&d, 1.0)?.stroke(&stroke, 1.0),
            None => path.stroke(&stroke, 1.0),
        }
    }

    /// `putImageData` of a texture read back: its pixels, as [`Surface::put_image_data`] writes them.
    fn put_texture(&mut self, source: &Value, x: f64, y: f64, images: &mut dyn Images) {
        let Some(img) = images.image(source) else { return };
        let pixels =
            latch_core::canvas::ImageData { id: 0, width: img.width, height: img.height, rgba: img.rgba.into() };
        self.put_image_data(&pixels, x, y);
    }

    /// Draws `shape`: a region in the transform's space (`user`) is mapped to the canvas through
    /// it; a path's region and an image come mapped already. Nothing under a transform that
    /// can't be inverted, as Chrome draws.
    fn draw(&mut self, shape: Shape, colour: Option<Rgba>, user: bool) {
        let Surface { pixmap: Some(canvas), state, .. } = self else { return };
        let (sx, sy) = state.scale;
        if sx == 0.0 || sy == 0.0 {
            return;
        }
        let shape = match shape {
            Shape::Region(p) if user && (sx, sy) != (1.0, 1.0) => {
                let Some(p) = p.transform(Transform::from_scale(sx as f32, sy as f32)) else { return };
                Shape::Region(p)
            }
            other => other,
        };
        if state.shadow_color.a > 0.0
            && state.shadow_blur > 0.0
            && let Some((shadow, x, y)) = shadow(&shape, colour, state, canvas.width(), canvas.height())
        {
            composite(canvas, &shadow, x, y, state);
        }
        if state.composite == BlendMode::SourceOver {
            render(canvas, (0, 0), &shape, colour, state.global_alpha as f32);
            return;
        }
        let all = Area { x: 0, y: 0, w: canvas.width() as i32, h: canvas.height() as i32 };
        let area = if clears_outside(state.composite) {
            all
        } else {
            let bounds = match &shape {
                Shape::Region(p) => p.bounds(),
                Shape::Image(_, dest, _, _) => *dest,
            };
            let Some(area) = pixels_of(bounds, all) else { return };
            area
        };
        if let Some(mut layer) = Pixmap::new(area.w as u32, area.h as u32) {
            render(&mut layer, (area.x, area.y), &shape, colour, 1.0);
            composite(canvas, &layer, area.x, area.y, state);
        }
    }

    /// Transparent black over the rectangle: no shadow, alpha or operator, and no anti-aliasing (Blink
    /// clears with paint flags of its own, which don't anti-alias): the pixels whose centres it holds,
    /// a centre on an edge in on the right and bottom (measured).
    fn clear_rect(&mut self, x: f64, y: f64, w: f64, h: f64) {
        let (sx, sy) = self.state.scale;
        let (Some(canvas), Some(r)) = (&mut self.pixmap, rect(x * sx, y * sy, w * sx, h * sy)) else { return };
        let (cw, ch) = (canvas.width() as f32, canvas.height() as f32);
        let snap = |v: f32, most: f32| (v + 0.5).floor().clamp(0.0, most) as usize;
        let (x0, x1) = (snap(r.left(), cw), snap(r.right(), cw));
        let (y0, y1) = (snap(r.top(), ch), snap(r.bottom(), ch));
        let stride = cw as usize;
        let pixels = canvas.pixels_mut();
        for y in y0..y1 {
            pixels[y * stride + x0..y * stride + x1].fill(PremultipliedColorU8::TRANSPARENT);
        }
    }

    /// `drawImage(source, dx, dy, dw, dh)`, sampled as Chrome 150 (Graphite, macOS) samples a
    /// canvas, measured in the printer cases (`native/defs/canvas-pixels/printer-*`): the nearest
    /// pixel with `imageSmoothingEnabled` off; grown at `imageSmoothingQuality` 'high', Skia's
    /// bicubic (Mitchell, B = C = 1/3, which tiny-skia's is); otherwise bilinear, with no mipmaps
    /// even shrunk far ('medium' and 'high' shrink exactly as 'low' does). A picture grown one way
    /// and shrunk the other (no node draws one) is taken as shrunk.
    fn draw_image(&mut self, source: &Value, x: f64, y: f64, size: Option<(f64, f64)>, images: &mut dyn Images) {
        let drawable =
            |x: f64, y: f64, w: f64, h: f64| [x, y, w, h].iter().all(|v| v.is_finite()) && w != 0.0 && h != 0.0;
        if let Some((w, h)) = size
            && !drawable(x, y, w, h)
        {
            return;
        }
        let Some(img) = images.image(source) else { return };
        // `drawImage(source, dx, dy)` draws it at its own size.
        let (w, h) = size.unwrap_or((f64::from(img.width), f64::from(img.height)));
        if !drawable(x, y, w, h) {
            return;
        }
        if !self.copy_opaque(&img, x, y, w, h) {
            self.draw_image_sampled(&img, x, y, w, h);
        }
    }

    /// `drawImage` through the pipeline: the picture sampled into the rectangle.
    fn draw_image_sampled(&mut self, img: &Image, x: f64, y: f64, w: f64, h: f64) {
        let Some(px) = premultiplied(img) else { return };
        // A negative side reaches the other way, without mirroring (the rectangles are normalized).
        let (x, w) = if w < 0.0 { (x + w, -w) } else { (x, w) };
        let (y, h) = if h < 0.0 { (y + h, -h) } else { (y, h) };
        // Mapped to the canvas by the transform (a scale): a negative one mirrors the picture.
        let (sx, sy) = self.state.scale;
        let (x0, x1) = (x * sx, (x + w) * sx);
        let (y0, y1) = (y * sy, (y + h) * sy);
        let Some(dest) = Rect::from_ltrb(x0.min(x1) as f32, y0.min(y1) as f32, x0.max(x1) as f32, y0.max(y1) as f32)
        else {
            return;
        };
        let to = Transform::from_row(
            (w * sx / f64::from(img.width)) as f32,
            0.0,
            0.0,
            (h * sy / f64::from(img.height)) as f32,
            x0 as f32,
            y0 as f32,
        );
        let grows = (w * sx).abs() >= f64::from(img.width) && (h * sy).abs() >= f64::from(img.height);
        let quality = match (self.state.smoothing, self.state.smoothing_quality) {
            (false, _) => FilterQuality::Nearest,
            (true, crate::state::Smoothing::High) if grows => FilterQuality::Bicubic,
            _ => FilterQuality::Bilinear,
        };
        self.draw(Shape::Image(px, dest, to, quality), None, false);
    }
}

impl Surface {
    /// `drawImage` of an opaque picture at its own size on whole pixels, untransformed, at full
    /// alpha, source-over, with no shadow and no bicubic filter: each pixel it covers becomes its
    /// own, which the pipeline would give exactly (sampled at the pixels' centres, nothing shows
    /// through), so the rows are copied. A camera's or a screen's frame copied for an effect each
    /// frame, or a texture under a Text Overlay, is this draw. False, drawing nothing, otherwise.
    fn copy_opaque(&mut self, img: &Image, x: f64, y: f64, w: f64, h: f64) -> bool {
        let st = &self.state;
        let bicubic = st.smoothing && st.smoothing_quality == crate::state::Smoothing::High;
        if st.scale != (1.0, 1.0)
            || st.global_alpha != 1.0
            || st.composite != BlendMode::SourceOver
            || (st.shadow_color.a > 0.0 && st.shadow_blur > 0.0)
            || bicubic
            || w != f64::from(img.width)
            || h != f64::from(img.height)
            || x.fract() != 0.0
            || y.fract() != 0.0
            || img.rgba.len() != img.width as usize * img.height as usize * 4
            || !img.rgba.chunks_exact(4).all(|p| p[3] == 255)
        {
            return false;
        }
        let Some(canvas) = &mut self.pixmap else { return true };
        let (cw, ch) = (i64::from(canvas.width()), i64::from(canvas.height()));
        let (x, y, iw) = (x as i64, y as i64, i64::from(img.width));
        // The part on the canvas.
        let (x0, x1) = (x.max(0), (x + iw).min(cw));
        let (y0, y1) = (y.max(0), (y + i64::from(img.height)).min(ch));
        if x0 >= x1 || y0 >= y1 {
            return true;
        }
        let data = canvas.data_mut();
        let row = (x1 - x0) as usize * 4;
        for cy in y0..y1 {
            let from = (((cy - y) * iw + (x0 - x)) * 4) as usize;
            let to = ((cy * cw + x0) * 4) as usize;
            data[to..to + row].copy_from_slice(&img.rgba[from..from + row]);
        }
        true
    }

    /// `drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh)`, as the HTML standard has it: nothing
    /// unless every value is finite and every side non-zero; both rectangles normalized (a negative
    /// side reaches the other way); the source rectangle clipped to the picture, the destination
    /// clipped in the same proportion. Not yet checked against Chrome's pixels.
    fn draw_image_crop(&mut self, source: &Value, src: [f64; 4], dst: [f64; 4], images: &mut dyn Images) {
        if !src.iter().chain(&dst).all(|v| v.is_finite())
            || src[2] == 0.0
            || src[3] == 0.0
            || dst[2] == 0.0
            || dst[3] == 0.0
        {
            return;
        }
        let Some(img) = images.image(source) else { return };
        let norm = |[x, y, w, h]: [f64; 4]| {
            let (x, w) = if w < 0.0 { (x + w, -w) } else { (x, w) };
            let (y, h) = if h < 0.0 { (y + h, -h) } else { (y, h) };
            [x, y, w, h]
        };
        let ([sx, sy, sw, sh], [dx, dy, dw, dh]) = (norm(src), norm(dst));
        let (iw, ih) = (f64::from(img.width), f64::from(img.height));
        // Clipped to the picture; the destination shrinks with it.
        let (kx, ky) = (dw / sw, dh / sh);
        let (cx0, cy0) = (sx.max(0.0), sy.max(0.0));
        let (cx1, cy1) = ((sx + sw).min(iw), (sy + sh).min(ih));
        if cx1 <= cx0 || cy1 <= cy0 {
            return;
        }
        let (x0, y0) = (dx + (cx0 - sx) * kx, dy + (cy0 - sy) * ky);
        let (x1, y1) = (dx + (cx1 - sx) * kx, dy + (cy1 - sy) * ky);
        let Some(px) = premultiplied(&img) else { return };
        let (scx, scy) = self.state.scale;
        let (ax0, ax1, ay0, ay1) = (x0 * scx, x1 * scx, y0 * scy, y1 * scy);
        let Some(dest) =
            Rect::from_ltrb(ax0.min(ax1) as f32, ay0.min(ay1) as f32, ax0.max(ax1) as f32, ay0.max(ay1) as f32)
        else {
            return;
        };
        // A picture pixel u lands at (dx + (u - sx) · kx) · scale.
        let to = Transform::from_row(
            (kx * scx) as f32,
            0.0,
            0.0,
            (ky * scy) as f32,
            ((dx - sx * kx) * scx) as f32,
            ((dy - sy * ky) * scy) as f32,
        );
        let grows = (kx * scx).abs() >= 1.0 && (ky * scy).abs() >= 1.0;
        let quality = match (self.state.smoothing, self.state.smoothing_quality) {
            (false, _) => FilterQuality::Nearest,
            (true, crate::state::Smoothing::High) if grows => FilterQuality::Bicubic,
            _ => FilterQuality::Bilinear,
        };
        self.draw(Shape::Image(px, dest, to, quality), None, false);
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

/// Draws `shape` on `target`, whose first pixel is the canvas's `at`, in its colour (or its
/// image's), source-over, at `opacity`.
fn render(target: &mut Pixmap, at: (i32, i32), shape: &Shape, colour: Option<Rgba>, opacity: f32) {
    let all = Area { x: at.0, y: at.1, w: target.width() as i32, h: target.height() as i32 };
    match shape {
        Shape::Region(p) => {
            let (Some(c), Some(area)) = (colour, pixels_of(p.bounds(), all)) else { return };
            let c = Rgba { a: c.a * opacity, ..c }.to_skia().premultiply();
            let cover = coverage(p, Point::zero(), area);
            let stride = all.w as usize;
            let px = target.pixels_mut();
            let (r, g, b, a) = (c.red(), c.green(), c.blue(), c.alpha());
            for (i, &m) in cover.iter().enumerate() {
                if m <= 0.0 {
                    continue;
                }
                let (x, y) =
                    ((area.x - at.0) as usize + i % area.w as usize, (area.y - at.1) as usize + i / area.w as usize);
                let d = &mut px[y * stride + x];
                let keep = 1.0 - a * m;
                let mix = |s: f32, d: u8| (s * m * 255.0 + f32::from(d) * keep).round().clamp(0.0, 255.0) as u8;
                let alpha = mix(a, d.alpha());
                let (r, g, b) = (mix(r, d.red()).min(alpha), mix(g, d.green()).min(alpha), mix(b, d.blue()).min(alpha));
                *d = PremultipliedColorU8::from_rgba(r, g, b, alpha).unwrap_or(*d);
            }
        }
        Shape::Image(px, _, to, quality) => {
            let mut paint = Paint { anti_alias: true, ..Paint::default() };
            paint.shader = Pattern::new(px.as_ref(), SpreadMode::Pad, *quality, opacity, Transform::identity());
            let Some(r) = Rect::from_xywh(0.0, 0.0, px.width() as f32, px.height() as f32) else { return };
            target.fill_rect(r, &paint, to.post_translate(-at.0 as f32, -at.1 as f32), None);
        }
    }
}

/// The pixels `bounds` touches, within `within`.
fn pixels_of(bounds: Rect, within: Area) -> Option<Area> {
    let (lo_x, hi_x) = (within.x as f32, (within.x + within.w) as f32);
    let (lo_y, hi_y) = (within.y as f32, (within.y + within.h) as f32);
    let x0 = bounds.left().floor().clamp(lo_x, hi_x) as i32;
    let y0 = bounds.top().floor().clamp(lo_y, hi_y) as i32;
    let x1 = bounds.right().ceil().clamp(lo_x, hi_x) as i32;
    let y1 = bounds.bottom().ceil().clamp(lo_y, hi_y) as i32;
    (x1 > x0 && y1 > y0).then_some(Area { x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
}

/// How much of each pixel of `area` the shape covers (an image: its alpha).
fn coverage_of(shape: &Shape, area: Area) -> Option<Vec<f32>> {
    match shape {
        Shape::Region(p) => Some(coverage(p, Point::zero(), area)),
        Shape::Image(..) => {
            let mut layer = Pixmap::new(area.w as u32, area.h as u32)?;
            render(&mut layer, (area.x, area.y), shape, None, 1.0);
            Some(layer.pixels().iter().map(|p| f32::from(p.alpha()) / 255.0).collect())
        }
    }
}

/// Whether the operator changes the canvas where nothing is drawn: there it meets transparent black.
fn clears_outside(mode: BlendMode) -> bool {
    use BlendMode::{Clear, DestinationAtop, DestinationIn, Source, SourceIn, SourceOut};
    matches!(mode, Clear | Source | SourceIn | SourceOut | DestinationIn | DestinationAtop)
}

/// `layer`, placed at (`x`, `y`), composited onto the canvas with the state's alpha and operator.
fn composite(canvas: &mut Pixmap, layer: &Pixmap, x: i32, y: i32, st: &State) {
    let paint =
        |blend_mode| PixmapPaint { opacity: st.global_alpha as f32, blend_mode, quality: FilterQuality::Nearest };
    if blend::non_separable(st.composite) {
        blend::composite(canvas, layer, (x, y), st.global_alpha as f32, st.composite);
        return;
    }
    let whole = (x, y, layer.width(), layer.height()) == (0, 0, canvas.width(), canvas.height());
    if whole || !clears_outside(st.composite) {
        canvas.draw_pixmap(x, y, layer.as_ref(), &paint(st.composite), Transform::identity(), None);
        return;
    }
    let Some(mut full) = Pixmap::new(canvas.width(), canvas.height()) else { return };
    full.draw_pixmap(x, y, layer.as_ref(), &PixmapPaint::default(), Transform::identity(), None);
    canvas.draw_pixmap(0, 0, full.as_ref(), &paint(st.composite), Transform::identity(), None);
}

/// The shape's shadow, and where it goes: the alpha it's drawn with (its coverage, times its
/// colour's alpha), blurred, in the shadow colour. Only what reaches the canvas is drawn, from as
/// much of the shape as reaches that.
fn shadow(shape: &Shape, colour: Option<Rgba>, st: &State, cw: u32, ch: u32) -> Option<(Pixmap, i32, i32)> {
    let sigma = blur::sigma(st.shadow_blur);
    let r = blur::reach(sigma);
    let bounds = match shape {
        Shape::Region(p) => p.bounds(),
        Shape::Image(_, dest, _, _) => *dest,
    };
    let canvas = Area { x: 0, y: 0, w: cw as i32, h: ch as i32 };
    let from = pixels_of(bounds, canvas.grow(r + 1))?;
    let to = from.grow(r).intersect(canvas)?;
    let mut cover = coverage_of(shape, from)?;
    if let Some(c) = colour {
        cover.iter_mut().for_each(|v| *v *= c.a);
    }
    let sc = st.shadow_color;
    let byte = |v: f32| (v * 255.0).round().clamp(0.0, 255.0) as u8;
    let mut data = Vec::with_capacity(to.len() * 4);
    for v in blur::gaussian(&cover, from, to, sigma) {
        let alpha = sc.a * v.clamp(0.0, 1.0);
        let px =
            PremultipliedColorU8::from_rgba(byte(sc.r * alpha), byte(sc.g * alpha), byte(sc.b * alpha), byte(alpha))?;
        data.extend_from_slice(&[px.red(), px.green(), px.blue(), px.alpha()]);
    }
    Some((Pixmap::from_vec(data, IntSize::from_wh(to.w as u32, to.h as u32)?)?, to.x, to.y))
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::canvas::Prop;

    fn draw(w: u32, h: u32, ops: &[Op]) -> Surface {
        let mut s = Surface::new(w, h);
        for op in ops {
            s.apply(op, &mut NoImages, &mut crate::Fonts::none());
        }
        s
    }

    fn at(s: &Surface, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * s.width + x) * 4) as usize;
        s.rgba()[i..i + 4].try_into().unwrap()
    }

    /// An opaque picture drawn at its own size on whole pixels is copied: the same pixels the
    /// pipeline gives, wherever it lands (partly off the canvas too), over what was there.
    #[test]
    fn an_opaque_picture_at_its_size_is_copied_exactly() {
        let (w, h) = (37u32, 23u32);
        let rgba: Vec<u8> = (0..w * h * 4)
            .map(|i| if i % 4 == 3 { 255 } else { (i.wrapping_mul(2_654_435_761) >> 13) as u8 })
            .collect();
        let img = Image { width: w, height: h, rgba };
        let ground = [Op::Set(Prop::FillStyle, "#3a6".into()), Op::FillRect(0.0, 0.0, 50.0, 30.0)];
        for (x, y) in [(0.0, 0.0), (5.0, 3.0), (-4.0, -2.0), (20.0, 15.0), (60.0, 0.0)] {
            let mut fast = draw(50, 30, &ground);
            assert!(fast.copy_opaque(&img, x, y, f64::from(w), f64::from(h)));
            let mut slow = draw(50, 30, &ground);
            slow.draw_image_sampled(&img, x, y, f64::from(w), f64::from(h));
            assert_eq!(fast.rgba(), slow.rgba(), "at {x}, {y}");
        }
        // Not at its size, off whole pixels, see-through, or at half alpha: the pipeline's.
        let mut s = draw(50, 30, &ground);
        assert!(!s.copy_opaque(&img, 0.0, 0.0, 40.0, f64::from(h)));
        assert!(!s.copy_opaque(&img, 0.5, 0.0, f64::from(w), f64::from(h)));
        let mut clear = img.rgba.clone();
        clear[3] = 254;
        assert!(!s.copy_opaque(&Image { width: w, height: h, rgba: clear }, 0.0, 0.0, f64::from(w), f64::from(h)));
        s.apply(&Op::Set(Prop::GlobalAlpha, Value::Num(0.5)), &mut NoImages, &mut crate::Fonts::none());
        assert!(!s.copy_opaque(&img, 0.0, 0.0, f64::from(w), f64::from(h)));
    }

    /// One texture, a 2 × 1 picture of red then blue.
    struct Two;
    impl Images for Two {
        fn image(&mut self, source: &Value) -> Option<Image> {
            source.is_str("t").then(|| Image { width: 2, height: 1, rgba: vec![255, 0, 0, 255, 0, 0, 255, 255] })
        }
    }

    #[test]
    fn a_round_rect_a_dash_and_a_texture_put() {
        let set = |p, v: &str| Op::Set(p, v.into());
        // Rounded by 4: the corner pixel is outside, the middle of an edge inside.
        let s = draw(
            10,
            10,
            &[set(Prop::FillStyle, "#fff"), Op::BeginPath, Op::RoundRect(0.0, 0.0, 10.0, 10.0, 4.0), Op::Fill],
        );
        assert_eq!(at(&s, 0, 0)[3], 0);
        assert_eq!(at(&s, 5, 0), [255, 255, 255, 255]);
        // A radius past half a side is cut to fit: a 10 × 4 pill's, to 2.
        let s = draw(
            10,
            4,
            &[set(Prop::FillStyle, "#fff"), Op::BeginPath, Op::RoundRect(0.0, 0.0, 10.0, 4.0, 50.0), Op::Fill],
        );
        assert!(at(&s, 0, 0)[3] < 128, "the corner pixel mostly outside a radius of 2");
        assert_eq!(at(&s, 5, 0), [255, 255, 255, 255]);
        // A line dashed 2 on, 2 off along a row; `[]` solid again.
        let line = |dash: Vec<f64>| {
            draw(
                8,
                3,
                &[
                    set(Prop::StrokeStyle, "#fff"),
                    Op::Set(Prop::LineWidth, Value::Num(2.0)),
                    Op::SetLineDash(dash),
                    Op::BeginPath,
                    Op::MoveTo(0.0, 1.0),
                    Op::LineTo(8.0, 1.0),
                    Op::Stroke,
                ],
            )
        };
        let dashed = line(vec![2.0]);
        assert_eq!((at(&dashed, 1, 1)[3], at(&dashed, 3, 1)[3]), (255, 0));
        assert_eq!(line(vec![]).rgba(), line(vec![0.0, 0.0]).rgba(), "all zeros is solid");
        assert_eq!(at(&line(vec![]), 3, 1)[3], 255);
        // A texture put as it is at a corner, what falls outside dropped.
        let mut s = Surface::new(3, 1);
        s.apply(&Op::PutTexture("t".into(), 1.0, 0.0), &mut Two, &mut crate::Fonts::none());
        assert_eq!(s.rgba(), vec![0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 255, 255]);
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

    /// A 3 × 1 picture: red, green, blue.
    struct Strip;
    impl Images for Strip {
        fn image(&mut self, _: &Value) -> Option<Image> {
            Some(Image { width: 3, height: 1, rgba: vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255] })
        }
    }

    fn draw_strip(w: u32, ops: &[Op]) -> Surface {
        let mut s = Surface::new(w, 1);
        for op in ops {
            s.apply(op, &mut Strip, &mut crate::Fonts::none());
        }
        s
    }

    #[test]
    fn a_picture_at_its_own_size_and_mirrored_by_a_scale() {
        let img = || Value::from("strip");
        let s = draw_strip(4, &[Op::DrawImageAt(img(), 1.0, 0.0)]);
        assert_eq!([at(&s, 0, 0), at(&s, 1, 0), at(&s, 3, 0)], [[0, 0, 0, 0], [255, 0, 0, 255], [0, 0, 255, 255]]);
        // Snapshot's mirror: scale(-1, 1), then the picture drawn at -width.
        let mirrored = [
            Op::Save,
            Op::Scale(-1.0, 1.0),
            Op::DrawImageAt(img(), -3.0, 0.0),
            Op::Restore,
            Op::FillRect(3.0, 0.0, 1.0, 1.0),
        ];
        let s = draw_strip(4, &mirrored);
        assert_eq!(
            [at(&s, 0, 0), at(&s, 1, 0), at(&s, 2, 0), at(&s, 3, 0)],
            [[0, 0, 255, 255], [0, 255, 0, 255], [255, 0, 0, 255], [0, 0, 0, 255]],
            "mirrored, and the scale gone after restore"
        );
        // A negative width reaches left without mirroring; a region is scaled too.
        let s = draw_strip(4, &[Op::DrawImage(img(), 3.0, 0.0, -3.0, 1.0)]);
        assert_eq!(at(&s, 0, 0), [255, 0, 0, 255]);
        let s = draw_strip(4, &[Op::Scale(2.0, 1.0), Op::FillRect(1.0, 0.0, 1.0, 1.0)]);
        assert_eq!([at(&s, 1, 0), at(&s, 2, 0), at(&s, 3, 0)], [[0, 0, 0, 0], [0, 0, 0, 255], [0, 0, 0, 255]]);
        // A factor that isn't finite is ignored; 0 draws nothing.
        let s = draw_strip(4, &[Op::Scale(f64::NAN, 1.0), Op::FillRect(0.0, 0.0, 1.0, 1.0)]);
        assert_eq!(at(&s, 0, 0), [0, 0, 0, 255]);
        let s = draw_strip(4, &[Op::Scale(0.0, 1.0), Op::FillRect(0.0, 0.0, 4.0, 1.0)]);
        assert_eq!(at(&s, 0, 0), [0, 0, 0, 0]);
    }

    /// A path takes the transform current as each point goes in (the standard; Blink keeps it on
    /// the pixels): built under a scale and filled after `restore` it stays scaled, built before a
    /// scale it doesn't grow at the fill, and under a factor of 0 its calls are ignored. A stroke
    /// is outlined in the space current at the stroke, so its width scales with it.
    #[test]
    fn a_path_takes_the_transform_as_it_is_built() {
        let black = [0, 0, 0, 255];
        let none = [0, 0, 0, 0];
        let row = |s: &Surface| [at(s, 0, 0), at(s, 1, 0), at(s, 2, 0), at(s, 3, 0)];
        let s = draw_strip(4, &[Op::Save, Op::Scale(2.0, 1.0), Op::Rect(0.0, 0.0, 1.0, 1.0), Op::Restore, Op::Fill]);
        assert_eq!(row(&s), [black, black, none, none], "scaled as built");
        let s = draw_strip(4, &[Op::Rect(0.0, 0.0, 1.0, 1.0), Op::Scale(2.0, 1.0), Op::Fill]);
        assert_eq!(row(&s), [black, none, none, none], "not scaled at the fill");
        // The moveTo under scale(0, 1) is ignored, not taken to x 0: the lines after it start the
        // subpath, a triangle in the last pixel alone.
        let ops = [
            Op::Save,
            Op::Scale(0.0, 1.0),
            Op::MoveTo(3.0, 0.0),
            Op::Restore,
            Op::LineTo(4.0, 0.0),
            Op::LineTo(4.0, 1.0),
            Op::LineTo(3.0, 1.0),
            Op::Fill,
        ];
        let s = draw_strip(4, &ops);
        assert_eq!(row(&s)[..3], [none; 3], "ignored under a factor of 0");
        // A line down x = 4 on a 12-wide canvas, stroked 2 wide after scale(2, 1): x 2 to 6 there.
        let mut s = Surface::new(12, 1);
        for op in [
            Op::MoveTo(4.0, -1.0),
            Op::LineTo(4.0, 2.0),
            Op::Set(Prop::LineWidth, Value::Num(2.0)),
            Op::Scale(2.0, 1.0),
            Op::Stroke,
        ] {
            s.apply(&op, &mut NoImages, &mut crate::Fonts::none());
        }
        let covered: Vec<u32> = (0..12).filter(|&x| at(&s, x, 0)[3] > 0).collect();
        assert_eq!(
            covered,
            vec![2, 3, 4, 5],
            "the line where it was built, its width scaled by the stroke's transform"
        );
        // An arc built under a scale is the ellipse it makes.
        let mut s = Surface::new(12, 6);
        for op in
            [Op::Scale(3.0, 1.0), Op::Arc(2.0, 3.0, 1.5, 0.0, std::f64::consts::TAU), Op::Scale(0.5, 1.0), Op::Fill]
        {
            s.apply(&op, &mut NoImages, &mut crate::Fonts::none());
        }
        let covered: Vec<u32> = (0..12).filter(|&x| at(&s, x, 3)[3] > 0).collect();
        assert_eq!(covered, (1..=10).collect::<Vec<_>>(), "x 1.5 to 10.5");
        assert_eq!((at(&s, 6, 0)[3], at(&s, 6, 5)[3]), (0, 0), "y 1.5 to 4.5: a radius of 1.5 that way");
        let area: f64 =
            (0..12).flat_map(|x| (0..6).map(move |y| (x, y))).map(|(x, y)| f64::from(at(&s, x, y)[3]) / 255.0).sum();
        let ellipse = std::f64::consts::PI * 4.5 * 1.5;
        assert!((area - ellipse).abs() < 0.3, "{area} px filled, the ellipse's {ellipse}");
    }

    /// Every operator over the shape's own box gives what it gives over the whole canvas, a shape's
    /// edges, a picture's and a shape half off the canvas included.
    #[test]
    fn an_operator_reaches_as_far_as_its_shape() {
        let picture = Pixmap::from_vec(
            (0..5 * 3 * 4).map(|i| if i % 4 == 3 { 255 } else { (i * 4) as u8 }).collect(),
            IntSize::from_wh(5, 3).unwrap(),
        )
        .unwrap();
        let path = |x: f32, y: f32, r: f32| PathBuilder::from_circle(x, y, r).unwrap();
        let shapes = || {
            [
                Shape::Region(path(9.3, 8.7, 4.2)),
                Shape::Region(path(-1.0, 14.0, 5.0)),
                Shape::Image(
                    picture.clone(),
                    Rect::from_xywh(3.25, 2.5, 10.0, 6.0).unwrap(),
                    Transform::from_row(2.0, 0.0, 0.0, 2.0, 3.25, 2.5),
                    FilterQuality::Bilinear,
                ),
            ]
        };
        let modes = "source-atop destination-over destination-out lighter xor multiply screen overlay darken \
                     lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation \
                     color luminosity source-in copy";
        for mode in modes.split_whitespace() {
            for (i, shape) in shapes().into_iter().enumerate() {
                let under = [
                    Op::Set(Prop::FillStyle, "rgba(200, 90, 40, 0.7)".into()),
                    Op::FillRect(2.0, 0.0, 9.0, 16.0),
                    Op::Set(Prop::GlobalCompositeOperation, mode.into()),
                    Op::Set(Prop::GlobalAlpha, Value::Num(0.8)),
                ];
                let mut s = draw(16, 16, &under);
                let colour = Some(Rgba { r: 0.2, g: 0.5, b: 0.9, a: 0.6 });
                let mut whole = s.pixmap.clone().unwrap();
                let mut layer = Pixmap::new(16, 16).unwrap();
                render(&mut layer, (0, 0), &shape, colour, 1.0);
                composite(&mut whole, &layer, 0, 0, &s.state);
                s.draw(shape, colour, false);
                let drawn = s.pixmap.unwrap();
                let most = drawn.data().iter().zip(whole.data()).map(|(a, b)| a.abs_diff(*b)).max();
                assert!(most <= Some(1), "{mode}, shape {i}: {most:?} apart");
            }
        }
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
