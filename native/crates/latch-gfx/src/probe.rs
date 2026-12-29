//! Reading pixels back (`registry/visual/probe.ts`): Pixel At and Analyze Image draw their source
//! into a tiny target (`${id}_probe`) and read it back without holding up the frame, a frame or
//! two late. `registry/visual/pixel-at/node.ts` and `registry/visual/analyze-image/node.ts`.

use crate::fx::{UNSUPPORTED, VisualGc};
use crate::presets::{self, Preset};
use latch_core::gfx::{Reader, Shader, Uniform, UniformValue};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::Value;
use latch_value::number::{js_max, js_min};
use std::sync::LazyLock;

/// One pixel of the source, at (u_x, u_y) (`PICK`, its uniforms declared).
static PICK: LazyLock<&'static Preset> = LazyLock::new(|| presets::node_shader("pixel-at").expect("pixel-at's shader"));
/// The source shrunk to 64 × 64, each cell the average of 16 samples (`DOWNSAMPLE`).
static DOWNSAMPLE: LazyLock<&'static Preset> =
    LazyLock::new(|| presets::node_shader("analyze-image").expect("analyze-image's shader"));

/// Analyze Image's read size (`SIZE`).
const SIZE: u32 = 64;

/// `ProbeResult`: the bytes of a read that finished this frame (RGBA, bottom row first), whether
/// there was a source, and the error.
pub(crate) struct Probed {
    pub data: Option<Vec<u8>>,
    pub has_source: bool,
    pub error: Option<String>,
}

/// What `probeTexture` keeps for a node: the compiled shader (`compileFxMaterial` under
/// `${id}_probe`) and `probeState`, its reader and the size it reads.
#[derive(Default)]
pub(crate) struct Probe {
    shader: Option<Shader>,
    reader: Option<(Reader, u32, u32)>,
}

impl Probe {
    /// `probeTexture(ctx, w, h, code, uniforms, values)`.
    pub fn texture(&mut self, ctx: &mut Ctx<'_>, w: u32, h: u32, preset: &Preset, values: Vec<Uniform>) -> Probed {
        let input = ctx.inputs.get("source").cloned().unwrap_or(Value::Undefined);
        let key = format!("{}_probe", ctx.node_id);
        let node_id = ctx.node_id.to_owned();
        let gfx = ctx.net().and_then(|n| n.gfx());
        // `resolveEffectSource(ctx.nodeId, …)`: a camera's texture drawn on the node's canvas first.
        let resolved = gfx.and_then(|g| latch_core::gfx::effect_source(g, &node_id, &input).map(|(t, _, _)| (g, t)));
        let Some((g, input)) = resolved else {
            let error = input.truthy().then(|| UNSUPPORTED.to_owned());
            return Probed { data: None, has_source: false, error };
        };
        let shader = match self.shader {
            Some(s) => s,
            None => {
                let stage = preset.stages.last().expect("a probe has a stage");
                match g.compile(&stage.code, &preset.defs) {
                    Ok(s) => *self.shader.insert(s),
                    // Not kept: tried again next frame.
                    Err(e) => return Probed { data: None, has_source: true, error: Some(e) },
                }
            }
        };
        let mut uniforms = values;
        uniforms.push(Uniform { name: "iChannel0".into(), ty: "sampler2D", value: UniformValue::Texture(Some(input)) });
        let (fw, fh) = (f64::from(w), f64::from(h));
        g.render(shader, &uniforms, &key, Some(fw), Some(fh));
        let target = g.render_target(&key, fw, fh);
        let reader = match self.reader {
            Some((r, rw, rh)) if rw == w && rh == h => r,
            old => {
                if let Some((r, _, _)) = old {
                    g.reader_free(r);
                }
                let r = g.reader(w, h);
                self.reader = Some((r, w, h));
                r
            }
        };
        let data = g.reader_poll(reader);
        if let Some(t) = target {
            g.reader_read(reader, &t);
        }
        Probed { data, has_source: true, error: None }
    }

    /// `probeState`'s dispose (the reader's buffer freed), and the shader with it, on Stop.
    pub fn dispose(&mut self, net: &mut dyn Net) {
        let (reader, shader) = (self.reader.take(), self.shader.take());
        if let Some(g) = net.gfx() {
            if let Some((r, _, _)) = reader {
                g.reader_free(r);
            }
            if let Some(s) = shader {
                g.free(s);
            }
        }
    }
}

fn float(name: &str, v: f64) -> Uniform {
    Uniform { name: name.to_owned(), ty: "float", value: UniformValue::Num(v) }
}

fn error_value(e: Option<String>) -> Value {
    e.map_or(Value::Null, Value::from)
}

/// `Math.min(1, Math.max(0, v))`.
fn unit(v: f64) -> f64 {
    js_min(1.0, js_max(0.0, v))
}

/// Pixel At: the colour last read (`pixelAtState`), held until the next read lands.
#[derive(Default)]
pub struct PixelAt {
    probe: Probe,
    last: Option<[f64; 4]>,
}

impl Node for PixelAt {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let x = unit(ctx.num("x", 0.5));
        let y = unit(ctx.num("y", 0.5));
        let p = self.probe.texture(ctx, 1, 1, &PICK, vec![float("u_x", x), float("u_y", y)]);
        if let Some(d) = &p.data {
            self.last = Some([0, 1, 2, 3].map(|i| f64::from(d[i]) / 255.0));
        }
        let c = self.last.filter(|_| p.has_source).unwrap_or([0.0; 4]);
        let mut out = Outputs::new();
        out.insert("color".into(), Value::array(c.iter().map(|v| Value::Num(*v)).collect()));
        out.insert("r".into(), Value::Num(c[0]));
        out.insert("g".into(), Value::Num(c[1]));
        out.insert("b".into(), Value::Num(c[2]));
        out.insert("brightness".into(), Value::Num(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]));
        out.insert("_error".into(), error_value(p.error));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.last = None;
        self.probe.dispose(net);
    }
}

/// `ImageStats`.
#[derive(Debug, Clone, PartialEq)]
pub struct ImageStats {
    pub color: [f64; 3],
    pub brightness: f64,
    pub brightest_x: f64,
    pub brightest_y: f64,
}

/// `analyzePixels(data, w, h)` (analyze-image/logic.ts): `data` is w × h RGBA, bottom row first.
/// Each cell's luma is kept in a `Float32Array`, so it's rounded to f32 before it's compared.
pub fn analyze_pixels(data: &[u8], w: usize, h: usize) -> ImageStats {
    let n = w * h;
    let (mut r, mut g, mut b) = (0.0, 0.0, 0.0);
    let mut best = -1.0;
    let mut luma = vec![0.0f64; n];
    for (i, l) in luma.iter_mut().enumerate() {
        let red = f64::from(data[i * 4]) / 255.0;
        let green = f64::from(data[i * 4 + 1]) / 255.0;
        let blue = f64::from(data[i * 4 + 2]) / 255.0;
        r += red;
        g += green;
        b += blue;
        *l = f64::from((0.2126 * red + 0.7152 * green + 0.0722 * blue) as f32);
        if *l > best {
            best = *l;
        }
    }
    // The centre of every cell within 2% of the brightest.
    let (mut sx, mut sy, mut count) = (0.0, 0.0, 0.0);
    for (i, l) in luma.iter().enumerate() {
        if *l < best - 0.02 {
            continue;
        }
        sx += (i % w) as f64 + 0.5;
        sy += (i / w) as f64 + 0.5;
        count += 1.0;
    }
    let n = n as f64;
    let color = [r / n, g / n, b / n];
    ImageStats {
        color,
        brightness: 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2],
        brightest_x: sx / count / w as f64,
        brightest_y: sy / count / h as f64,
    }
}

/// Analyze Image: the summary last read (`analyzeState`), held until the next read lands.
#[derive(Default)]
pub struct AnalyzeImage {
    probe: Probe,
    stats: Option<ImageStats>,
}

impl Node for AnalyzeImage {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        ctx.shared::<VisualGc>();
        let p = self.probe.texture(ctx, SIZE, SIZE, &DOWNSAMPLE, Vec::new());
        if let Some(d) = &p.data {
            self.stats = Some(analyze_pixels(d, SIZE as usize, SIZE as usize));
        }
        let stats = self.stats.as_ref().filter(|_| p.has_source);
        let mut out = Outputs::new();
        let color = stats.map_or([0.0; 3], |s| s.color);
        out.insert("color".into(), Value::array(color.iter().map(|v| Value::Num(*v)).collect()));
        out.insert("brightness".into(), Value::Num(stats.map_or(0.0, |s| s.brightness)));
        out.insert("brightestX".into(), Value::Num(stats.map_or(0.5, |s| s.brightest_x)));
        out.insert("brightestY".into(), Value::Num(stats.map_or(0.5, |s| s.brightest_y)));
        out.insert("_error".into(), error_value(p.error));
        Ok(out)
    }

    fn dispose(&mut self, net: &mut dyn Net) {
        self.stats = None;
        self.probe.dispose(net);
    }
}

pub const NODES: &[Ported] = &[Ported::new::<PixelAt>("pixel-at"), Ported::new::<AnalyzeImage>("analyze-image")];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_shaders_load() {
        assert_eq!(PICK.defs.len(), 2);
        assert!(DOWNSAMPLE.uniforms.is_empty());
    }

    #[test]
    fn a_flat_picture_is_brightest_in_its_middle() {
        let px: Vec<u8> = [51u8, 102, 153, 255].repeat(16);
        let s = analyze_pixels(&px, 4, 4);
        assert_eq!((s.brightest_x, s.brightest_y), (0.5, 0.5));
        assert!((s.color[0] - 0.2).abs() < 1e-12);
    }
}
