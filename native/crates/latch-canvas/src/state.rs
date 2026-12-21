//! The 2D context's drawing state, as the HTML standard keeps it, and what each property's setter
//! takes. A value a setter doesn't take is ignored, and the property keeps what it had.

use crate::color::{self, Rgba};
use crate::font::Font;
use latch_core::canvas::Prop;
use latch_value::Value;
use latch_value::number::{to_js_string, to_number};
use tiny_skia::BlendMode;

/// `textAlign`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextAlign {
    Start,
    End,
    Left,
    Right,
    Center,
}

/// `textBaseline`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextBaseline {
    Top,
    Hanging,
    Middle,
    Alphabetic,
    Ideographic,
    Bottom,
}

/// `imageSmoothingQuality`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Smoothing {
    Low,
    Medium,
    High,
}

/// What `save()` keeps and `restore()` puts back (no transform or clip: no node sets them).
#[derive(Debug, Clone, PartialEq)]
pub struct State {
    pub fill: Rgba,
    pub stroke: Rgba,
    pub line_width: f64,
    pub global_alpha: f64,
    pub composite: BlendMode,
    pub shadow_color: Rgba,
    pub shadow_blur: f64,
    /// `font`: a string the canvas doesn't take leaves it as it was.
    pub font: Font,
    pub text_align: TextAlign,
    pub text_baseline: TextBaseline,
    /// `imageSmoothingEnabled` (a boolean: any value taken as JavaScript's truthiness).
    pub smoothing: bool,
    pub smoothing_quality: Smoothing,
    /// The transform's scale (`scale(x, y)`, multiplied in): the only transform a node makes.
    pub scale: (f64, f64),
}

impl Default for State {
    fn default() -> Self {
        State {
            fill: Rgba::BLACK,
            stroke: Rgba::BLACK,
            line_width: 1.0,
            global_alpha: 1.0,
            composite: BlendMode::SourceOver,
            shadow_color: Rgba::TRANSPARENT,
            shadow_blur: 0.0,
            font: Font::default(),
            text_align: TextAlign::Start,
            text_baseline: TextBaseline::Alphabetic,
            smoothing: true,
            smoothing_quality: Smoothing::Low,
            scale: (1.0, 1.0),
        }
    }
}

impl State {
    /// `ctx[prop] = v`. Colours and keywords are strings to the browser (a number is its digits,
    /// which no colour is); numbers are `unrestricted double`s (ToNumber).
    pub fn set(&mut self, prop: Prop, v: &Value) {
        let colour = || color::parse(&to_js_string(v));
        let n = to_number(v);
        match prop {
            Prop::FillStyle => self.fill = colour().unwrap_or(self.fill),
            Prop::StrokeStyle => self.stroke = colour().unwrap_or(self.stroke),
            Prop::ShadowColor => self.shadow_color = colour().unwrap_or(self.shadow_color),
            Prop::LineWidth if n.is_finite() && n > 0.0 => self.line_width = n,
            Prop::GlobalAlpha if (0.0..=1.0).contains(&n) => self.global_alpha = n,
            Prop::ShadowBlur if n.is_finite() && n >= 0.0 => self.shadow_blur = n,
            Prop::GlobalCompositeOperation => self.composite = blend_mode(&to_js_string(v)).unwrap_or(self.composite),
            Prop::Font => self.font = Font::parse(&to_js_string(v)).unwrap_or_else(|| self.font.clone()),
            Prop::TextAlign => self.text_align = text_align(&to_js_string(v)).unwrap_or(self.text_align),
            Prop::TextBaseline => self.text_baseline = text_baseline(&to_js_string(v)).unwrap_or(self.text_baseline),
            Prop::ImageSmoothingEnabled => self.smoothing = v.truthy(),
            Prop::ImageSmoothingQuality => {
                self.smoothing_quality = match to_js_string(v).as_str() {
                    "low" => Smoothing::Low,
                    "medium" => Smoothing::Medium,
                    "high" => Smoothing::High,
                    _ => self.smoothing_quality,
                }
            }
            Prop::LineWidth | Prop::GlobalAlpha | Prop::ShadowBlur => {}
            // Strokes are butt-capped and miter-joined for now (the plan's layer 3).
            Prop::LineCap | Prop::LineJoin => {}
        }
    }
}

/// `globalCompositeOperation`'s keywords (case-sensitive, as the standard's enumerations are).
fn blend_mode(s: &str) -> Option<BlendMode> {
    Some(match s {
        "source-over" => BlendMode::SourceOver,
        "source-in" => BlendMode::SourceIn,
        "source-out" => BlendMode::SourceOut,
        "source-atop" => BlendMode::SourceAtop,
        "destination-over" => BlendMode::DestinationOver,
        "destination-in" => BlendMode::DestinationIn,
        "destination-out" => BlendMode::DestinationOut,
        "destination-atop" => BlendMode::DestinationAtop,
        "lighter" => BlendMode::Plus,
        "copy" => BlendMode::Source,
        "xor" => BlendMode::Xor,
        "multiply" => BlendMode::Multiply,
        "screen" => BlendMode::Screen,
        "overlay" => BlendMode::Overlay,
        "darken" => BlendMode::Darken,
        "lighten" => BlendMode::Lighten,
        "color-dodge" => BlendMode::ColorDodge,
        "color-burn" => BlendMode::ColorBurn,
        "hard-light" => BlendMode::HardLight,
        "soft-light" => BlendMode::SoftLight,
        "difference" => BlendMode::Difference,
        "exclusion" => BlendMode::Exclusion,
        "hue" => BlendMode::Hue,
        "saturation" => BlendMode::Saturation,
        "color" => BlendMode::Color,
        "luminosity" => BlendMode::Luminosity,
        _ => return None,
    })
}

fn text_align(s: &str) -> Option<TextAlign> {
    Some(match s {
        "start" => TextAlign::Start,
        "end" => TextAlign::End,
        "left" => TextAlign::Left,
        "right" => TextAlign::Right,
        "center" => TextAlign::Center,
        _ => return None,
    })
}

fn text_baseline(s: &str) -> Option<TextBaseline> {
    Some(match s {
        "top" => TextBaseline::Top,
        "hanging" => TextBaseline::Hanging,
        "middle" => TextBaseline::Middle,
        "alphabetic" => TextBaseline::Alphabetic,
        "ideographic" => TextBaseline::Ideographic,
        "bottom" => TextBaseline::Bottom,
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_a_setter_does_not_take_leaves_the_property() {
        let mut s = State::default();
        for v in [Value::Num(0.0), Value::Num(-1.0), Value::Num(f64::NAN), Value::Num(f64::INFINITY), "x".into()] {
            s.set(Prop::LineWidth, &v);
        }
        assert_eq!(s.line_width, 1.0);
        s.set(Prop::LineWidth, &"2.5".into());
        assert_eq!(s.line_width, 2.5);
        s.set(Prop::GlobalAlpha, &Value::Num(1.5));
        s.set(Prop::ShadowBlur, &Value::Num(-3.0));
        s.set(Prop::FillStyle, &"nope".into());
        s.set(Prop::FillStyle, &Value::Num(5.0));
        s.set(Prop::GlobalCompositeOperation, &"Multiply".into());
        s.set(Prop::TextAlign, &"middle".into());
        assert_eq!((s.global_alpha, s.shadow_blur, s.fill), (1.0, 0.0, Rgba::BLACK));
        assert_eq!((s.composite, s.text_align), (BlendMode::SourceOver, TextAlign::Start));
        s.set(Prop::ImageSmoothingQuality, &"HIGH".into());
        assert_eq!(s.smoothing_quality, Smoothing::Low);
        s.set(Prop::ImageSmoothingQuality, &"high".into());
        s.set(Prop::ImageSmoothingEnabled, &Value::Num(0.0));
        assert_eq!((s.smoothing_quality, s.smoothing), (Smoothing::High, false));
        s.set(Prop::ImageSmoothingEnabled, &"false".into());
        assert!(s.smoothing);
        s.set(Prop::GlobalAlpha, &Value::Num(0.0));
        s.set(Prop::GlobalCompositeOperation, &"lighter".into());
        assert_eq!((s.global_alpha, s.composite), (0.0, BlendMode::Plus));
    }
}
