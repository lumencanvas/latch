//! The shader renderer on wgpu (feature `gpu`): `ThreeShaderRenderer` for a native host
//! (docs/agents/plans/N4_GRAPHICS_2026-12.md §4). Metal on a Mac, Vulkan or GL elsewhere.
//!
//! A shader is wrapped as the browser wraps it and rewritten for naga ([`crate::glsl`]); its
//! uniform block is laid out from naga's own reflection. Render targets are RGBA8 with linear
//! filtering and clamped edges, as three makes them, kept by the bookkeeping every host shares
//! ([`Targets`]). Texel row 0 is the bottom of the picture, as in GL: the vertex stage flips y, so
//! a pass reads the one before it the right way up and `gl_FragCoord` counts from the bottom.
//!
//! `iMouse` reads the output pointer the host hands over each frame ([`Gfx::set_pointer`]), with
//! the click frame begun in `set_time` as `setTime` does. A host with windows attaches each one
//! with a [`WindowSlot`] and the renderer presents the output it shows, letterboxed over black as
//! the app's output window draws it.
//!
//! The overlays' 2D canvases are drawn on the CPU ([`Canvases`]). A canvas's texture is its picture
//! uploaded as three uploads a canvas (flipped, its alpha unpremultiplied as the canvas gives it),
//! and a texture a canvas draws is read back as `renderToCanvas` reads a render target (flipped
//! the right way up, its bytes taken as `ImageData`).
//!
//! Known differences from the browser: a size past the device's limit renders nothing (WebGL would
//! fail its own way).

use crate::glsl::{to_vulkan, wrap};
use latch_canvas::{Canvases, Image, Images};
use latch_core::canvas::{CanvasId, ImageData, Op};
use latch_core::gfx::{
    Effects, Gfx, Pixels, Reader, Shader, Targets, ThreeDraw, Uniform, UniformDef, UniformValue, render_size, texture,
    texture_name,
};
use latch_core::input::{PointerFrame, PointerState, shadertoy_mouse};
/// How 3D programs are built and kept ([`Renderer::three_programs`]).
pub use latch_three::programs::How as Programs;
use latch_value::Value;
use latch_value::number::to_int32;
use std::collections::HashMap;

pub(crate) const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

/// One triangle over the target. `uv` is (0, 0) at the bottom left, as on three's plane; y is
/// flipped so texel row 0 is v = 0.
/// How many of Texture to Data's pictures the renderer keeps for `image_data`: a node holds only
/// their names.
const TEXTURE_READS: usize = 4;

const VERTEX: &str = r"
struct VOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn main(@builtin(vertex_index) i: u32) -> VOut {
  var p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  var o: VOut;
  o.pos = vec4(p[i].x, -p[i].y, 0.0, 1.0);
  o.uv = (p[i] + 1.0) * 0.5;
  return o;
}";

/// The copy into a window: the texture letterboxed into the viewport, row 0 (its bottom) at the
/// bottom, so not flipped as a render into a target is. As the app shows a surface (`blitToCanvas`
/// premultiplies, the window's page is black): its colour times its alpha, over black.
const BLIT: &str = r"
struct VOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  var o: VOut;
  o.pos = vec4(p[i], 0.0, 1.0);
  o.uv = (p[i] + 1.0) * 0.5;
  return o;
}
@group(0) @binding(0) var t: texture_2d<f32>;
@group(0) @binding(1) var s: sampler;
@fragment fn fs(v: VOut) -> @location(0) vec4<f32> {
  let c = textureSample(t, s, v.uv);
  return vec4(c.rgb * c.a, 1.0);
}";

/// Render 3D's draw into its texture: three.c's rows are top first, these bottom first. For the
/// canvas, the colours un-premultiplied as the app's copy through a 2D canvas hands them on
/// (`clearRect`, `drawImage`, then three's upload of the canvas); a target's are as drawn.
const FLIP: &str = r"
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  return vec4(p[i], 0.0, 1.0);
}
@group(0) @binding(0) var t: texture_2d<f32>;
fn at(pos: vec4<f32>) -> vec4<f32> {
  let size = vec2<i32>(textureDimensions(t));
  return textureLoad(t, vec2<i32>(i32(pos.x), size.y - 1 - i32(pos.y)), 0);
}
@fragment fn copy(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  return at(pos);
}
@fragment fn unpremultiply(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  let c = at(pos);
  if (c.a == 0.0) {
    return vec4(0.0);
  }
  return vec4(min(c.rgb / c.a, vec3(1.0)), c.a);
}";

/// [`FLIP`]'s two passes.
struct Flips {
    layout: wgpu::BindGroupLayout,
    copy: wgpu::RenderPipeline,
    unpremultiply: wgpu::RenderPipeline,
}

impl Flips {
    fn new(device: &wgpu::Device) -> Flips {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("latch 3D flip"),
            source: wgpu::ShaderSource::Wgsl(FLIP.into()),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: false },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
                count: None,
            }],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = |entry: &str| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(entry),
                layout: Some(&pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    targets: &[Some(FORMAT.into())],
                }),
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                multiview_mask: None,
                cache: None,
            })
        };
        Flips { copy: pipeline("copy"), unpremultiply: pipeline("unpremultiply"), layout }
    }
}

/// `fitRect(aspect, w, h)` (services/output/windows.ts): the largest `aspect` rectangle inside
/// `w` × `h`, centred.
pub fn fit_rect(aspect: f64, w: u32, h: u32) -> (u32, u32, u32, u32) {
    if aspect.is_nan() || aspect <= 0.0 || w == 0 || h == 0 {
        return (0, 0, w, h);
    }
    let (fw, fh) = if f64::from(w) / f64::from(h) > aspect {
        ((f64::from(h) * aspect).round() as u32, h)
    } else {
        (w, (f64::from(w) / aspect).round() as u32)
    };
    ((w - fw.min(w)) / 2, (h - fh.min(h)) / 2, fw.min(w), fh.min(h))
}

/// Where a window is, as its host tells the renderer each frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowState {
    /// On screen, its drawable area this many pixels across and down.
    Open(u32, u32),
    /// There but not seen (minimised, covered, no area): nothing is drawn into it, as a browser
    /// stops a hidden page's animation frames.
    Hidden,
    /// Closed: the renderer lets its surface (and with it the window) go.
    Closed,
}

/// A host's window as the renderer sees it: what it shows is the renderer's business, where it is
/// and where the picture landed are the host's (its pointer maps through that).
pub trait WindowSlot: Send {
    fn state(&self) -> WindowState;
    /// The output was drawn at `rect` (`[left, top, width, height]`, pixels from the top left) in
    /// a window `size` pixels: the canvas a browser would have sized to the picture.
    fn drawn(&self, rect: [u32; 4], size: (u32, u32));
}

/// A window showing one output's surface (`latch run --window`).
struct Shown {
    /// The output it shows (a Main Output's or an Output Window's node id).
    id: String,
    slot: Box<dyn WindowSlot>,
    /// The window, until the device opens with a surface on it.
    pending: Option<(wgpu::SurfaceTarget<'static>, Box<dyn wgpu::wgt::WgpuHasDisplayHandle>)>,
    surface: Option<wgpu::Surface<'static>>,
    config: Option<wgpu::SurfaceConfiguration>,
}

impl Shown {
    /// Its drawable size, or 1 × 1 for a window not open (a surface can't be smaller).
    fn size(&self) -> (u32, u32) {
        match self.slot.state() {
            WindowState::Open(w, h) => (w.max(1), h.max(1)),
            _ => (1, 1),
        }
    }
}

struct Gpu {
    /// Kept for the windows' surfaces.
    instance: wgpu::Instance,
    adapter: wgpu::Adapter,
    device: wgpu::Device,
    queue: wgpu::Queue,
    vertex: wgpu::ShaderModule,
    sampler: wgpu::Sampler,
    blank: wgpu::TextureView,
    /// What a `samplerCube` reads: six opaque black faces, as WebGL reads three's empty cube
    /// (incomplete, so black). Nothing native makes a cube texture.
    blank_cube: wgpu::TextureView,
}

/// Where a uniform sits in the block.
struct Member {
    offset: u32,
    kind: naga::ScalarKind,
    comps: u32,
    stride: u32,
    count: u32,
}

struct Compiled {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    ubo_size: u64,
    /// By uniform name (a `bool` by its own name, not `<name>_i`).
    members: HashMap<String, Member>,
    samplers: Vec<String>,
    /// Which samplers are cubes.
    cubes: Vec<bool>,
    /// The material's uniform values: what the last render set, else the compile's defaults.
    values: HashMap<String, UniformValue>,
}

struct Tex {
    texture: wgpu::Texture,
    view: wgpu::TextureView,
}

#[derive(Default)]
pub struct Renderer {
    gpu: Option<Gpu>,
    tried: bool,
    targets: Targets,
    /// By [`Shader`] number; a freed one's slot is empty.
    shaders: Vec<Option<Compiled>>,
    textures: HashMap<String, Tex>,
    /// The effect materials' state, shared with the replay's bookkeeping.
    effects: Effects,
    /// Effect materials made with no GPU, so nodes can still set their uniforms.
    headless: u64,
    /// Pixel readers by number, each with the bytes of a read not yet polled.
    readers: HashMap<u64, Option<Vec<u8>>>,
    made_readers: u64,
    shown: Vec<Shown>,
    /// The copy into a window, by the window's format.
    blits: HashMap<wgpu::TextureFormat, (wgpu::RenderPipeline, wgpu::BindGroupLayout)>,
    /// The output pointer as the frame started (`getPointer()`), for `iMouse`.
    pointer: PointerState,
    /// `beginPointerFrame`'s state, and its answer this frame: a press since the last
    /// (`iMouse.w` positive).
    pointer_frame: PointerFrame,
    clicked: bool,
    /// The overlays' 2D canvases, and how many reads of them have been made.
    canvases: Canvases,
    canvas_reads: u64,
    /// The canvas reads by number, for what a node hands one to (`image_data`): each for as long as
    /// a node holds it (a snapshot may be printed minutes later).
    reads: HashMap<u64, (u32, u32, std::sync::Weak<[u8]>)>,
    /// The last of Texture to Data's.
    texture_reads: std::collections::VecDeque<ImageData>,
    /// The modules' canvases (`canvas_module`), kept for the session.
    module_canvases: HashMap<String, CanvasId>,
    /// Each camera's newest frame (size, rows bottom first as three uploads a video, and its
    /// number), and which frame each camera texture shows: `texture -> (camera, frame)`.
    camera_frames: HashMap<u32, (u32, u32, Vec<u8>, u64)>,
    camera_textures: HashMap<String, (u32, u64)>,
    /// Each loaded picture not yet made a texture: its size and rows, bottom first as three
    /// uploads an image (`flipY`).
    pictures: HashMap<u32, (u32, u32, Vec<u8>)>,
    /// Render 3D's draws (three.c, made on the first), the pass that copies each into its
    /// texture, and the nodes holding a canvas draw's texture (`three-<node>`), each with whether that
    /// picture was whole (nothing left out for a program still being built).
    three: Option<crate::gpu3d::Host>,
    three_programs: latch_three::programs::How,
    flips: Option<Flips>,
    three_owners: HashMap<String, bool>,
    /// A model's pictures, by the name its textures' `image` has: a glTF's `bitmap#<n>`, rows top
    /// first as three uploads them (`flipY` off), and an FBX's or a USD's `image#<n>`, bottom
    /// first. Each with whether a drawn texture has held it: one that has, once none does, is let
    /// go of.
    bitmaps: HashMap<String, (Tex, bool)>,
    /// How files this renderer loads itself are fetched (the host's), and the HDRIs loading or
    /// loaded (`HDRLoader`), by number: each filled by its load's thread.
    fetch: Option<latch_core::gfx::Fetch>,
    hdrs: HashMap<u64, HdrSlot>,
    made_hdrs: u64,
}

/// A load's slot, taken whatever a thread that panicked left in it.
fn lock<T>(m: &std::sync::Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// An HDRI's load: empty while on its way, then the picture or why it failed.
type HdrSlot = std::sync::Arc<std::sync::Mutex<Option<Result<crate::hdr::Hdr, String>>>>;

/// A failed shader, as ANGLE words one: `ERROR: <message>`.
fn error(msg: impl std::fmt::Display) -> String {
    let text = msg.to_string();
    let first = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("Shader compilation failed");
    format!("ERROR: {first}")
}

/// A uniform's starting value, as `compileShader` gives three's uniforms object.
fn default_value(d: &UniformDef) -> UniformValue {
    let nums = |v: &Value| match v {
        Value::Array(a) => a.iter().map(latch_value::number::to_number).collect(),
        _ => Vec::new(),
    };
    if let Some(count) = d.count {
        let comps = match d.ty.as_str() {
            "vec2" => 2.0,
            "vec4" => 4.0,
            "vec3" => 3.0,
            _ => 1.0,
        };
        let flat = nums(&d.default);
        let n = (count * comps).max(0.0) as usize;
        return UniformValue::Nums(
            (0..n).map(|i| flat.get(i).copied().filter(|x| *x != 0.0 && !x.is_nan()).unwrap_or(0.0)).collect(),
        );
    }
    match d.ty.as_str() {
        "float" | "int" => UniformValue::Num(match &d.default {
            Value::Undefined | Value::Null => 0.0,
            v => latch_value::number::to_number(v),
        }),
        "bool" => UniformValue::Bool(matches!(d.default, Value::Bool(true))),
        "vec2" | "vec3" | "vec4" => {
            let n = d.ty[3..].parse::<usize>().unwrap_or(4);
            let given = nums(&d.default);
            let fallback = if n == 4 { vec![0.0, 0.0, 0.0, 1.0] } else { vec![0.0; n] };
            UniformValue::Nums(if matches!(d.default, Value::Array(_)) { given } else { fallback })
        }
        _ => UniformValue::Texture(None),
    }
}

/// A value's numbers, for the block.
fn numbers(v: &UniformValue) -> Vec<f64> {
    match v {
        UniformValue::Num(n) => vec![*n],
        UniformValue::Bool(b) => vec![if *b { 1.0 } else { 0.0 }],
        UniformValue::Nums(ns) => ns.clone(),
        UniformValue::Texture(_) => Vec::new(),
    }
}

/// How a window's frames go to the screen. The flow is paced by the host's clock, so no window's
/// vsync may hold it up, nor hold up another window: Mailbox where offered (the latest frame,
/// never torn, never waited for); else, alone, Fifo (a frame waits for its own vsync, as a page's
/// animation frame does); else, among several, Immediate where offered, since each Fifo window
/// would wait out its own vsync in turn (measured on a Mac, two windows: 30 frames a second, not
/// 60). A composited desktop doesn't tear an Immediate window; a bare fullscreen one might.
fn present_mode(offered: &[wgpu::PresentMode], several: bool) -> wgpu::PresentMode {
    use wgpu::PresentMode::{Fifo, Immediate, Mailbox};
    if offered.contains(&Mailbox) {
        Mailbox
    } else if several && offered.contains(&Immediate) {
        Immediate
    } else {
        Fifo
    }
}

/// A window's surface set up to show bytes as they are (a browser shows a canvas's bytes as
/// sRGB): a format without the sRGB encode, as the window's own if it offers one, opaque.
/// `several`: it's one of several windows.
fn configure(
    adapter: &wgpu::Adapter,
    device: &wgpu::Device,
    surface: &wgpu::Surface<'static>,
    (w, h): (u32, u32),
    several: bool,
) -> Option<wgpu::SurfaceConfiguration> {
    let caps = surface.get_capabilities(adapter);
    let Some(format) = caps.formats.iter().copied().find(|f| !f.has_srgb_suffix()).or(caps.formats.first().copied())
    else {
        eprintln!("latch: the window can't be drawn into on this GPU");
        return None;
    };
    let config = wgpu::SurfaceConfiguration {
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        format,
        width: w.max(1),
        height: h.max(1),
        present_mode: present_mode(&caps.present_modes, several),
        desired_maximum_frame_latency: 2,
        // Every pixel written is opaque (over black, as the app's window page).
        alpha_mode: if caps.alpha_modes.contains(&wgpu::CompositeAlphaMode::Opaque) {
            wgpu::CompositeAlphaMode::Opaque
        } else {
            caps.alpha_modes.first().copied().unwrap_or(wgpu::CompositeAlphaMode::Auto)
        },
        color_space: wgpu::SurfaceColorSpace::Auto,
        // Written through a view without the sRGB encode, when only sRGB is offered.
        view_formats: if format.has_srgb_suffix() { vec![format.remove_srgb_suffix()] } else { Vec::new() },
    };
    surface.configure(device, &config);
    Some(config)
}

impl Renderer {
    /// How the 3D programs three.c's tables lack are built and kept, for a host that wants more than each where it's
    /// first drawn. Said before the first 3D draw.
    pub fn three_programs(&mut self, how: latch_three::programs::How) {
        self.three_programs = how;
    }

    /// The device, made on first use; `None` when the machine has none (said once).
    fn gpu(&mut self) -> Option<&Gpu> {
        if !self.tried {
            self.tried = true;
            self.gpu = pollster::block_on(Self::open(&mut self.shown));
            if self.gpu.is_none() {
                eprintln!("latch: no GPU adapter: visual nodes render nothing");
            }
        }
        self.gpu.as_ref()
    }

    /// The device, made for the windows if there are any (on one display: the first's handle
    /// serves them all).
    async fn open(shown: &mut [Shown]) -> Option<Gpu> {
        let mut display = None;
        let mut targets = Vec::new();
        for (i, s) in shown.iter_mut().enumerate() {
            if let Some((target, d)) = s.pending.take() {
                targets.push((i, target));
                display.get_or_insert(d);
            }
        }
        let instance = wgpu::Instance::new(match display {
            Some(d) => wgpu::InstanceDescriptor::new_with_display_handle(d),
            None => wgpu::InstanceDescriptor::new_without_display_handle(),
        });
        let mut surfaces = Vec::new();
        for (i, target) in targets {
            match instance.create_surface(target) {
                Ok(surface) => surfaces.push((i, surface)),
                Err(e) => eprintln!("latch: the window can't be drawn into: {e}"),
            }
        }
        let options =
            wgpu::RequestAdapterOptions { compatible_surface: surfaces.first().map(|(_, s)| s), ..Default::default() };
        let adapter = instance.request_adapter(&options).await.ok()?;
        // three.c filters 32-bit float textures where the adapter can, as r187 asks to.
        let features = adapter.features() & wgpu::Features::FLOAT32_FILTERABLE;
        // Textures as large as the GPU makes them (WebGL's MAX_TEXTURE_SIZE, 16384 on a Mac, where
        // wgpu's default asks 8192): a 16K HDRI, a large canvas.
        let required_limits = wgpu::Limits::default().using_resolution(adapter.limits());
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                required_features: features,
                required_limits,
                ..Default::default()
            })
            .await
            .ok()?;
        let several = shown.len() > 1;
        for (i, surface) in surfaces {
            if let Some(config) = configure(&adapter, &device, &surface, shown[i].size(), several) {
                shown[i].surface = Some(surface);
                shown[i].config = Some(config);
            }
        }
        let vertex = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("latch fullscreen"),
            source: wgpu::ShaderSource::Wgsl(VERTEX.into()),
        });
        // three's render targets: linear filtering, clamped to the edge, no mipmaps.
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        // The blank texture unbound samplers read: one opaque black texel.
        let blank = device.create_texture(&texture_desc(
            1,
            1,
            wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        ));
        queue.write_texture(
            blank.as_image_copy(),
            &[0, 0, 0, 255],
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(4), rows_per_image: None },
            wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
        );
        let blank = blank.create_view(&Default::default());
        let cube = device.create_texture(&wgpu::TextureDescriptor {
            size: wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 6 },
            ..texture_desc(1, 1, wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST)
        });
        queue.write_texture(
            cube.as_image_copy(),
            &[0, 0, 0, 255].repeat(6),
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(4), rows_per_image: Some(1) },
            wgpu::Extent3d { width: 1, height: 1, depth_or_array_layers: 6 },
        );
        let blank_cube = cube.create_view(&wgpu::TextureViewDescriptor {
            dimension: Some(wgpu::TextureViewDimension::Cube),
            ..Default::default()
        });
        Some(Gpu { instance, adapter, device, queue, vertex, sampler, blank, blank_cube })
    }

    /// Show output `id` in `window`, which `slot` reports on. Windows attached before the device
    /// opens get it made for them (on the first's display).
    pub fn attach<W>(&mut self, window: std::sync::Arc<W>, id: &str, slot: impl WindowSlot + 'static)
    where
        W: wgpu::rwh::HasWindowHandle + wgpu::rwh::HasDisplayHandle + std::fmt::Debug + Send + Sync + 'static,
    {
        let display: Box<dyn wgpu::wgt::WgpuHasDisplayHandle> = Box::new(window.clone());
        let target = wgpu::SurfaceTarget::from(window);
        let mut shown = Shown { id: id.to_owned(), slot: Box::new(slot), pending: None, surface: None, config: None };
        match self.gpu.as_ref() {
            Some(gpu) => match gpu.instance.create_surface(target) {
                Ok(surface) => {
                    // Windows already open keep their mode: a host opens its windows together.
                    let several = !self.shown.is_empty();
                    shown.config = configure(&gpu.adapter, &gpu.device, &surface, shown.size(), several);
                    shown.surface = shown.config.is_some().then_some(surface);
                }
                Err(e) => eprintln!("latch: the window can't be drawn into: {e}"),
            },
            None => shown.pending = Some((target, display)),
        }
        self.shown.push(shown);
    }

    /// Window `n`'s surface sized to it again, if it changed.
    fn fit_surface(&mut self, n: usize, force: bool) {
        let Some(shown) = self.shown.get_mut(n) else { return };
        let WindowState::Open(w, h) = shown.slot.state() else { return };
        if let (Some(gpu), Some(surface), Some(config)) = (self.gpu.as_ref(), &shown.surface, shown.config.as_mut())
            && w > 0
            && h > 0
            && (force || (w, h) != (config.width, config.height))
        {
            config.width = w;
            config.height = h;
            surface.configure(&gpu.device, config);
        }
    }

    /// The copy into a `format` target.
    fn blit(&mut self, format: wgpu::TextureFormat) -> Option<&(wgpu::RenderPipeline, wgpu::BindGroupLayout)> {
        let gpu = self.gpu.as_ref()?;
        Some(self.blits.entry(format).or_insert_with(|| {
            let device = &gpu.device;
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("latch window copy"),
                source: wgpu::ShaderSource::Wgsl(BLIT.into()),
            });
            let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: None,
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: true },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::FRAGMENT,
                        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                        count: None,
                    },
                ],
            });
            let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: None,
                bind_group_layouts: &[Some(&layout)],
                immediate_size: 0,
            });
            let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("latch window copy"),
                layout: Some(&pl),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs"),
                    buffers: &[],
                    compilation_options: Default::default(),
                },
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some("fs"),
                    targets: &[Some(format.into())],
                    compilation_options: Default::default(),
                }),
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                multiview_mask: None,
                cache: None,
            });
            (pipeline, layout)
        }))
    }

    /// Copy texture `source` (none: black) into `view`, a `format` target `w` × `h`, letterboxed
    /// as an output window draws its surface (`draw` in services/output/windows.ts).
    fn copy_into(
        &mut self,
        source: Option<&str>,
        view: &wgpu::TextureView,
        format: wgpu::TextureFormat,
        w: u32,
        h: u32,
    ) {
        self.blit(format);
        let (Some(gpu), Some((pipeline, layout))) = (self.gpu.as_ref(), self.blits.get(&format)) else { return };
        let tex = source.and_then(|n| self.textures.get(n));
        let mut enc = gpu.device.create_command_encoder(&Default::default());
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            if let Some(tex) = tex {
                let aspect = f64::from(tex.texture.width()) / f64::from(tex.texture.height());
                let (x, y, fw, fh) = fit_rect(aspect, w, h);
                if fw > 0 && fh > 0 {
                    let group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
                        label: None,
                        layout,
                        entries: &[
                            wgpu::BindGroupEntry {
                                binding: 0,
                                resource: wgpu::BindingResource::TextureView(&tex.view),
                            },
                            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&gpu.sampler) },
                        ],
                    });
                    pass.set_viewport(x as f32, y as f32, fw as f32, fh as f32, 0.0, 1.0);
                    pass.set_pipeline(pipeline);
                    pass.set_bind_group(0, &group, &[]);
                    pass.draw(0..3, 0..1);
                }
            }
        }
        gpu.queue.submit([enc.finish()]);
    }

    /// Show `texture` in window `n`.
    fn present(&mut self, n: usize, texture: Option<&Value>) {
        match self.shown.get(n).map(|s| s.slot.state()) {
            // Closed: let the surface (and with it the window) go.
            Some(WindowState::Closed) => {
                self.shown.remove(n);
                return;
            }
            // Not seen: no frame asked of it (a hidden window's can wait a long time for one).
            Some(WindowState::Hidden | WindowState::Open(0, _) | WindowState::Open(_, 0)) | None => return,
            Some(WindowState::Open(..)) => {}
        }
        let source = texture.and_then(texture_name).map(str::to_owned);
        // The device is made for the windows: open it now if no render has yet (an unwired
        // output still shows black).
        self.gpu();
        self.fit_surface(n, false);
        let Some(Shown { surface: Some(surface), config: Some(config), .. }) = self.shown.get(n) else { return };
        let frame = match surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(f) | wgpu::CurrentSurfaceTexture::Suboptimal(f) => f,
            wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost => {
                self.fit_surface(n, true);
                return;
            }
            _ => return, // hidden, or a frame that didn't come in time: the next one
        };
        let format = config.format.remove_srgb_suffix();
        let (w, h) = (config.width, config.height);
        // Where the picture lands: the letterboxed output (16:9 with none, as the fullscreen view
        // sizes its canvas).
        let aspect = match source.as_deref().and_then(|n| self.textures.get(n)) {
            Some(t) => f64::from(t.texture.width()) / f64::from(t.texture.height()),
            None => 16.0 / 9.0,
        };
        let (x, y, fw, fh) = fit_rect(aspect, w, h);
        self.shown[n].slot.drawn([x, y, fw, fh], (w, h));
        let view =
            frame.texture.create_view(&wgpu::TextureViewDescriptor { format: Some(format), ..Default::default() });
        self.copy_into(source.as_deref(), &view, format, w, h);
        if let Some(gpu) = self.gpu.as_ref() {
            gpu.queue.present(frame);
        }
    }

    /// A texture from outside the renderer (an upstream picture), its rows bottom first.
    pub fn upload(&mut self, name: &str, w: u32, h: u32, rgba: &[u8]) -> Value {
        self.targets.outside(name, f64::from(w), f64::from(h));
        self.put_texture(name, w, h, rgba);
        texture(name)
    }

    /// Texture `name` holding `rgba` (rows bottom first), made anew when its size changes. A
    /// picture with no area, or past the device's limit, leaves none: it samples as the blank one.
    fn put_texture(&mut self, name: &str, w: u32, h: u32, rgba: &[u8]) {
        let Some(gpu) = self.gpu() else { return };
        let max = gpu.device.limits().max_texture_dimension_2d;
        if w == 0 || h == 0 || w > max || h > max {
            self.textures.remove(name);
            return;
        }
        let gpu = self.gpu.as_ref().expect("opened above");
        if self.textures.get(name).is_none_or(|t| (t.texture.width(), t.texture.height()) != (w, h)) {
            let t = gpu.device.create_texture(&texture_desc(
                w,
                h,
                wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::COPY_SRC,
            ));
            let view = t.create_view(&Default::default());
            self.textures.insert(name.to_owned(), Tex { texture: t, view });
        }
        gpu.queue.write_texture(
            self.textures[name].texture.as_image_copy(),
            rgba,
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(w * 4), rows_per_image: None },
            wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        );
    }

    /// A model's picture `name` uploaded, its rows as given.
    fn keep_bitmap(&mut self, name: String, width: u32, height: u32, rgba: &[u8]) {
        self.put_texture(&name, width, height, rgba);
        if let Some(t) = self.textures.remove(&name) {
            self.bitmaps.insert(name, (t, false));
        }
    }

    /// A texture's pixels, RGBA8, rows bottom first (as WebGL's `readPixels` gives them).
    pub fn read(&mut self, v: &Value) -> Option<(u32, u32, Vec<u8>)> {
        let tex = self.textures.get(texture_name(v)?)?;
        read_texture(self.gpu.as_ref()?, &tex.texture)
    }

    /// Pixels read back, with the read's number, by which [`Gfx::image_data`] finds them.
    fn numbered(&mut self, width: u32, height: u32, rgba: Vec<u8>) -> ImageData {
        self.canvas_reads += 1;
        let read = ImageData { id: self.canvas_reads, width, height, rgba: rgba.into() };
        self.reads.retain(|_, (_, _, pixels)| pixels.strong_count() > 0);
        self.reads.insert(read.id, (width, height, std::sync::Arc::downgrade(&read.rgba)));
        read
    }

    /// A 3D draw's picture (`from`, rows top first) as texture `name`, as the app's canvas of it
    /// uploads: rows bottom first, its alpha divided out if it is `premultiplied`.
    fn keep_drawn(&mut self, name: &str, from: &wgpu::Texture, premultiplied: bool) -> Option<Value> {
        let Renderer { gpu, textures, targets, flips, .. } = self;
        let gpu = gpu.as_ref()?;
        let (w, h) = (from.width(), from.height());
        targets.outside(name, f64::from(w), f64::from(h));
        if textures.get(name).is_none_or(|t| (t.texture.width(), t.texture.height()) != (w, h)) {
            let t = gpu.device.create_texture(&texture_desc(
                w,
                h,
                wgpu::TextureUsages::RENDER_ATTACHMENT
                    | wgpu::TextureUsages::TEXTURE_BINDING
                    | wgpu::TextureUsages::COPY_SRC,
            ));
            let view = t.create_view(&Default::default());
            textures.insert(name.to_owned(), Tex { texture: t, view });
        }
        let flips = flips.get_or_insert_with(|| Flips::new(&gpu.device));
        let from = from.create_view(&Default::default());
        let bg = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &flips.layout,
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&from) }],
        });
        let mut enc = gpu.device.create_command_encoder(&Default::default());
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &textures[name].view,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(if premultiplied { &flips.unpremultiply } else { &flips.copy });
            pass.set_bind_group(0, &bg, &[]);
            pass.draw(0..3, 0..1);
        }
        gpu.queue.submit([enc.finish()]);
        Some(texture(name))
    }

    /// Drop the GPU textures of targets the bookkeeping freed.
    fn prune(&mut self) {
        let targets = &self.targets;
        self.textures.retain(|name, _| targets.holds(name));
    }

    /// A fragment shader as WebGL would get it (GLSL ES 1.0, wrapped), rewritten and built.
    fn compile_on(gpu: &Gpu, glsl1: &str, defs: &[UniformDef]) -> Result<Compiled, String> {
        let v = to_vulkan(glsl1);
        let module = naga::front::glsl::Frontend::default()
            .parse(&naga::front::glsl::Options::from(naga::ShaderStage::Fragment), &v.code)
            .map_err(|e| error(e.emit_to_string(&v.code)))?;
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module)
            .map_err(|e| error(e.emit_to_string(&v.code)))?;

        // The block's layout, from naga.
        let mut members = HashMap::new();
        let mut ubo_size = 0u64;
        for (_, var) in module.global_variables.iter() {
            if var.space != naga::AddressSpace::Uniform {
                continue;
            }
            let naga::TypeInner::Struct { members: ms, span } = &module.types[var.ty].inner else { continue };
            ubo_size = u64::from(*span);
            for m in ms {
                let name = m.name.clone().unwrap_or_default();
                let name = match name.strip_suffix("_i") {
                    Some(b) if v.bools.iter().any(|x| x == b) => b.to_owned(),
                    _ => name,
                };
                let (kind, comps, stride, count) = match &module.types[m.ty].inner {
                    naga::TypeInner::Scalar(s) => (s.kind, 1, 4, 1),
                    naga::TypeInner::Vector { size, scalar } => (scalar.kind, *size as u32, 0, 1),
                    naga::TypeInner::Array { base, size: naga::ArraySize::Constant(n), stride } => {
                        match &module.types[*base].inner {
                            naga::TypeInner::Scalar(s) => (s.kind, 1, *stride, n.get()),
                            naga::TypeInner::Vector { size, scalar } => (scalar.kind, *size as u32, *stride, n.get()),
                            t => return Err(error(format!("uniform {name}: an array of {t:?}"))),
                        }
                    }
                    t => return Err(error(format!("uniform {name}: {t:?}"))),
                };
                members.insert(name, Member { offset: m.offset, kind, comps, stride, count });
            }
        }

        let vis = wgpu::ShaderStages::FRAGMENT;
        let mut entries = Vec::new();
        if ubo_size > 0 {
            entries.push(wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: vis,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            });
        }
        for (i, cube) in (0..).zip(&v.cubes) {
            entries.push(wgpu::BindGroupLayoutEntry {
                binding: 1 + 2 * i,
                visibility: vis,
                ty: wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: if *cube {
                        wgpu::TextureViewDimension::Cube
                    } else {
                        wgpu::TextureViewDimension::D2
                    },
                    multisampled: false,
                },
                count: None,
            });
            entries.push(wgpu::BindGroupLayoutEntry {
                binding: 2 + 2 * i,
                visibility: vis,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            });
        }
        let device = &gpu.device;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &entries });
        let fragment = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: None,
            source: wgpu::ShaderSource::Naga(std::borrow::Cow::Owned(module)),
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: None,
            layout: Some(&pl),
            vertex: wgpu::VertexState {
                module: &gpu.vertex,
                entry_point: Some("main"),
                buffers: &[],
                compilation_options: Default::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &fragment,
                entry_point: Some("main"),
                targets: &[Some(FORMAT.into())],
                compilation_options: Default::default(),
            }),
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        if let Some(e) = pollster::block_on(scope.pop()) {
            return Err(error(e));
        }

        let mut values = HashMap::new();
        for d in defs {
            values.insert(d.name.clone(), default_value(d));
        }
        Ok(Compiled { pipeline, layout, ubo_size, members, samplers: v.samplers, cubes: v.cubes, values })
    }
}

/// `t`'s pixels, RGBA8, rows bottom first.
fn read_texture(gpu: &Gpu, t: &wgpu::Texture) -> Option<(u32, u32, Vec<u8>)> {
    let (w, h) = (t.width(), t.height());
    let row = (w * 4).div_ceil(256) * 256;
    let buf = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: u64::from(row * h),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut enc = gpu.device.create_command_encoder(&Default::default());
    enc.copy_texture_to_buffer(
        t.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buf,
            layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(row), rows_per_image: None },
        },
        wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
    );
    gpu.queue.submit([enc.finish()]);
    buf.slice(..).map_async(wgpu::MapMode::Read, |_| {});
    gpu.device.poll(wgpu::PollType::wait_indefinitely()).ok()?;
    let data = buf.slice(..).get_mapped_range().ok()?.to_vec();
    let out = data.chunks(row as usize).flat_map(|r| r[..(w * 4) as usize].iter().copied()).collect();
    Some((w, h, out))
}

/// Rows in the other order (bottom first to top first, or back).
fn flip_rows(rgba: &[u8], w: u32) -> Vec<u8> {
    if w == 0 {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(rgba.len());
    for row in rgba.chunks_exact(w as usize * 4).rev() {
        out.extend_from_slice(row);
    }
    out
}

/// What a canvas draws that the renderer holds (a render target, an upload), read back as
/// `renderToCanvas` reads a target: the right way up, its bytes as `ImageData` takes them.
struct Readback<'a> {
    gpu: Option<&'a Gpu>,
    textures: &'a HashMap<String, Tex>,
    /// The cameras' newest frames, for a `<video>` drawn (`video#<n>`, Webcam Snapshot).
    cameras: &'a HashMap<u32, (u32, u32, Vec<u8>, u64)>,
}

impl Images for Readback<'_> {
    fn image(&mut self, source: &Value) -> Option<Image> {
        if let Value::Opaque(h) = source
            && let Some(n) = h.strip_prefix("handle:video#")
        {
            // Kept bottom row first, as three uploads a video; a canvas draws it the right way up.
            let (width, height, rows, _) = self.cameras.get(&n.parse().ok()?)?;
            return Some(Image { width: *width, height: *height, rgba: flip_rows(rows, *width) });
        }
        let tex = self.textures.get(texture_name(source)?)?;
        let (width, height, rgba) = read_texture(self.gpu?, &tex.texture)?;
        Some(Image { width, height, rgba: flip_rows(&rgba, width) })
    }
}

fn texture_desc(w: u32, h: u32, usage: wgpu::TextureUsages) -> wgpu::TextureDescriptor<'static> {
    wgpu::TextureDescriptor {
        label: None,
        size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: FORMAT,
        usage,
        // An sRGB map's view (3D's maps decode by their format, as WebGL's sRGB textures do).
        view_formats: &[wgpu::TextureFormat::Rgba8UnormSrgb],
        texture_binding_view_dimension: None,
    }
}

/// The block's bytes for these values.
fn block(c: &Compiled) -> Vec<u8> {
    let mut ubo = vec![0u8; c.ubo_size as usize];
    for (name, m) in &c.members {
        let Some(v) = c.values.get(name) else { continue };
        let nums = numbers(v);
        for e in 0..m.count {
            for k in 0..m.comps {
                let x = nums.get((e * m.comps + k) as usize).copied().unwrap_or(0.0);
                let at = (m.offset + e * m.stride + k * 4) as usize;
                let bytes = match m.kind {
                    naga::ScalarKind::Float => (x as f32).to_le_bytes(),
                    naga::ScalarKind::Sint => to_int32(x).to_le_bytes(),
                    naga::ScalarKind::Uint => (to_int32(x) as u32).to_le_bytes(),
                    _ => u32::from(x != 0.0 && !x.is_nan()).to_le_bytes(),
                };
                if let Some(slot) = ubo.get_mut(at..at + 4) {
                    slot.copy_from_slice(&bytes);
                }
            }
        }
    }
    ubo
}

impl Gfx for Renderer {
    fn set_time(&mut self, t: f64) {
        self.targets.time = t;
        self.clicked = self.pointer_frame.begin(self.pointer.presses, t);
    }

    fn set_pointer(&mut self, pointer: &PointerState) {
        self.pointer.clone_from(pointer);
    }

    fn compile_shader(
        &mut self,
        code: &str,
        vertex: Option<&str>,
        shadertoy: bool,
        defs: &[UniformDef],
    ) -> Result<Shader, String> {
        let Some(gpu) = self.gpu() else { return Ok(Shader(u64::MAX)) };
        // three's vertex stage (its built-in attributes and matrices) isn't here yet: the plan's
        // renderer gaps (docs/agents/plans/RUST_REMAINING_2026-12-15.md).
        if vertex.is_some() {
            return Err(error("a custom vertex shader isn't supported natively yet"));
        }
        let compiled = Self::compile_on(gpu, &wrap(code, shadertoy, defs), defs)?;
        self.shaders.push(Some(compiled));
        Ok(Shader(self.shaders.len() as u64 - 1))
    }

    fn render(
        &mut self,
        shader: Shader,
        uniforms: &[Uniform],
        id: &str,
        width: Option<f64>,
        height: Option<f64>,
    ) -> Option<Value> {
        self.gpu()?;
        let targets = &self.targets;
        let (w, h) = render_size(width, height, self.effects.u_texture_size(shader, |t| targets.size(t)));
        let (tex, created) = self.targets.target(id, w, h);
        let name = texture_name(&tex).expect("a texture").to_owned();
        if created {
            self.prune();
        }
        let gpu = self.gpu.as_ref().expect("opened above");
        let max = f64::from(gpu.device.limits().max_texture_dimension_2d);
        let drawable = |x: f64| (1.0..=max).contains(&x) && x.fract() == 0.0;
        // runImageFx rounds every size to a whole number of at least 1; past the device's limit
        // there's no target, and the render draws nothing.
        if created && drawable(w) && drawable(h) {
            let t = gpu.device.create_texture(&texture_desc(
                w as u32,
                h as u32,
                wgpu::TextureUsages::RENDER_ATTACHMENT
                    | wgpu::TextureUsages::TEXTURE_BINDING
                    | wgpu::TextureUsages::COPY_SRC,
            ));
            let view = t.create_view(&Default::default());
            self.textures.insert(name.clone(), Tex { texture: t, view });
        }
        let (time, frame) = (self.targets.time, self.targets.frame);
        self.targets.frame += 1.0;
        // `shadertoyMouse(getPointer(), clicked, w, h)`, in this render's pixels.
        let mouse = shadertoy_mouse(&self.pointer, self.clicked, w, h);
        let Some(c) = self.shaders.get_mut(shader.0 as usize).and_then(Option::as_mut) else { return Some(tex) };
        if self.effects.uniforms(shader).is_some() {
            // An effect material: the built-ins it declares, over what nodes left on it.
            self.effects.set_builtins(shader, time, frame, w, h, mouse);
            let state = self.effects.uniforms(shader).unwrap_or_default();
            c.values = state.iter().map(|u| (u.name.clone(), u.value.clone())).collect();
        } else {
            // The renderer's own uniforms, then the channels reset to blank, then the node's.
            for (k, v) in [
                ("iTime", UniformValue::Num(time)),
                ("iResolution", UniformValue::Nums(vec![w, h])),
                ("iMouse", UniformValue::Nums(mouse.to_vec())),
                ("iFrame", UniformValue::Num(frame)),
                ("u_time", UniformValue::Num(time)),
                ("u_resolution", UniformValue::Nums(vec![w, h])),
                ("u_mouse", UniformValue::Nums(mouse.to_vec())),
                ("u_frame", UniformValue::Num(frame)),
            ] {
                c.values.insert(k.to_owned(), v);
            }
            for ch in ["iChannel0", "iChannel1", "iChannel2", "iChannel3"] {
                c.values.insert(ch.to_owned(), UniformValue::Texture(None));
            }
            for u in uniforms {
                c.values.insert(u.name.clone(), u.value.clone());
            }
        }
        let Some(target) = self.textures.get(&name) else { return Some(tex) };

        let ubo = block(c);
        let buf = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: (ubo.len() as u64).max(16),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        gpu.queue.write_buffer(&buf, 0, &ubo);
        let mut entries = Vec::new();
        if c.ubo_size > 0 {
            entries.push(wgpu::BindGroupEntry { binding: 0, resource: buf.as_entire_binding() });
        }
        for (i, s) in c.samplers.iter().enumerate() {
            // A texture bound to the pass writing it would be a feedback loop: blank, as WebGL
            // refuses to read it.
            let view = match c.values.get(s) {
                _ if c.cubes[i] => &gpu.blank_cube,
                Some(UniformValue::Texture(Some(v))) => texture_name(v)
                    .filter(|n| *n != name)
                    .and_then(|n| self.textures.get(n))
                    .map_or(&gpu.blank, |t| &t.view),
                _ => &gpu.blank,
            };
            entries.push(wgpu::BindGroupEntry {
                binding: 1 + 2 * i as u32,
                resource: wgpu::BindingResource::TextureView(view),
            });
            entries.push(wgpu::BindGroupEntry {
                binding: 2 + 2 * i as u32,
                resource: wgpu::BindingResource::Sampler(&gpu.sampler),
            });
        }
        let bg = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &c.layout,
            entries: &entries,
        });
        let mut enc = gpu.device.create_command_encoder(&Default::default());
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &target.view,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&c.pipeline);
            pass.set_bind_group(0, &bg, &[]);
            pass.draw(0..3, 0..1);
        }
        gpu.queue.submit([enc.finish()]);
        Some(tex)
    }

    fn show(&mut self, id: &str, texture: Option<&Value>) {
        if let Some(n) = self.shown.iter().position(|s| s.id == id) {
            self.present(n, texture);
        }
    }

    fn texture_size(&self, v: &Value) -> Option<(f64, f64)> {
        self.targets.size(v)
    }

    fn texture_video(&self, v: &Value) -> Option<Value> {
        self.targets.video_of(v)
    }

    fn effect_canvases(&mut self) -> Option<&mut latch_core::gfx::EffectCanvases> {
        Some(&mut self.targets.effect_canvases)
    }

    fn gc_render_targets(&mut self, owned: &dyn Fn(&str) -> bool) {
        self.targets.gc(owned);
        let gone: Vec<String> = self.three_owners.keys().filter(|o| !owned(o)).cloned().collect();
        for owner in gone {
            self.targets.outside_freed(&format!("three-{owner}"));
            self.targets.outside_freed(&format!("threedepth-{owner}"));
            self.three_owners.remove(&owner);
        }
        self.prune();
    }

    /// Environment 3D's PMREM (`env3d`): made with the 3D host, on this device.
    fn three_environment(&mut self, env: &latch_core::gfx::ThreeEnv) -> u64 {
        if self.gpu().is_none() {
            return 0;
        }
        let hdr = match env.from {
            latch_core::gfx::EnvFrom::Equirect(n) => self.hdrs.get(&n).and_then(|s| match &*lock(s) {
                Some(Ok(h)) => Some(h.clone()),
                _ => None,
            }),
            _ => None,
        };
        let Renderer { gpu, three, three_programs, .. } = self;
        let Some(gpu) = gpu.as_ref() else { return 0 };
        let host = three.get_or_insert_with(|| crate::gpu3d::Host::new(&gpu.device, &gpu.queue, three_programs));
        host.environment(&gpu.device, &gpu.queue, env, hdr.as_ref())
    }

    fn set_fetch(&mut self, fetch: latch_core::gfx::Fetch) {
        self.fetch = Some(fetch);
    }

    /// The file fetched and read (`HDRLoader.parse`) on a thread of its own.
    fn three_hdr_load(&mut self, url: &str) -> u64 {
        self.made_hdrs += 1;
        let slot = HdrSlot::default();
        self.hdrs.insert(self.made_hdrs, slot.clone());
        let (fetch, url) = (self.fetch.clone(), url.to_owned());
        std::thread::spawn(move || {
            let read = match fetch {
                Some(f) => f(&url).and_then(|bytes| crate::hdr::parse(&bytes)),
                None => Err("Failed to fetch".into()),
            };
            *lock(&slot) = Some(read);
        });
        self.made_hdrs
    }

    fn three_hdr_loaded(&mut self, load: u64) -> Option<Result<[f64; 2], String>> {
        let Some(slot) = self.hdrs.get(&load) else { return Some(Err("Failed to fetch".into())) };
        let answer = match &*lock(slot) {
            None => return None,
            Some(Ok(h)) => Ok([f64::from(h.width), f64::from(h.height)]),
            Some(Err(e)) => Err(e.clone()),
        };
        if answer.is_err() {
            self.hdrs.remove(&load);
        }
        Some(answer)
    }

    fn three_hdr_free(&mut self, load: u64) {
        self.hdrs.remove(&load);
    }

    /// Let go of now: the thread fills a slot no one holds.
    fn three_hdr_forget(&mut self, load: u64) {
        self.hdrs.remove(&load);
    }

    fn three_environment_free(&mut self, env: u64) {
        if let Some(host) = self.three.as_mut() {
            host.environment_free(env);
        }
    }

    /// Render 3D's draw (`gpu3d`): into the node's own canvas texture (`three-<node>`), and its depth,
    /// when wanted, into another (`threedepth-<node>`).
    fn three_render(&mut self, d: &ThreeDraw<'_>) -> Option<(Value, Option<Value>)> {
        // A canvas's side: a whole number of pixels, at least 1.
        let side = |v: &Value| {
            let x = latch_value::number::to_number(v);
            if x.is_finite() && x >= 1.0 { x.floor() } else { 1.0 }
        };
        let (w, h) = (side(&d.size[0]), side(&d.size[1]));
        self.gpu()?;
        let Renderer { gpu, three, three_programs, textures, bitmaps, .. } = self;
        let gpu = gpu.as_ref()?;
        let max = f64::from(gpu.device.limits().max_texture_dimension_2d);
        if w > max || h > max {
            return None;
        }
        let host = three.get_or_insert_with(|| crate::gpu3d::Host::new(&gpu.device, &gpu.queue, three_programs));
        let pictures = textures
            .iter()
            .map(|(k, t)| (k.clone(), (t.texture.clone(), t.view.clone())))
            .chain(bitmaps.iter().map(|(name, (t, _))| (name.clone(), (t.texture.clone(), t.view.clone()))))
            .collect();
        let drawn = host.draw(&gpu.device, &gpu.queue, d, w as u32, h as u32, pictures);
        let held = host.bitmaps_held(d.three);
        bitmaps.retain(|name, (_, seen)| {
            let now = held.contains(name);
            let keep = now || !*seen;
            *seen |= now;
            keep
        });
        let crate::gpu3d::Drawn { picture, depth, whole } = drawn?;
        let (shown, name) = (format!("three-{}", d.owner), format!("threedepth-{}", d.owner));
        // Something in it waits for its program: the last whole picture stays until it's there. (With none yet, what
        // there is shows.)
        if !whole && self.three_owners.get(d.owner) == Some(&true) {
            let has = |name: &String| self.textures.contains_key(name);
            if has(&shown) && (depth.is_none() || has(&name)) {
                return Some((texture(&shown), depth.map(|_| texture(&name))));
            }
        }
        self.three_owners.insert(d.owner.to_owned(), whole);
        let shown = self.keep_drawn(&shown, &picture, true)?;
        let depth = match depth {
            Some(depth) => Some(self.keep_drawn(&name, &depth, false)?),
            None => {
                self.targets.outside_freed(&name);
                self.textures.remove(&name);
                None
            }
        };
        Some((shown, depth))
    }

    fn delete_render_target(&mut self, id: &str) {
        self.targets.delete(id);
        self.prune();
    }

    fn render_target(&self, id: &str, width: f64, height: f64) -> Option<Value> {
        self.targets.existing(id, width, height)
    }

    fn reader(&mut self, _width: u32, _height: u32) -> Reader {
        self.made_readers += 1;
        self.readers.insert(self.made_readers, None);
        Reader(self.made_readers)
    }

    /// Read at once: for targets this small the wait is short, as `readback.ts` reads without
    /// WebGL2. The bytes land at the next poll, as they would there.
    fn reader_read(&mut self, reader: Reader, target: &Value) {
        if !matches!(self.readers.get(&reader.0), Some(None)) {
            return;
        }
        let bytes = self.read(target).map(|(_, _, rgba)| rgba);
        self.readers.insert(reader.0, bytes);
    }

    fn reader_poll(&mut self, reader: Reader) -> Option<Vec<u8>> {
        self.readers.get_mut(&reader.0).and_then(Option::take)
    }

    fn reader_free(&mut self, reader: Reader) {
        self.readers.remove(&reader.0);
    }

    fn free(&mut self, shader: Shader) {
        // Effect materials stay for the session, as `effectShaders` does.
        if self.effects.uniforms(shader).is_none()
            && let Some(slot) = self.shaders.get_mut(shader.0 as usize)
        {
            *slot = None;
        }
    }

    fn effect(&mut self, key: &str, code: &str) -> Result<Shader, String> {
        if let Some(s) = self.effects.get(key) {
            return Ok(s);
        }
        // `EFFECT_FRAGMENT_PREFIX` + the source: GLSL ES 1.0 with its own main.
        let s = match self.gpu() {
            Some(gpu) => {
                let compiled = Self::compile_on(gpu, &format!("\nvarying vec2 vUv;\n{code}"), &[])?;
                self.shaders.push(Some(compiled));
                Shader(self.shaders.len() as u64 - 1)
            }
            None => {
                self.headless += 1;
                Shader(u64::MAX - self.headless)
            }
        };
        self.effects.insert(key, s, Effects::parse(code));
        Ok(s)
    }

    fn set_uniform(&mut self, shader: Shader, name: &str, v: &[Value]) -> Result<(), String> {
        self.effects.set(shader, name, v)
    }

    fn pixels(&mut self, texture: &Value) -> Option<Pixels> {
        let (width, height, rgba) = self.read(texture)?;
        Some(Pixels { width, height, rgba })
    }

    fn canvas_new(&mut self, owner: &str) -> Option<CanvasId> {
        self.gpu()?;
        Some(self.canvases.create(owner))
    }

    fn canvas_module(&mut self, key: &str, width: f64, height: f64) -> Option<CanvasId> {
        if let Some(&id) = self.module_canvases.get(key) {
            return Some(id);
        }
        let id = self.canvas_new_sized(key, width, height)?;
        self.module_canvases.insert(key.to_owned(), id);
        Some(id)
    }

    fn canvas_shared(&mut self, key: &str) -> Option<CanvasId> {
        if let Some(&id) = self.module_canvases.get(key) {
            return Some(id);
        }
        let id = self.canvas_new(key)?;
        self.module_canvases.insert(key.to_owned(), id);
        Some(id)
    }

    fn canvas_draw(&mut self, canvas: CanvasId, ops: &[Op]) {
        let mut host = Readback { gpu: self.gpu.as_ref(), textures: &self.textures, cameras: &self.camera_frames };
        self.canvases.draw(canvas, ops, &mut host);
    }

    fn canvas_measure(&mut self, canvas: CanvasId, text: &str) -> f64 {
        self.canvases.measure(canvas, text)
    }

    fn canvas_publish(&mut self, canvas: CanvasId, width: u32, height: u32) -> Option<Value> {
        let (w, h) = (f64::from(width), f64::from(height));
        let texture = match self.canvases.texture(canvas) {
            Some(t) => {
                let t = t.clone();
                self.targets.canvas_resized(&t, w, h);
                t
            }
            None => {
                let t = self.targets.canvas(self.canvases.owner(canvas)?, w, h);
                self.canvases.set_texture(canvas, t.clone());
                t
            }
        };
        let picture = self.canvases.picture(canvas)?;
        debug_assert_eq!((picture.width, picture.height), (width, height), "a canvas's size, as the node keeps it");
        // three uploads a canvas flipped (`flipY`) and unpremultiplied (`premultiplyAlpha` off).
        let rows = flip_rows(&picture.rgba, picture.width);
        self.put_texture(texture_name(&texture)?, picture.width, picture.height, &rows);
        Some(texture)
    }

    fn canvas_free(&mut self, canvas: CanvasId) {
        if let Some(t) = self.canvases.free(canvas) {
            self.targets.canvas_freed(&t);
            self.prune();
        }
    }

    fn data_texture(&mut self, owner: &str, width: u32, height: u32, rgba: &[u8]) -> Option<Value> {
        let texture = self.targets.data(owner, f64::from(width), f64::from(height));
        // three uploads a DataTexture as given (`flipY` off): its first row is the bottom one.
        self.put_texture(texture_name(&texture)?, width, height, rgba);
        Some(texture)
    }

    fn data_texture_free(&mut self, texture: &Value) {
        self.targets.data_freed(texture);
        self.prune();
    }

    fn canvas_read(&mut self, canvas: CanvasId, rect: Result<[i64; 4], &str>) -> Option<ImageData> {
        let rect = rect.ok()?;
        let rgba = self.canvases.read(canvas, rect)?;
        Some(self.numbered(rect[2] as u32, rect[3] as u32, rgba))
    }

    fn image_data(&mut self, id: u64) -> Option<ImageData> {
        let (width, height, rgba) = self.reads.get(&id)?;
        Some(ImageData { id, width: *width, height: *height, rgba: rgba.upgrade()? })
    }

    fn texture_pixels(&mut self, texture: &Value, width: u32, height: u32) -> Option<ImageData> {
        let canvas = self.canvas_shared("texture-pixels")?;
        let (w, h) = (f64::from(width), f64::from(height));
        self.canvas_draw(canvas, &[Op::Width(w), Op::Height(h), Op::DrawImage(texture.clone(), 0.0, 0.0, w, h)]);
        let rgba = self.canvases.read(canvas, [0, 0, width.into(), height.into()])?;
        Some(self.numbered(width, height, rgba))
    }

    fn texture_data(&mut self, texture: &Value, width: f64, height: f64) -> Option<Value> {
        let read = self.texture_pixels(texture, width as u32, height as u32)?;
        let handle = Value::Opaque(format!("handle:image-data#{}", read.id));
        self.texture_reads.truncate(TEXTURE_READS - 1);
        self.texture_reads.push_front(read);
        Some(handle)
    }

    fn canvas_data_url(&mut self, canvas: CanvasId, width: u32, height: u32) -> Option<String> {
        let read = self.canvas_read(canvas, Ok([0, 0, i64::from(width), i64::from(height)]))?;
        Some(latch_canvas::png::data_url(width, height, &read.rgba))
    }

    fn canvas_jpeg_url(&mut self, canvas: CanvasId, width: u32, height: u32, quality: f64) -> Option<String> {
        let read = self.canvas_read(canvas, Ok([0, 0, i64::from(width), i64::from(height)]))?;
        Some(latch_canvas::jpeg::data_url(width, height, &read.rgba, quality))
    }

    fn video_texture(
        &mut self,
        owner: &str,
        texture: Option<&Value>,
        camera: &latch_core::net::Camera,
    ) -> Option<Value> {
        let (w, h) = (f64::from(camera.width), f64::from(camera.height));
        let texture = match texture {
            Some(t) => {
                self.targets.canvas_resized(t, w, h);
                self.targets.video_uploaded(t, camera.video());
                t.clone()
            }
            None => self.targets.video(owner, w, h, camera.video()),
        };
        let name = texture_name(&texture)?.to_owned();
        let shown = self.camera_textures.get(&name).filter(|(n, _)| *n == camera.n).map(|&(_, f)| f);
        let fresh = self.camera_frames.get(&camera.n).filter(|f| shown != Some(f.3)).map(|f| (f.0, f.1, f.3));
        if let Some((fw, fh, frame)) = fresh {
            // Lent to the upload, which needs the renderer whole.
            let rows = std::mem::take(&mut self.camera_frames.get_mut(&camera.n).expect("just read").2);
            self.put_texture(&name, fw, fh, &rows);
            self.camera_frames.get_mut(&camera.n).expect("just read").2 = rows;
            self.camera_textures.insert(name, (camera.n, frame));
        }
        Some(texture)
    }

    fn video_texture_free(&mut self, texture: &Value) {
        if let Some(name) = texture_name(texture) {
            self.camera_textures.remove(name);
        }
        self.targets.canvas_freed(texture);
        self.prune();
    }

    fn camera_frame(&mut self, camera: u32, width: u32, height: u32, rgba: &[u8]) {
        // three uploads a video flipped (`flipY`), as it does a canvas.
        let rows = flip_rows(rgba, width);
        let e = self.camera_frames.entry(camera).or_insert((0, 0, Vec::new(), 0));
        *e = (width, height, rows, e.3 + 1);
    }

    fn camera_gone(&mut self, camera: u32) {
        self.camera_frames.remove(&camera);
    }

    fn bitmap_pixels(&mut self, bitmap: u32, width: u32, height: u32, rgba: Vec<u8>) {
        self.keep_bitmap(format!("bitmap#{bitmap}"), width, height, &rgba);
    }

    fn picture_pixels(&mut self, picture: u32, width: u32, height: u32, rgba: Vec<u8>) {
        self.pictures.insert(picture, (width, height, flip_rows(&rgba, width)));
    }

    fn picture_shown(&mut self, picture: &latch_core::net::Picture) {
        if let Some((width, height, rows)) = self.pictures.remove(&picture.n) {
            self.keep_bitmap(format!("image#{}", picture.n), width, height, &rows);
        }
    }

    /// Uploaded once, as three uploads an image texture (`needsUpdate`); the rows aren't kept.
    fn image_texture(&mut self, owner: &str, picture: &latch_core::net::Picture) -> Option<Value> {
        let texture = self.targets.image(owner, f64::from(picture.width), f64::from(picture.height));
        if let Some((w, h, rows)) = self.pictures.remove(&picture.n) {
            self.put_texture(texture_name(&texture)?, w, h, &rows);
        }
        Some(texture)
    }

    fn image_texture_free(&mut self, texture: &Value) {
        self.targets.data_freed(texture);
        self.prune();
    }

    fn texture_version(&self, v: &Value) -> f64 {
        self.targets.version(v)
    }

    fn is_render_target(&self, v: &Value) -> bool {
        self.targets.is_render_target(v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The renderer, or `None` (and a note) on a machine with no GPU adapter.
    fn renderer() -> Option<Renderer> {
        let mut r = Renderer::default();
        if r.gpu().is_none() {
            eprintln!("no GPU adapter: skipped");
            return None;
        }
        Some(r)
    }

    fn copy(r: &mut Renderer, src: &Value, id: &str, w: f64, h: f64) -> Value {
        let s = r
            .compile("void mainImage(out vec4 c, in vec2 f) { c = texture2D(iChannel0, f / iResolution.xy); }", &[])
            .unwrap();
        let u =
            [Uniform { name: "iChannel0".into(), ty: "sampler2D", value: UniformValue::Texture(Some(src.clone())) }];
        r.render(s, &u, id, Some(w), Some(h)).unwrap()
    }

    #[test]
    fn a_reader_hands_over_a_targets_pixels_at_the_next_poll() {
        let Some(mut r) = renderer() else { return };
        let px: Vec<u8> = (0..2 * 2 * 4).map(|i| (i * 37 % 256) as u8).collect();
        let src = r.upload("p", 2, 2, &px);
        copy(&mut r, &src, "probe", 2.0, 2.0);
        let target = r.render_target("probe", 2.0, 2.0).expect("the target drawn");
        assert_eq!(r.render_target("probe", 1.0, 1.0), None, "only the size drawn");
        let reader = r.reader(2, 2);
        assert_eq!(r.reader_poll(reader), None, "nothing read yet");
        r.reader_read(reader, &target);
        // A second read before the first is polled is ignored, as one in flight is.
        let other = r.upload("q", 2, 2, &[0; 16]);
        r.reader_read(reader, &other);
        assert_eq!(r.reader_poll(reader), Some(px), "the target's bytes, bottom row first");
        assert_eq!(r.reader_poll(reader), None, "once");
        r.reader_free(reader);
        assert_eq!(r.reader_poll(reader), None);
    }

    /// A camera's frames reach its Webcam's texture: each new one uploaded once when the node asks
    /// for the texture, stored bottom row first as three uploads a video (`flipY`), at the frame's
    /// size; a freed texture or a gone camera takes no more.
    #[test]
    fn a_cameras_newest_frame_is_its_textures_picture() {
        let Some(mut r) = renderer() else { return };
        let cam = latch_core::net::Camera { n: 1, width: 2, height: 2 };
        let t = r.video_texture("w", None, &cam).expect("a texture");
        assert_eq!(texture_name(&t), Some("w/video1"));
        assert!(r.read(&t).is_none(), "nothing shown before a frame comes");
        let top: [u8; 8] = [1, 2, 3, 255, 4, 5, 6, 255];
        let bottom: [u8; 8] = [7, 8, 9, 255, 10, 11, 12, 255];
        r.camera_frame(1, 2, 2, &[top, bottom].concat());
        assert_eq!(r.video_texture("w", Some(&t), &cam), Some(t.clone()));
        assert_eq!(r.read(&t).unwrap(), (2, 2, [bottom, top].concat()), "rows bottom first");
        // The same frame isn't uploaded again: overwrite the GPU copy to see.
        let name = texture_name(&t).unwrap().to_owned();
        r.put_texture(&name, 2, 2, &[0; 16]);
        r.video_texture("w", Some(&t), &cam);
        assert_eq!(r.read(&t).unwrap().2, vec![0; 16], "an old frame isn't uploaded twice");
        // A new frame at another size.
        r.camera_frame(1, 1, 1, &[20, 30, 40, 255]);
        r.video_texture("w", Some(&t), &cam);
        assert_eq!(r.read(&t).unwrap(), (1, 1, vec![20, 30, 40, 255]));
        r.camera_gone(1);
        r.camera_frame(2, 1, 1, &[50, 60, 70, 255]);
        r.video_texture("w", Some(&t), &cam);
        assert_eq!(r.read(&t).unwrap().2, vec![20, 30, 40, 255], "another camera's frames aren't this one's");
        let late = r.video_texture("x", None, &cam).unwrap();
        assert!(r.read(&late).is_none(), "a gone camera's frames are let go");
        // The node opens the camera again (a new one) on the texture it kept: the new camera's
        // second frame is shown though camera 1's second was too.
        r.camera_frame(2, 1, 1, &[80, 90, 100, 255]);
        let again = latch_core::net::Camera { n: 2, width: 1, height: 1 };
        r.video_texture("w", Some(&t), &again);
        assert_eq!(r.read(&t).unwrap().2, vec![80, 90, 100, 255]);
        r.video_texture_free(&t);
        assert!(r.read(&t).is_none(), "freed on the GPU");
        assert!(r.camera_textures.is_empty());
    }

    /// Texture to Data's PNG: the canvas's pixels as a read gives them, top row first, in a data URL.
    #[test]
    fn a_canvas_data_url_is_its_pixels_as_a_png() {
        let mut r = Renderer::default();
        let top: [u8; 8] = [1, 2, 3, 255, 4, 5, 6, 255];
        let bottom: [u8; 8] = [7, 8, 9, 255, 10, 11, 12, 255];
        r.camera_frame(1, 2, 2, &[top, bottom].concat());
        let video = latch_core::net::Camera { n: 1, width: 2, height: 2 }.video();
        let c = r.canvas_new("t").expect("a canvas");
        r.canvas_draw(c, &[Op::Width(2.0), Op::Height(2.0), Op::DrawImage(video, 0.0, 0.0, 2.0, 2.0)]);
        let url = r.canvas_data_url(c, 2, 2).expect("a renderer reads");
        assert_eq!(url, latch_canvas::png::data_url(2, 2, &[top, bottom].concat()));
    }

    /// Webcam Snapshot's still: a canvas drawing a camera's `<video>` (`video#<n>`) draws its newest
    /// frame, the right way up, mirrored by a scale like any picture.
    #[test]
    fn a_canvas_draws_a_cameras_newest_frame() {
        let mut r = Renderer::default();
        let top: [u8; 8] = [1, 2, 3, 255, 4, 5, 6, 255];
        let bottom: [u8; 8] = [7, 8, 9, 255, 10, 11, 12, 255];
        r.camera_frame(3, 2, 2, &[top, bottom].concat());
        let video = latch_core::net::Camera { n: 3, width: 2, height: 2 }.video();
        let c = r.canvas_new("w").expect("a canvas");
        r.canvas_draw(c, &[Op::Width(2.0), Op::Height(2.0), Op::DrawImageAt(video.clone(), 0.0, 0.0)]);
        let read = r.canvas_read(c, Ok([0, 0, 2, 2])).unwrap();
        assert_eq!(read.rgba[..], [top, bottom].concat(), "top row first, as the camera gave it");
        r.canvas_draw(c, &[Op::Save, Op::Scale(-1.0, 1.0), Op::DrawImageAt(video, -2.0, 0.0), Op::Restore]);
        let read = r.canvas_read(c, Ok([0, 0, 1, 1])).unwrap();
        assert_eq!(read.rgba[..], [4, 5, 6, 255], "mirrored");
        let gone = latch_core::net::Camera { n: 4, width: 2, height: 2 }.video();
        r.canvas_draw(c, &[Op::Width(2.0), Op::DrawImageAt(gone, 0.0, 0.0)]);
        assert_eq!(r.canvas_read(c, Ok([0, 0, 1, 1])).unwrap().rgba[..], [0; 4], "no frame: nothing drawn");
    }

    /// An effect sampling a camera (`resolveEffectSource`): its texture holds the `<video>`, which
    /// is drawn on the effect key's canvas, and that canvas's texture (unnamed, made once, uploaded
    /// each frame) shows the newest frame; Stop lets it go.
    #[test]
    fn an_effect_samples_a_camera_through_its_canvas() {
        let Some(mut r) = renderer() else { return };
        let cam = latch_core::net::Camera { n: 1, width: 2, height: 2 };
        let t = r.video_texture("w", None, &cam).expect("a texture");
        assert_eq!(r.texture_video(&t), Some(cam.video()));
        assert_eq!(r.texture_video(&texture("w/canvas1")), None, "only a camera's holds a video");
        let top: [u8; 8] = [1, 2, 3, 255, 4, 5, 6, 255];
        let bottom: [u8; 8] = [7, 8, 9, 255, 10, 11, 12, 255];
        r.camera_frame(1, 2, 2, &[top, bottom].concat());
        let (c, w, h) = latch_core::gfx::effect_source(&mut r, "fx", &t).expect("drawn");
        assert_eq!((texture_name(&c), w, h), (Some("/canvas1"), 2.0, 2.0));
        assert_eq!(r.read(&c).unwrap(), (2, 2, [bottom, top].concat()), "the frame, rows bottom first");
        let next = [9, 9, 9, 255].repeat(4);
        r.camera_frame(1, 2, 2, &next);
        let (again, _, _) = latch_core::gfx::effect_source(&mut r, "fx", &t).expect("drawn");
        assert_eq!((again.clone(), r.read(&again).unwrap().2), (c.clone(), next), "one texture, re-uploaded");
        let other = latch_core::gfx::effect_source(&mut r, "fx::b", &t).expect("drawn").0;
        assert_eq!(texture_name(&other), Some("/canvas2"), "a canvas per key");
        latch_core::gfx::effect_canvases_free(&mut r, &|k| latch_core::gfx::effect_key_owner(k) == "fx");
        assert!(r.read(&c).is_none() && r.read(&other).is_none(), "both of the node's let go");
        let unknown = texture("nobody/canvas9");
        assert_eq!(latch_core::gfx::effect_source(&mut r, "fx", &unknown), None, "a texture the renderer hasn't got");
    }

    /// LUT FX's table, a texture of pixels, the right way round: through the `lut` preset the
    /// identity table gives the picture back and the mono one its luma. A table stored upside down
    /// (its green axis reversed) or with red and blue swapped misses both.
    #[test]
    fn a_lut_table_is_read_the_right_way_round() {
        let Some(mut r) = renderer() else { return };
        let (w, h) = (16u32, 16u32);
        let px: Vec<u8> =
            (0..w * h).flat_map(|i| [(i * 16 % 256) as u8, (i * 7 % 256) as u8, (255 - i) as u8, 255]).collect();
        let src = r.upload("p", w, h, &px);
        let preset = crate::presets::get("lut").unwrap();
        let shader = r.compile(&preset.stages[0].code, &preset.defs).unwrap();
        let lum = |p: &[u8]| 0.2126 * f64::from(p[0]) + 0.7152 * f64::from(p[1]) + 0.0722 * f64::from(p[2]);
        for look in ["identity", "mono"] {
            let (tw, th, table) = crate::lut::lut_pixels(&crate::lut::builtin_lut(look).unwrap());
            let t = r.data_texture("n", tw, th, &table).expect("a table");
            let num = |name: &str, ty, value| Uniform { name: name.into(), ty, value };
            let u = [
                num("u_mix", "float", UniformValue::Num(1.0)),
                num("u_size", "float", UniformValue::Num(17.0)),
                num("u_dmin", "vec3", UniformValue::Nums(vec![0.0; 3])),
                num("u_dmax", "vec3", UniformValue::Nums(vec![1.0; 3])),
                num("iChannel0", "sampler2D", UniformValue::Texture(Some(src.clone()))),
                num("iChannel1", "sampler2D", UniformValue::Texture(Some(t.clone()))),
            ];
            let out = r.render(shader, &u, look, Some(f64::from(w)), Some(f64::from(h))).unwrap();
            let got = r.read(&out).unwrap().2;
            for (a, b) in px.chunks(4).zip(got.chunks(4)) {
                let want: [f64; 3] =
                    if look == "mono" { [lum(a); 3] } else { [f64::from(a[0]), f64::from(a[1]), f64::from(a[2])] };
                for c in 0..3 {
                    // The table's levels are rounded to bytes: within 2 of the look, after blending.
                    assert!((f64::from(b[c]) - want[c]).abs() <= 2.0, "{look}: {a:?} gave {b:?}, not {want:?}");
                }
            }
            r.data_texture_free(&t);
            assert_eq!(r.texture_size(&t), Some((289.0, 17.0)), "its size readable a while, as a target's");
            assert!(!r.textures.contains_key(texture_name(&t).unwrap()), "freed on the GPU");
        }
    }

    /// Declarations as WebGL takes them however the lines fall: a tab after `uniform`, two on a
    /// line, one over two lines with a comment in it; a `bvec2`; an unbound `samplerCube`, black.
    #[test]
    fn declarations_in_any_layout_bvecs_and_cubes_render() {
        let Some(mut r) = renderer() else { return };
        let code = "uniform\tfloat u_a; uniform float u_b;\nuniform vec3 /* split */\n  u_c;\nuniform bvec2 u_flags;\n\
            uniform samplerCube u_cube;\n\
            void mainImage(out vec4 c, in vec2 f) {\n\
              c = vec4(u_a, u_b, u_c.z + (u_flags.y ? 0.5 : 0.0) + (u_flags.x ? 0.25 : 0.0), 1.0);\n\
              c += textureCube(u_cube, vec3(1.0, 0.0, 0.0));\n\
            }";
        let s = r.compile(code, &[]).unwrap();
        let u = [
            Uniform { name: "u_a".into(), ty: "float", value: UniformValue::Num(0.25) },
            Uniform { name: "u_b".into(), ty: "float", value: UniformValue::Num(0.5) },
            Uniform { name: "u_c".into(), ty: "vec3", value: UniformValue::Nums(vec![0.0, 0.0, 0.25]) },
            Uniform { name: "u_flags".into(), ty: "bvec2", value: UniformValue::Nums(vec![0.0, 1.0]) },
        ];
        let out = r.render(s, &u, "forms", Some(1.0), Some(1.0)).unwrap();
        assert_eq!(r.read(&out).unwrap().2, [64, 128, 191, 255]);
    }

    /// The window's copy, into a target in its place: letterboxed to the picture's shape (black
    /// beside it), the picture's top at the top, its bytes unchanged.
    #[test]
    fn a_window_shows_its_output_letterboxed_the_right_way_up() {
        let Some(mut r) = renderer() else { return };
        // Rows bottom first: a red row (its right half-transparent) under a blue one.
        let src = r.upload("p", 2, 2, &[255, 0, 0, 255, 255, 0, 0, 128, 0, 0, 255, 255, 0, 0, 255, 255]);
        let gpu = r.gpu().unwrap();
        let t = gpu.device.create_texture(&texture_desc(
            4,
            2,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        ));
        let view = t.create_view(&Default::default());
        r.copy_into(texture_name(&src), &view, FORMAT, 4, 2);
        r.textures.insert("win".into(), Tex { texture: t, view });
        let (_, _, px) = r.read(&texture("win")).unwrap();
        let (black, red, blue, half) = ([0, 0, 0, 255], [255, 0, 0, 255], [0, 0, 255, 255], [128, 0, 0, 255]);
        // The window's rows top first: blue (the picture's top), then red; the half-transparent
        // red over black, as the app's window page shows it.
        let want: Vec<u8> = [black, blue, blue, black, black, red, half, black].concat();
        assert_eq!(px, want);
        assert_eq!(fit_rect(16.0 / 9.0, 1000, 1000), (0, 218, 1000, 563));
        assert_eq!(fit_rect(0.5, 1000, 400), (400, 0, 200, 400));
        assert_eq!(fit_rect(f64::NAN, 10, 10), (0, 0, 10, 10));
    }

    /// `iMouse` is the host's output pointer in the render's pixels: `z` positive while held, `w`
    /// positive only on the frame of the press.
    #[test]
    fn imouse_reads_the_hosts_pointer_and_its_click_frame() {
        use latch_core::input::{PointerEvent, Tracker};
        let Some(mut r) = renderer() else { return };
        let s = r
            .compile(
                "void mainImage(out vec4 c, in vec2 f) { c = vec4(iMouse.x, iMouse.y, iMouse.z, 0.0) / 255.0 \
                 + vec4(0.0, 0.0, 0.0, iMouse.w > 0.0 ? 1.0 : 0.5); }",
                &[],
            )
            .unwrap();
        let pixel = |r: &mut Renderer, t: f64| {
            r.set_time(t);
            let out = r.render(s, &[], "m", Some(200.0), Some(100.0)).unwrap();
            r.read(&out).unwrap().2[..4].to_vec()
        };
        assert_eq!(pixel(&mut r, 0.0), [0, 0, 0, 128]);
        {
            let e = PointerEvent {
                id: 1,
                buttons: 1.0,
                pressure: 0.5,
                pointer_type: "mouse".into(),
                tilt_x: 0.0,
                tilt_y: 0.0,
            };
            let mut t = Tracker::default();
            t.press(&e, 0.1, 0.2, "main-output");
            t.move_to(&e, 0.5, 0.25, true, "main-output");
            r.set_pointer(&t.state);
        }
        assert_eq!(pixel(&mut r, 0.5), [100, 25, 20, 255]);
        // The next frame: still held, no longer the click.
        assert_eq!(pixel(&mut r, 1.0), [100, 25, 20, 128]);
    }

    #[test]
    fn no_window_waits_on_another_s_vsync() {
        use wgpu::PresentMode::{Fifo, Immediate, Mailbox};
        assert_eq!(present_mode(&[Fifo, Immediate], false), Fifo);
        assert_eq!(present_mode(&[Fifo, Immediate], true), Immediate);
        assert_eq!(present_mode(&[Fifo, Mailbox, Immediate], false), Mailbox);
        assert_eq!(present_mode(&[Fifo], true), Fifo);
    }

    #[test]
    fn a_picture_copies_through_unchanged_at_an_odd_size() {
        let Some(mut r) = renderer() else { return };
        // 7 wide: 28-byte rows, padded to 256 for the read.
        let (w, h) = (7u32, 3u32);
        let px: Vec<u8> = (0..w * h * 4).map(|i| (i * 11 % 251) as u8).collect();
        let src = r.upload("p", w, h, &px);
        assert_eq!(r.read(&src).unwrap(), (w, h, px.clone()));
        let out = copy(&mut r, &src, "c", 7.0, 3.0);
        assert_eq!(r.read(&out).unwrap(), (w, h, px), "a copy is exact, the right way up");
    }

    #[test]
    fn a_canvas_draws_a_texture_the_right_way_up_and_uploads_flipped() {
        use latch_core::canvas::Prop;
        let Some(mut r) = renderer() else { return };
        // A 1 × 2 picture, rows bottom first: green at the bottom, blue on top.
        let src = r.upload("p", 1, 2, &[0, 255, 0, 255, 0, 0, 255, 255]);
        let c = r.canvas_new("ov").expect("a canvas");
        r.canvas_draw(
            c,
            &[
                Op::Width(2.0),
                Op::Height(2.0),
                Op::DrawImage(src, 0.0, 0.0, 1.0, 2.0),
                Op::Set(Prop::FillStyle, "rgba(255,0,0,0.5)".into()),
                Op::FillRect(1.0, 0.0, 1.0, 1.0),
            ],
        );
        let t = r.canvas_publish(c, 2, 2).expect("its texture");
        assert_eq!(texture_name(&t), Some("ov/canvas1"));
        assert_eq!(r.texture_size(&t), Some((2.0, 2.0)));
        // Uploaded rows bottom first: the canvas's bottom row (green, nothing), then its top
        // (blue, half-alpha red unpremultiplied).
        let (_, _, px) = r.read(&t).unwrap();
        assert_eq!(px, [0, 255, 0, 255, 0, 0, 0, 0, 0, 0, 255, 255, 255, 0, 0, 128]);
        // The same texture after a resize, at the new size.
        r.canvas_draw(c, &[Op::Width(3.0)]);
        assert_eq!(r.canvas_publish(c, 3, 2), Some(t.clone()));
        assert_eq!((r.read(&t).unwrap().0, r.texture_size(&t)), (3, Some((3.0, 2.0))));
        r.canvas_free(c);
        assert_eq!((r.read(&t), r.texture_size(&t)), (None, Some((3.0, 2.0))), "freed, its size kept");
    }

    #[test]
    fn uv_and_frag_coord_count_from_the_bottom_row() {
        let Some(mut r) = renderer() else { return };
        let s = r
            .compile(
                "void mainImage(out vec4 c, in vec2 f) { c = vec4(vUv.y, gl_FragCoord.y / 4.0, f.y / 4.0, 1.0); }",
                &[],
            )
            .unwrap();
        let out = r.render(s, &[], "uv", Some(1.0), Some(4.0)).unwrap();
        let (_, _, px) = r.read(&out).unwrap();
        // Row 0 (first read, the bottom as readPixels gives it) at y = 0.5 of 4: 0.125 → 32.
        assert_eq!(&px[..4], &[32, 32, 32, 255]);
        assert_eq!(&px[12..], &[223, 223, 223, 255]);
    }

    #[test]
    fn a_compile_error_reads_as_the_browser_words_one() {
        let Some(mut r) = renderer() else { return };
        let e = r.compile("void mainImage(out vec4 c, in vec2 f) { c = nope; }", &[]).unwrap_err();
        assert!(e.starts_with("ERROR: "), "{e}");
    }

    #[test]
    fn uniforms_reach_the_block_by_type() {
        let Some(mut r) = renderer() else { return };
        let defs = [
            UniformDef { name: "u_f".into(), ty: "float".into(), default: Value::Num(0.25), count: None },
            UniformDef { name: "u_b".into(), ty: "bool".into(), default: Value::Bool(true), count: None },
            UniformDef { name: "u_i".into(), ty: "int".into(), default: Value::Num(0.0), count: None },
            UniformDef { name: "u_c".into(), ty: "vec3".into(), default: Value::Undefined, count: Some(2.0) },
        ];
        let s = r
            .compile(
                "void mainImage(out vec4 c, in vec2 f) { c = vec4(u_f, u_b ? 1.0 : 0.0, float(u_i) / 4.0, u_c[1].y); }",
                &defs,
            )
            .unwrap();
        // The defaults, then values set: an int, and the second colour of the array.
        let out = r.render(s, &[], "a", Some(1.0), Some(1.0)).unwrap();
        let (_, _, px) = r.read(&out).unwrap();
        assert_eq!(px, [64, 255, 0, 0]);
        let u = [
            Uniform { name: "u_i".into(), ty: "int", value: UniformValue::Num(3.0) },
            Uniform { name: "u_b".into(), ty: "bool", value: UniformValue::Bool(false) },
            Uniform { name: "u_c".into(), ty: "vec3[]", value: UniformValue::Nums(vec![0.0, 0.0, 0.0, 0.0, 1.0, 0.0]) },
        ];
        let out = r.render(s, &u, "a", Some(1.0), Some(1.0)).unwrap();
        let (_, _, px) = r.read(&out).unwrap();
        assert_eq!(px, [64, 0, 191, 255], "u_f kept from before");
    }

    #[test]
    fn a_new_size_frees_the_old_target() {
        let Some(mut r) = renderer() else { return };
        let src = r.upload("p", 1, 1, &[1, 2, 3, 4]);
        let a = copy(&mut r, &src, "n", 2.0, 2.0);
        assert!(r.read(&a).is_some());
        let b = copy(&mut r, &src, "n", 3.0, 2.0);
        assert!(r.read(&a).is_none(), "the 2×2 target went");
        assert_eq!(r.read(&b).map(|x| (x.0, x.1)), Some((3, 2)));
        assert!(r.read(&src).is_some(), "a picture from outside stays");
        r.gc_render_targets(&|_| false);
        assert!(r.read(&b).is_none());
    }

    #[test]
    fn a_freed_shader_is_gone_and_an_effect_material_stays() {
        let Some(mut r) = renderer() else { return };
        let s = r.compile("void mainImage(out vec4 c, in vec2 f) { c = vec4(1.0); }", &[]).unwrap();
        assert!(r.shaders[s.0 as usize].is_some());
        r.free(s);
        assert!(r.shaders[s.0 as usize].is_none(), "its pipeline dropped");
        let out = r.render(s, &[], "f", Some(1.0), Some(1.0)).unwrap();
        assert_eq!(r.read(&out).unwrap().2, [0, 0, 0, 0], "a freed shader draws nothing");
        let e = r.effect("_blur", crate::effects::source_of("_blur")).unwrap();
        r.free(e);
        assert!(r.shaders[e.0 as usize].is_some(), "effect materials stay for the session");
    }
}
