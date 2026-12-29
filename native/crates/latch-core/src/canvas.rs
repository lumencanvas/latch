//! The 2D canvas as a node draws on it (an `HTMLCanvasElement` and its `CanvasRenderingContext2D`;
//! docs/agents/plans/CANVAS2D_2026-12-16.md, layer 2). What a node does to its canvas is kept as
//! [`Op`]s in the order made, values as the node gave them, and handed to the host's renderer
//! ([`Gfx`]'s `canvas_*` calls). The renderer draws them, or in a replay checks them against what
//! the browser was asked (tests/helpers/fakeCanvas.ts). What a browser makes of a value (an
//! invalid colour ignored, a negative blur) is the renderer's business, as it is the browser's.

use crate::gfx::Gfx;
use latch_value::Value;
use latch_value::number::to_uint32;

/// A canvas, as the host numbers them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct CanvasId(pub u64);

/// A context property a node sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Prop {
    FillStyle,
    StrokeStyle,
    LineWidth,
    LineCap,
    LineJoin,
    Font,
    TextAlign,
    TextBaseline,
    ShadowColor,
    ShadowBlur,
    GlobalAlpha,
    GlobalCompositeOperation,
    ImageSmoothingEnabled,
    ImageSmoothingQuality,
}

impl Prop {
    const ALL: [Prop; 14] = [
        Prop::FillStyle,
        Prop::StrokeStyle,
        Prop::LineWidth,
        Prop::LineCap,
        Prop::LineJoin,
        Prop::Font,
        Prop::TextAlign,
        Prop::TextBaseline,
        Prop::ShadowColor,
        Prop::ShadowBlur,
        Prop::GlobalAlpha,
        Prop::GlobalCompositeOperation,
        Prop::ImageSmoothingEnabled,
        Prop::ImageSmoothingQuality,
    ];

    /// The property of that name in JavaScript.
    pub fn named(name: &str) -> Option<Prop> {
        Prop::ALL.into_iter().find(|p| p.name() == name)
    }

    /// Its name in JavaScript.
    pub fn name(self) -> &'static str {
        match self {
            Prop::FillStyle => "fillStyle",
            Prop::StrokeStyle => "strokeStyle",
            Prop::LineWidth => "lineWidth",
            Prop::LineCap => "lineCap",
            Prop::LineJoin => "lineJoin",
            Prop::Font => "font",
            Prop::TextAlign => "textAlign",
            Prop::TextBaseline => "textBaseline",
            Prop::ShadowColor => "shadowColor",
            Prop::ShadowBlur => "shadowBlur",
            Prop::GlobalAlpha => "globalAlpha",
            Prop::GlobalCompositeOperation => "globalCompositeOperation",
            Prop::ImageSmoothingEnabled => "imageSmoothingEnabled",
            Prop::ImageSmoothingQuality => "imageSmoothingQuality",
        }
    }
}

/// One thing done to a canvas: the calls the overlay nodes make (the plan's census), arguments as
/// given. A method's optional arguments a node leaves out are left out here too.
#[derive(Debug, Clone, PartialEq)]
pub enum Op {
    /// `canvas.width = v`: the picture cleared and the context reset, as for `Height`.
    Width(f64),
    Height(f64),
    /// `ctx[prop] = v`.
    Set(Prop, Value),
    Save,
    Restore,
    FillRect(f64, f64, f64, f64),
    StrokeRect(f64, f64, f64, f64),
    ClearRect(f64, f64, f64, f64),
    BeginPath,
    ClosePath,
    MoveTo(f64, f64),
    LineTo(f64, f64),
    /// `arc(x, y, radius, startAngle, endAngle)`.
    Arc(f64, f64, f64, f64, f64),
    Rect(f64, f64, f64, f64),
    /// `roundRect(x, y, w, h, radius)`, one radius for every corner.
    RoundRect(f64, f64, f64, f64, f64),
    /// `setLineDash(segments)`: strokes dashed from now on, or solid again (`[]`).
    SetLineDash(Vec<f64>),
    Fill,
    Stroke,
    /// `fillText(text, x, y)`.
    FillText(String, f64, f64),
    /// `measureText(text)`: drawing nothing, but asked in order (the answer depends on the font).
    MeasureText(String),
    /// `drawImage(texture, dx, dy, dw, dh)`: a texture handle, scaled into the rectangle.
    DrawImage(Value, f64, f64, f64, f64),
    /// `drawImage(texture, dx, dy)`: a texture handle at its own size.
    DrawImageAt(Value, f64, f64),
    /// `drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh)`: the source's rectangle `[sx, sy, sw,
    /// sh]` (a `<video>` or a texture) scaled into the canvas's `[dx, dy, dw, dh]`.
    DrawImageCrop(Value, [f64; 4], [f64; 4]),
    /// `putImageData(image, dx, dy)` of pixels the node made: written as they are, at the corner.
    /// Logged as fakeCanvas logs it, by size and the FNV-1a of the bytes.
    PutImageData(std::sync::Arc<ImageData>, f64, f64),
    /// `putImageData(image, dx, dy)` of a texture read back (the scratch canvas's `getImageData`,
    /// which holds it): its pixels written as they are. Logged as fakeCanvas logs a readback, by
    /// the texture's handle.
    PutTexture(Value, f64, f64),
    /// `scale(x, y)`: what's drawn after, until a `restore`, scaled about the origin (Snapshot's
    /// mirror).
    Scale(f64, f64),
    /// Any other call, as logged (`[name, ...args]`): the code nodes' (crate latch-code's
    /// canvas.js), whose calls and arguments are the scripts' (a curve, a transform, a gradient,
    /// an argument that isn't a number). The raster reads it as a browser does.
    Raw(Value),
}

impl Op {
    /// As tests/helpers/fakeCanvas.ts logs it: `[name, ...args]`, `['set', prop, value]`.
    pub fn to_value(&self) -> Value {
        let n = Value::Num;
        let call = |name: &str, args: Vec<Value>| {
            let mut v = vec![Value::from(name)];
            v.extend(args);
            Value::array(v)
        };
        match self {
            Op::Width(w) => call("width", vec![n(*w)]),
            Op::Height(h) => call("height", vec![n(*h)]),
            Op::Set(p, v) => call("set", vec![p.name().into(), v.clone()]),
            Op::Save => call("save", vec![]),
            Op::Restore => call("restore", vec![]),
            Op::FillRect(x, y, w, h) => call("fillRect", vec![n(*x), n(*y), n(*w), n(*h)]),
            Op::StrokeRect(x, y, w, h) => call("strokeRect", vec![n(*x), n(*y), n(*w), n(*h)]),
            Op::ClearRect(x, y, w, h) => call("clearRect", vec![n(*x), n(*y), n(*w), n(*h)]),
            Op::BeginPath => call("beginPath", vec![]),
            Op::ClosePath => call("closePath", vec![]),
            Op::MoveTo(x, y) => call("moveTo", vec![n(*x), n(*y)]),
            Op::LineTo(x, y) => call("lineTo", vec![n(*x), n(*y)]),
            Op::Arc(x, y, r, a0, a1) => call("arc", vec![n(*x), n(*y), n(*r), n(*a0), n(*a1)]),
            Op::Rect(x, y, w, h) => call("rect", vec![n(*x), n(*y), n(*w), n(*h)]),
            Op::RoundRect(x, y, w, h, r) => call("roundRect", vec![n(*x), n(*y), n(*w), n(*h), n(*r)]),
            Op::SetLineDash(d) => call("setLineDash", vec![Value::array(d.iter().map(|v| n(*v)).collect())]),
            Op::Fill => call("fill", vec![]),
            Op::Stroke => call("stroke", vec![]),
            Op::FillText(t, x, y) => call("fillText", vec![t.as_str().into(), n(*x), n(*y)]),
            Op::MeasureText(t) => call("measureText", vec![t.as_str().into()]),
            Op::DrawImage(t, x, y, w, h) => call("drawImage", vec![t.clone(), n(*x), n(*y), n(*w), n(*h)]),
            Op::DrawImageAt(t, x, y) => call("drawImage", vec![t.clone(), n(*x), n(*y)]),
            Op::PutImageData(image, x, y) => {
                let mut m = latch_value::Map::new();
                m.insert("w".into(), n(f64::from(image.width)));
                m.insert("h".into(), n(f64::from(image.height)));
                m.insert("pixels".into(), Value::from(format!("{:08x}", crate::wav::fnv(&image.rgba))));
                call("putImageData", vec![Value::object(m), n(*x), n(*y)])
            }
            Op::PutTexture(t, x, y) => call("putImageData", vec![t.clone(), n(*x), n(*y)]),
            Op::DrawImageCrop(t, s, d) => {
                call("drawImage", std::iter::once(t.clone()).chain(s.iter().chain(d).map(|v| n(*v))).collect())
            }
            Op::Scale(x, y) => call("scale", vec![n(*x), n(*y)]),
            Op::Raw(v) => v.clone(),
        }
    }

    /// An op from its log form ([`Op::to_value`]): how a table of canvas cases writes them.
    pub fn from_value(v: &Value) -> Option<Op> {
        let Value::Array(a) = v else { return None };
        let (Value::Str(name), args) = a.split_first()? else { return None };
        let num = |i: usize| match args.get(i) {
            Some(Value::Num(x)) => Some(*x),
            _ => None,
        };
        let four = || Some((num(0)?, num(1)?, num(2)?, num(3)?));
        let text = || match args.first() {
            Some(Value::Str(t)) => Some(t.to_string()),
            _ => None,
        };
        let op = match (name.as_ref(), args.len()) {
            ("width", 1) => Op::Width(num(0)?),
            ("height", 1) => Op::Height(num(0)?),
            ("set", 2) => match &args[0] {
                Value::Str(p) => Op::Set(Prop::named(p)?, args[1].clone()),
                _ => return None,
            },
            ("save", 0) => Op::Save,
            ("restore", 0) => Op::Restore,
            ("fillRect", 4) => four().map(|(x, y, w, h)| Op::FillRect(x, y, w, h))?,
            ("strokeRect", 4) => four().map(|(x, y, w, h)| Op::StrokeRect(x, y, w, h))?,
            ("clearRect", 4) => four().map(|(x, y, w, h)| Op::ClearRect(x, y, w, h))?,
            ("beginPath", 0) => Op::BeginPath,
            ("closePath", 0) => Op::ClosePath,
            ("moveTo", 2) => Op::MoveTo(num(0)?, num(1)?),
            ("lineTo", 2) => Op::LineTo(num(0)?, num(1)?),
            ("arc", 5) => Op::Arc(num(0)?, num(1)?, num(2)?, num(3)?, num(4)?),
            ("rect", 4) => four().map(|(x, y, w, h)| Op::Rect(x, y, w, h))?,
            ("roundRect", 5) => Op::RoundRect(num(0)?, num(1)?, num(2)?, num(3)?, num(4)?),
            ("setLineDash", 1) => match &args[0] {
                Value::Array(d) => Op::SetLineDash(
                    d.iter()
                        .map(|v| match v {
                            Value::Num(x) => Some(*x),
                            _ => None,
                        })
                        .collect::<Option<Vec<f64>>>()?,
                ),
                _ => return None,
            },
            // A readback's pixels, logged by the texture they hold (pixels a script made log as an
            // object and stay raw).
            ("putImageData", 3) if matches!(args[0], Value::Opaque(_)) => {
                Op::PutTexture(args[0].clone(), num(1)?, num(2)?)
            }
            ("fill", 0) => Op::Fill,
            ("stroke", 0) => Op::Stroke,
            ("fillText", 3) => Op::FillText(text()?, num(1)?, num(2)?),
            ("measureText", 1) => Op::MeasureText(text()?),
            ("drawImage", 5) => Op::DrawImage(args[0].clone(), num(1)?, num(2)?, num(3)?, num(4)?),
            ("drawImage", 3) => Op::DrawImageAt(args[0].clone(), num(1)?, num(2)?),
            ("drawImage", 9) => Op::DrawImageCrop(
                args[0].clone(),
                [num(1)?, num(2)?, num(3)?, num(4)?],
                [num(5)?, num(6)?, num(7)?, num(8)?],
            ),
            ("scale", 2) => Op::Scale(num(0)?, num(1)?),
            _ => return None,
        };
        Some(op)
    }
}

/// Pixels read back from a canvas (`getImageData`): RGBA, unpremultiplied, top row first. `id` is
/// the host's number for the read, which a recording names it by (`image-data#<id>`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageData {
    pub id: u64,
    pub width: u32,
    pub height: u32,
    pub rgba: std::sync::Arc<[u8]>,
}

/// A `getImageData` argument as WebIDL's `[EnforceRange] long` takes it: a finite number in range,
/// truncated; anything else a `TypeError`, with Chrome's message (measured in Chrome 150).
fn enforce_long(v: f64) -> Result<i64, String> {
    let fail = |why: &str| format!("Failed to execute 'getImageData' on 'CanvasRenderingContext2D': {why}");
    if v.is_nan() {
        return Err(fail("Value is not of type 'long'."));
    }
    if v.is_infinite() {
        return Err(fail("Value is infinite and not of type 'long'."));
    }
    let t = v.trunc();
    if !(-2_147_483_648.0..=2_147_483_647.0).contains(&t) {
        return Err(fail("Value is outside the 'long' value range."));
    }
    Ok(t as i64)
}

/// `getImageData(sx, sy, sw, sh)`'s rectangle as Chrome takes the arguments: each an
/// `[EnforceRange] long`, a zero side refused (`IndexSizeError`), a negative one reading the other
/// way. `[x, y, w, h]` with both sides positive, or the message thrown.
pub fn image_data_rect(sx: f64, sy: f64, sw: f64, sh: f64) -> Result<[i64; 4], String> {
    let (x, y, w, h) = (enforce_long(sx)?, enforce_long(sy)?, enforce_long(sw)?, enforce_long(sh)?);
    let zero =
        |side: &str| format!("Failed to execute 'getImageData' on 'CanvasRenderingContext2D': The source {side} is 0.");
    if w == 0 {
        return Err(zero("width"));
    }
    if h == 0 {
        return Err(zero("height"));
    }
    Ok([if w < 0 { x + w } else { x }, if h < 0 { y + h } else { y }, w.abs(), h.abs()])
}

/// The largest read a canvas makes (bytes): a bound of ours, not Chrome's. Chrome 150 read
/// 5000 × 4000 and 16384 × 16384 (1 GiB) here, and refuses a read only when its allocator can't
/// make the `ImageData` (a `RangeError`, "Out of memory at ImageData creation"). Past the largest
/// read measured to work, native refuses with that message, and the recorder's fake does too.
pub const MAX_READ: i64 = 1 << 30;

/// `getImageData`'s rectangle as [`image_data_rect`] gives it, or Chrome's refusal, including a
/// read too large to make ([`MAX_READ`]).
pub fn read_rect(sx: f64, sy: f64, sw: f64, sh: f64) -> Result<[i64; 4], String> {
    image_data_rect(sx, sy, sw, sh).and_then(|r| {
        if r[2] * r[3] * 4 > MAX_READ {
            Err("Failed to execute 'getImageData' on 'CanvasRenderingContext2D': Out of memory at ImageData creation."
                .into())
        } else {
            Ok(r)
        }
    })
}

/// A canvas's `width` or `height` after setting `v`: WebIDL's `unsigned long` (ToUint32), and the
/// HTML standard's reflection, which keeps 0 to 2³¹ − 1 and puts anything above back to the default.
pub fn reflect_size(v: f64, default: u32) -> u32 {
    let u = to_uint32(v);
    if u > i32::MAX as u32 { default } else { u }
}

/// A node's canvas and its 2D context: its size, which the node reads back, and what was done to it
/// since it was last handed to the host.
#[derive(Debug)]
pub struct Canvas2d {
    id: CanvasId,
    width: u32,
    height: u32,
    pending: Vec<Op>,
}

impl Canvas2d {
    /// `document.createElement('canvas')`, which is 300 × 150, on the host's renderer for `owner`
    /// (the node whose texture it becomes); `None` from a renderer without a 2D canvas.
    pub fn new(g: &mut dyn Gfx, owner: &str) -> Option<Canvas2d> {
        let id = g.canvas_new(owner)?;
        Some(Canvas2d { id, width: 300, height: 150, pending: Vec::new() })
    }

    /// `new OffscreenCanvas(width, height)`, the sizes taken already (whole, in range): made at that
    /// size, which is no call of the node's ([`Gfx::canvas_new_sized`]).
    pub fn sized(g: &mut dyn Gfx, owner: &str, width: f64, height: f64) -> Option<Canvas2d> {
        let id = g.canvas_new_sized(owner, width, height)?;
        Some(Canvas2d { id, width: width as u32, height: height as u32, pending: Vec::new() })
    }

    /// An op as made, a size set ([`Op::Width`], [`Op::Height`]) as [`Canvas2d::set_width`] makes it.
    pub fn apply(&mut self, op: Op) {
        match op {
            Op::Width(v) => self.set_width(v),
            Op::Height(v) => self.set_height(v),
            op => self.op(op),
        }
    }

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    /// `canvas.width = v`.
    pub fn set_width(&mut self, v: f64) {
        self.width = reflect_size(v, 300);
        self.pending.push(Op::Width(v));
    }

    /// `canvas.height = v`.
    pub fn set_height(&mut self, v: f64) {
        self.height = reflect_size(v, 150);
        self.pending.push(Op::Height(v));
    }

    /// Anything else done to the context, in order.
    pub fn op(&mut self, op: Op) {
        self.pending.push(op);
    }

    /// `ctx[prop] = v`.
    pub fn set(&mut self, prop: Prop, v: impl Into<Value>) {
        self.pending.push(Op::Set(prop, v.into()));
    }

    /// What was done since the last hand-over, handed to the host (a read, an upload and a
    /// measure do it first). A node that only sizes a canvas between reads does it too, so the
    /// calls don't pile up.
    pub fn flush(&mut self, g: &mut dyn Gfx) {
        if !self.pending.is_empty() {
            g.canvas_draw(self.id, &self.pending);
            self.pending.clear();
        }
    }

    /// `measureText(text).width`, from the host, on the canvas as it stands.
    pub fn measure_text(&mut self, g: &mut dyn Gfx, text: &str) -> f64 {
        self.pending.push(Op::MeasureText(text.to_owned()));
        self.measure(g, text)
    }

    /// [`Canvas2d::measure_text`] for a call already made ([`Canvas2d::apply`]).
    pub fn measure(&mut self, g: &mut dyn Gfx, text: &str) -> f64 {
        self.flush(g);
        g.canvas_measure(self.id, text)
    }

    /// The canvas drawn into another (`drawImage(canvas, …)`), as `handle` names it there: handed
    /// over first ([`Gfx::canvas_drawn`]).
    pub fn drawn(&mut self, g: &mut dyn Gfx, handle: &Value) {
        self.flush(g);
        g.canvas_drawn(self.id, handle, self.width, self.height);
    }

    /// `getImageData(sx, sy, sw, sh)`: the pixels, from the host, of the canvas as it stands, or the
    /// message the browser throws for those arguments ([`image_data_rect`]). The host hears of a
    /// refused read too ([`Gfx::canvas_read`]).
    pub fn get_image_data(&mut self, g: &mut dyn Gfx, sx: f64, sy: f64, sw: f64, sh: f64) -> Result<ImageData, String> {
        let rect = read_rect(sx, sy, sw, sh);
        self.flush(g);
        let read = g.canvas_read(self.id, rect.as_ref().map(|r| *r).map_err(String::as_str));
        match (rect, read) {
            (Err(e), _) => Err(e),
            (Ok(_), Some(data)) => Ok(data),
            (Ok(r), None) => Ok(ImageData {
                id: 0,
                width: r[2] as u32,
                height: r[3] as u32,
                rgba: vec![0; (r[2] * r[3] * 4) as usize].into(),
            }),
        }
    }

    /// `canvas.toDataURL('image/png')`, from the host ([`Gfx::canvas_data_url`]): `data:,` for a
    /// canvas with a side of 0, as a browser gives, or from a host that can't read.
    pub fn to_data_url(&mut self, g: &mut dyn Gfx) -> String {
        if self.width == 0 || self.height == 0 {
            return "data:,".into();
        }
        self.flush(g);
        g.canvas_data_url(self.id, self.width, self.height).unwrap_or_else(|| "data:,".into())
    }

    /// The canvas uploaded (`createTexture`, then `updateTexture`): its texture.
    pub fn publish(&mut self, g: &mut dyn Gfx) -> Option<Value> {
        self.flush(g);
        g.canvas_publish(self.id, self.width, self.height)
    }

    /// The canvas and its texture freed (`disposeSurface`).
    pub fn free(self, g: &mut dyn Gfx) {
        g.canvas_free(self.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_reflect_as_the_html_standard_says() {
        assert_eq!(reflect_size(640.0, 300), 640);
        assert_eq!(reflect_size(0.0, 300), 0);
        assert_eq!(reflect_size(2.9, 300), 2);
        assert_eq!(reflect_size(f64::NAN, 300), 0);
        assert_eq!(reflect_size(-1.0, 300), 300);
        assert_eq!(reflect_size(2_147_483_647.0, 300), 2_147_483_647);
        assert_eq!(reflect_size(2_147_483_648.0, 150), 150);
        assert_eq!(reflect_size(4_294_967_296.0 + 7.0, 150), 7);
    }

    #[test]
    fn a_size_set_is_read_back_reflected_and_logged_as_set() {
        let mut c = Canvas2d { id: CanvasId(0), width: 300, height: 150, pending: Vec::new() };
        c.set_width(-1.0);
        c.set_height(2_147_483_648.0);
        assert_eq!((c.width(), c.height()), (300, 150));
        c.set_width(640.7);
        c.set_height(4_294_967_296.0 + 7.0);
        assert_eq!((c.width(), c.height()), (640, 7));
        let logged: Vec<Value> = c.pending.iter().map(Op::to_value).collect();
        assert_eq!(logged[0], Value::array(vec!["width".into(), Value::Num(-1.0)]));
        assert_eq!(logged[2], Value::array(vec!["width".into(), Value::Num(640.7)]));
    }

    #[test]
    fn image_data_arguments_are_taken_as_chrome_takes_them() {
        let msg = |why: &str| Err(format!("Failed to execute 'getImageData' on 'CanvasRenderingContext2D': {why}"));
        assert_eq!(image_data_rect(0.0, 0.0, 8.0, 4.0), Ok([0, 0, 8, 4]));
        assert_eq!(image_data_rect(5.0, 0.0, -2.0, 1.0), Ok([3, 0, 2, 1]));
        assert_eq!(image_data_rect(0.0, 0.0, 1.9, 1.0), Ok([0, 0, 1, 1]));
        assert_eq!(image_data_rect(0.0, 0.0, f64::NAN, 1.0), msg("Value is not of type 'long'."));
        assert_eq!(image_data_rect(0.0, 0.0, f64::NEG_INFINITY, 1.0), msg("Value is infinite and not of type 'long'."));
        assert_eq!(image_data_rect(0.0, 0.0, 3e9, 1.0), msg("Value is outside the 'long' value range."));
        assert_eq!(image_data_rect(0.0, 0.0, -0.5, 1.0), msg("The source width is 0."));
        assert_eq!(image_data_rect(0.0, 0.0, 2_147_483_647.5, 0.0), msg("The source height is 0."));
    }

    #[test]
    fn ops_log_as_the_fake_does() {
        let v = Op::Set(Prop::ShadowBlur, Value::Num(1.5)).to_value();
        assert_eq!(v, Value::array(vec!["set".into(), "shadowBlur".into(), Value::Num(1.5)]));
        let v = Op::Arc(1.0, 2.0, 3.0, 0.0, 6.0).to_value();
        assert_eq!(v, Value::array(vec!["arc".into(), 1.0.into(), 2.0.into(), 3.0.into(), 0.0.into(), 6.0.into()]));
    }

    #[test]
    fn ops_read_back_from_their_log_form() {
        let ops = [
            Op::Width(640.0),
            Op::Set(Prop::GlobalCompositeOperation, "xor".into()),
            Op::Save,
            Op::FillRect(1.0, 2.0, -3.0, 4.5),
            Op::Arc(1.0, 2.0, 3.0, 0.0, 6.0),
            Op::FillText("hi".into(), 1.0, 2.0),
            Op::MeasureText("hi".into()),
            Op::DrawImage("img".into(), 0.0, 0.0, 4.0, 3.0),
            Op::DrawImageAt("img".into(), -4.0, 0.0),
            Op::Scale(-1.0, 1.0),
        ];
        for op in ops {
            assert_eq!(Op::from_value(&op.to_value()), Some(op));
        }
        assert_eq!(Op::from_value(&Value::array(vec!["fill".into(), 1.0.into()])), None);
        assert_eq!(Op::from_value(&Value::array(vec!["set".into(), "nope".into(), 1.0.into()])), None);
    }
}
