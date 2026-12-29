//! Render 3D's post effects on the GPU host (services/visual/postfx.ts): three r187's
//! `EffectComposer` with the passes `PostFx` adds, in `passPlan`'s order, ported to WGSL:
//!
//! - **render** (`RenderPass`): three.c draws the scene into a half-float target in linear light,
//!   with no tone mapping (three tone maps only on the way to the screen), and a depth buffer;
//! - **ao** (`GTAOPass`): [`crate::ao3d`];
//! - **dof** (`BokehPass`, `BokehShader`): 41 taps around each pixel, spread by how far the
//!   pixel's depth is from the focus. three draws the depth again with `MeshDepthMaterial` (RGBA
//!   packed); the depth buffer of the render holds the same window depth, and every 3D node's
//!   material writes depth, so it is read here;
//! - **bloom** (`UnrealBloomPass`): the bright parts (`LuminosityHighPassShader`) at half size,
//!   blurred at five sizes (separable Gaussians of 6 to 22 taps), mixed (`radius`) and added on;
//! - **output** (`OutputPass`): the draw's tone mapping and exposure, then sRGB;
//! - **vignette** (`VignetteShader`, offset 1): after the output, towards `1 - darkness`.
//!
//! The composer's targets are half float, linearly filtered and clamped, without MSAA, as here.
//!
//! And the depth picture Render 3D puts out with Include Depth on ([`Fx::depth_picture`]): the app's
//! `DepthPicture` (services/visual/depthPicture.ts).
//!
//! Rows are top first throughout (three.c's), and every pass is symmetric top to bottom, so
//! nothing is flipped until the host's copy into the node's texture.

use crate::ao3d::Ao;
use std::collections::HashMap;
use wgpu::util::DeviceExt;

/// The composer's targets' format (`HalfFloatType`).
pub(crate) const HALF: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
/// The render's depth buffer.
pub(crate) const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;

const FX: &str = r"
struct U {
  // 1 / the target's size: a fragment's uv is its position times this.
  px: vec2<f32>,
  // The blur's step: direction times 1 / the target's size.
  dir: vec2<f32>,
  a: vec4<f32>,
  b: vec4<f32>,
  w: array<vec4<f32>, 3>,
  o: array<vec4<f32>, 3>,
  // The camera's projection and its inverse (the occlusion's).
  project: mat4x4<f32>,
  unproject: mat4x4<f32>,
}
@group(0) @binding(0) var t0: texture_2d<f32>;
@group(0) @binding(1) var t1: texture_2d<f32>;
@group(0) @binding(2) var t2: texture_2d<f32>;
@group(0) @binding(3) var t3: texture_2d<f32>;
@group(0) @binding(4) var t4: texture_2d<f32>;
@group(0) @binding(5) var depth: texture_depth_2d;
@group(0) @binding(6) var s: sampler;
@group(0) @binding(7) var<uniform> u: U;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4<f32>(p * 2.0 - 1.0, 0.0, 1.0);
}

fn at(t: texture_2d<f32>, uv: vec2<f32>) -> vec4<f32> { return textureSampleLevel(t, s, uv, 0.0); }

// LuminosityHighPassShader: defaultColor black, defaultOpacity 0; a = threshold, smoothWidth.
@fragment fn high_pass(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  let texel = at(t0, p.xy * u.px);
  let v = dot(vec3<f32>(0.2126, 0.7152, 0.0722), texel.xyz);
  let alpha = smoothstep(u.a.x, u.a.x + u.a.y, v);
  return mix(vec4<f32>(0.0), texel, alpha);
}

// UnrealBloomPass's separable blur: a = centre weight, pairs.
@fragment fn blur(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = p.xy * u.px;
  var sum = at(t0, uv).rgb * u.a.x;
  for (var i = 0; i < i32(u.a.y); i++) {
    let off = u.dir * u.o[i / 4][i % 4];
    sum += (at(t0, uv + off).rgb + at(t0, uv - off).rgb) * u.w[i / 4][i % 4];
  }
  return vec4<f32>(sum, 1.0);
}

// UnrealBloomPass's composite: a = strength, radius; the factors 1, .8, .6, .4, .2, tints white.
fn lerp_bloom(f: f32) -> f32 { return mix(f, 1.2 - f, u.a.y); }
@fragment fn composite(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = p.xy * u.px;
  let bloom = 3.0 * u.a.x * (
    lerp_bloom(1.0) * at(t0, uv).rgb +
    lerp_bloom(0.8) * at(t1, uv).rgb +
    lerp_bloom(0.6) * at(t2, uv).rgb +
    lerp_bloom(0.4) * at(t3, uv).rgb +
    lerp_bloom(0.2) * at(t4, uv).rgb);
  return vec4<f32>(bloom, max(bloom.r, max(bloom.g, bloom.b)));
}

// CopyShader, opacity 1 (the bloom's blend: additive, premultiplied).
@fragment fn copy(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  return at(t0, p.xy * u.px);
}

// A depth's distance in front of the camera, negated (perspectiveDepthToViewZ and
// orthographicDepthToViewZ): b = near, far, perspective (1) or not.
fn view_z(d: f32) -> f32 {
  let near = u.b.x;
  let far = u.b.y;
  if (u.b.z > 0.5) { return (near * far) / ((far - near) * d - far); }
  return d * (near - far) - near;
}

// DepthPicture: a = the distance that is black.
@fragment fn distance_grey(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  let d = textureLoad(depth, vec2<i32>(p.xy), 0);
  let grey = select(1.0 - clamp(-view_z(d) / u.a.x, 0.0, 1.0), 0.0, d >= 1.0);
  return vec4<f32>(vec3<f32>(grey), 1.0);
}

// BokehShader: a = focus, aperture, maxblur, aspect; b as `view_z` reads it.
fn bk(uv: vec2<f32>, o: vec2<f32>, blur: vec2<f32>) -> vec4<f32> {
  return at(t0, uv + (o * vec2<f32>(1.0, u.a.w)) * blur);
}
@fragment fn bokeh(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  let uv = p.xy * u.px;
  let factor = u.a.x + view_z(textureLoad(depth, vec2<i32>(p.xy), 0));
  let b = vec2<f32>(clamp(factor * u.a.y, -u.a.z, u.a.z));
  let b9 = b * 0.9;
  let b7 = b * 0.7;
  let b4 = b * 0.4;
  var col = vec4<f32>(0.0);
  col += at(t0, uv);
  col += bk(uv, vec2<f32>(0.0, 0.4), b);
  col += bk(uv, vec2<f32>(0.15, 0.37), b);
  col += bk(uv, vec2<f32>(0.29, 0.29), b);
  col += bk(uv, vec2<f32>(-0.37, 0.15), b);
  col += bk(uv, vec2<f32>(0.40, 0.0), b);
  col += bk(uv, vec2<f32>(0.37, -0.15), b);
  col += bk(uv, vec2<f32>(0.29, -0.29), b);
  col += bk(uv, vec2<f32>(-0.15, -0.37), b);
  col += bk(uv, vec2<f32>(0.0, -0.4), b);
  col += bk(uv, vec2<f32>(-0.15, 0.37), b);
  col += bk(uv, vec2<f32>(-0.29, 0.29), b);
  col += bk(uv, vec2<f32>(0.37, 0.15), b);
  col += bk(uv, vec2<f32>(-0.4, 0.0), b);
  col += bk(uv, vec2<f32>(-0.37, -0.15), b);
  col += bk(uv, vec2<f32>(-0.29, -0.29), b);
  col += bk(uv, vec2<f32>(0.15, -0.37), b);
  col += bk(uv, vec2<f32>(0.15, 0.37), b9);
  col += bk(uv, vec2<f32>(-0.37, 0.15), b9);
  col += bk(uv, vec2<f32>(0.37, -0.15), b9);
  col += bk(uv, vec2<f32>(-0.15, -0.37), b9);
  col += bk(uv, vec2<f32>(-0.15, 0.37), b9);
  col += bk(uv, vec2<f32>(0.37, 0.15), b9);
  col += bk(uv, vec2<f32>(-0.37, -0.15), b9);
  col += bk(uv, vec2<f32>(0.15, -0.37), b9);
  col += bk(uv, vec2<f32>(0.29, 0.29), b7);
  col += bk(uv, vec2<f32>(0.40, 0.0), b7);
  col += bk(uv, vec2<f32>(0.29, -0.29), b7);
  col += bk(uv, vec2<f32>(0.0, -0.4), b7);
  col += bk(uv, vec2<f32>(-0.29, 0.29), b7);
  col += bk(uv, vec2<f32>(-0.4, 0.0), b7);
  col += bk(uv, vec2<f32>(-0.29, -0.29), b7);
  col += bk(uv, vec2<f32>(0.0, 0.4), b7);
  col += bk(uv, vec2<f32>(0.29, 0.29), b4);
  col += bk(uv, vec2<f32>(0.4, 0.0), b4);
  col += bk(uv, vec2<f32>(0.29, -0.29), b4);
  col += bk(uv, vec2<f32>(0.0, -0.4), b4);
  col += bk(uv, vec2<f32>(-0.29, 0.29), b4);
  col += bk(uv, vec2<f32>(-0.4, 0.0), b4);
  col += bk(uv, vec2<f32>(-0.29, -0.29), b4);
  col += bk(uv, vec2<f32>(0.0, 0.4), b4);
  return vec4<f32>((col / 41.0).rgb, 1.0);
}

// tonemapping_pars_fragment (r187).
fn sat3(c: vec3<f32>) -> vec3<f32> { return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0)); }
fn rrt_odt(v: vec3<f32>) -> vec3<f32> {
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
fn aces(color: vec3<f32>, exposure: f32) -> vec3<f32> {
  let input = mat3x3<f32>(
    vec3<f32>(0.59719, 0.07600, 0.02840),
    vec3<f32>(0.35458, 0.90834, 0.13383),
    vec3<f32>(0.04823, 0.01566, 0.83777));
  let output = mat3x3<f32>(
    vec3<f32>(1.60475, -0.10208, -0.00327),
    vec3<f32>(-0.53108, 1.10813, -0.07276),
    vec3<f32>(-0.07367, -0.00605, 1.07602));
  var c = color * (exposure / 0.6);
  c = input * c;
  c = rrt_odt(c);
  c = output * c;
  return sat3(c);
}
fn agx_contrast(x: vec3<f32>) -> vec3<f32> {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
fn agx(color: vec3<f32>, exposure: f32) -> vec3<f32> {
  let to2020 = mat3x3<f32>(
    vec3<f32>(0.6274, 0.0691, 0.0164),
    vec3<f32>(0.3293, 0.9195, 0.0880),
    vec3<f32>(0.0433, 0.0113, 0.8956));
  let from2020 = mat3x3<f32>(
    vec3<f32>(1.6605, -0.1246, -0.0182),
    vec3<f32>(-0.5876, 1.1329, -0.1006),
    vec3<f32>(-0.0728, -0.0083, 1.1187));
  let inset = mat3x3<f32>(
    vec3<f32>(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3<f32>(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3<f32>(0.0482516061458583, 0.101439036467562, 0.811302368396859));
  let outset = mat3x3<f32>(
    vec3<f32>(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3<f32>(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3<f32>(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
  let min_ev = -12.47393;
  let max_ev = 4.026069;
  var c = color * exposure;
  c = to2020 * c;
  c = inset * c;
  c = max(c, vec3<f32>(1e-10));
  c = log2(c);
  c = (c - min_ev) / (max_ev - min_ev);
  c = clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
  c = agx_contrast(c);
  c = outset * c;
  c = pow(max(vec3<f32>(0.0), c), vec3<f32>(2.2));
  c = from2020 * c;
  return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
}
fn neutral(color: vec3<f32>, exposure: f32) -> vec3<f32> {
  let start = 0.8 - 0.04;
  let desaturation = 0.15;
  var c = color * exposure;
  let x = min(c.r, min(c.g, c.b));
  var offset = 0.04;
  if (x < 0.08) { offset = x - 6.25 * x * x; }
  c -= offset;
  let peak = max(c.r, max(c.g, c.b));
  if (peak < start) { return c; }
  let d = 1.0 - start;
  let new_peak = 1.0 - d * d / (peak + d - start);
  c *= new_peak / peak;
  let g = 1.0 - 1.0 / (desaturation * (peak - new_peak) + 1.0);
  return mix(c, vec3<f32>(new_peak), g);
}
fn srgb(c: vec3<f32>) -> vec3<f32> {
  return select(pow(c, vec3<f32>(0.41666)) * 1.055 - vec3<f32>(0.055), c * 12.92, c <= vec3<f32>(0.0031308));
}

// OutputShader: a = exposure, three's tone mapping constant, sRGB (1) or not.
@fragment fn output(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  var c = at(t0, p.xy * u.px);
  let e = u.a.x;
  let mode = i32(u.a.y);
  if (mode == 1) {
    c = vec4<f32>(sat3(e * c.rgb), c.a);
  } else if (mode == 2) {
    let x = c.rgb * e;
    c = vec4<f32>(sat3(x / (vec3<f32>(1.0) + x)), c.a);
  } else if (mode == 3) {
    let x = max(vec3<f32>(0.0), c.rgb * e - 0.004);
    c = vec4<f32>(pow((x * (6.2 * x + 0.5)) / (x * (6.2 * x + 1.7) + 0.06), vec3<f32>(2.2)), c.a);
  } else if (mode == 4) {
    c = vec4<f32>(aces(c.rgb, e), c.a);
  } else if (mode == 6) {
    c = vec4<f32>(agx(c.rgb, e), c.a);
  } else if (mode == 7) {
    c = vec4<f32>(neutral(c.rgb, e), c.a);
  }
  if (u.a.z > 0.5) {
    c = vec4<f32>(srgb(c.rgb), c.a);
  }
  return c;
}

// VignetteShader: a = offset, darkness.
@fragment fn vignette(@builtin(position) p: vec4<f32>) -> @location(0) vec4<f32> {
  let uv0 = p.xy * u.px;
  let texel = at(t0, uv0);
  let uv = (uv0 - vec2<f32>(0.5)) * vec2<f32>(u.a.x);
  return vec4<f32>(mix(texel.rgb, vec3<f32>(1.0 - u.a.y), dot(uv, uv)), texel.a);
}
";

/// The passes' settings for one draw.
pub(crate) struct Settings {
    /// `GTAOPass`: radius and blend intensity ([`Fx::normals`]'s targets drawn into first).
    pub ao: Option<[f32; 2]>,
    /// `BokehPass`: focus, aperture, max blur, aspect.
    pub dof: Option<[f32; 4]>,
    /// `UnrealBloomPass`: strength, radius, threshold.
    pub bloom: Option<[f32; 3]>,
    pub vignette: Option<f32>,
    /// three's tone mapping constant and the exposure (`OutputPass` reads the renderer's).
    pub tone_mapping: i32,
    pub exposure: f32,
    pub camera: Lens,
}

/// What the passes that read depth need of the camera.
#[derive(Clone, Copy)]
pub(crate) struct Lens {
    pub near: f32,
    pub far: f32,
    pub perspective: bool,
    /// Its projection (three.js's, WebGL's depth) and the inverse, column by column.
    pub project: [f32; 16],
    pub unproject: [f32; 16],
}

impl Lens {
    /// `view_z`'s `b`.
    fn planes(&self) -> [f32; 4] {
        [self.near, self.far, if self.perspective { 1.0 } else { 0.0 }, 0.0]
    }
}

pub(crate) struct Tex {
    texture: wgpu::Texture,
    pub view: wgpu::TextureView,
}

impl Tex {
    pub(crate) fn new(device: &wgpu::Device, w: u32, h: u32, format: wgpu::TextureFormat) -> Tex {
        Tex::with(device, w, h, format, wgpu::TextureUsages::RENDER_ATTACHMENT)
    }

    /// `side` × `side` RGBA8 texels.
    pub(crate) fn filled(device: &wgpu::Device, queue: &wgpu::Queue, side: u32, rgba: &[u8]) -> Tex {
        let t = Tex::with(device, side, side, wgpu::TextureFormat::Rgba8Unorm, wgpu::TextureUsages::COPY_DST);
        queue.write_texture(
            t.texture.as_image_copy(),
            rgba,
            wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(side * 4), rows_per_image: None },
            t.texture.size(),
        );
        t
    }

    fn with(device: &wgpu::Device, w: u32, h: u32, format: wgpu::TextureFormat, usage: wgpu::TextureUsages) -> Tex {
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("latch 3D effects"),
            size: wgpu::Extent3d { width: w.max(1), height: h.max(1), depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: usage | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let view = texture.create_view(&Default::default());
        Tex { texture, view }
    }
}

/// The composer's targets at one size.
struct Targets {
    size: (u32, u32),
    scene: Tex,
    depth: Tex,
    ping: Tex,
    pong: Tex,
    /// The bloom's: the bright parts at half size, and the five blurs' two halves.
    bright: Tex,
    h: Vec<Tex>,
    v: Vec<Tex>,
}

/// `Math.round` of a positive number.
fn round(x: f64) -> u32 {
    (x + 0.5).floor() as u32
}

impl Targets {
    fn new(device: &wgpu::Device, w: u32, h: u32) -> Targets {
        let (mut x, mut y) = (round(f64::from(w) / 2.0), round(f64::from(h) / 2.0));
        let bright = Tex::new(device, x, y, HALF);
        let (mut hs, mut vs) = (Vec::new(), Vec::new());
        for _ in 0..5 {
            hs.push(Tex::new(device, x, y, HALF));
            vs.push(Tex::new(device, x, y, HALF));
            (x, y) = (round(f64::from(x) / 2.0), round(f64::from(y) / 2.0));
        }
        Targets {
            size: (w, h),
            scene: Tex::new(device, w, h, HALF),
            depth: Tex::new(device, w, h, DEPTH),
            ping: Tex::new(device, w, h, HALF),
            pong: Tex::new(device, w, h, HALF),
            bright,
            h: hs,
            v: vs,
        }
    }
}

/// `_getSeparableBlurMaterial(kernelRadius)`: the centre weight, and the pairs' offsets and
/// weights (two taps in one linear fetch).
fn kernel(radius: usize) -> (f32, Vec<f32>, Vec<f32>) {
    let sigma = radius as f64 / 3.0;
    let c: Vec<f64> = (0..radius)
        .map(|i| 0.39894 * latch_value::math::exp(-0.5 * (i * i) as f64 / (sigma * sigma)) / sigma)
        .collect();
    let (mut offsets, mut weights) = (Vec::new(), Vec::new());
    let mut i = 1;
    while i < radius {
        let wa = c[i];
        let wb = if i + 1 < radius { c[i + 1] } else { 0.0 };
        let w = wa + wb;
        offsets.push(((i as f64 * wa + (i + 1) as f64 * wb) / w) as f32);
        weights.push(w as f32);
        i += 2;
    }
    (c[0] as f32, offsets, weights)
}

/// A pass's uniforms (`U`).
#[derive(Default)]
struct Uni {
    px: [f32; 2],
    dir: [f32; 2],
    a: [f32; 4],
    b: [f32; 4],
    w: Vec<f32>,
    o: Vec<f32>,
    project: [f32; 16],
    unproject: [f32; 16],
}

impl Uni {
    fn bytes(&self) -> Vec<u8> {
        let mut f = Vec::with_capacity(68);
        f.extend_from_slice(&self.px);
        f.extend_from_slice(&self.dir);
        f.extend_from_slice(&self.a);
        f.extend_from_slice(&self.b);
        for list in [&self.w, &self.o] {
            let mut l = list.clone();
            l.resize(12, 0.0);
            f.extend_from_slice(&l);
        }
        f.extend_from_slice(&self.project);
        f.extend_from_slice(&self.unproject);
        f.iter().flat_map(|x| x.to_le_bytes()).collect()
    }
}

/// One pass: `entry` into `target` from `inputs` (t0 to t4; the first repeated for the rest) and a
/// depth buffer, `add`ed on or in place of what is there.
struct Pass<'a> {
    entry: &'static str,
    target: (&'a wgpu::TextureView, wgpu::TextureFormat),
    add: bool,
    inputs: &'a [&'a wgpu::TextureView],
    depth: &'a wgpu::TextureView,
    u: Uni,
}

pub(crate) struct Fx {
    module: wgpu::ShaderModule,
    layout: wgpu::BindGroupLayout,
    pipeline_layout: wgpu::PipelineLayout,
    sampler: wgpu::Sampler,
    pipelines: HashMap<(&'static str, wgpu::TextureFormat, bool), wgpu::RenderPipeline>,
    targets: Option<Targets>,
    /// The ambient occlusion's, made on the first draw with it.
    ao: Option<Ao>,
    kernels: Vec<(f32, Vec<f32>, Vec<f32>)>,
}

impl Fx {
    pub(crate) fn new(device: &wgpu::Device) -> Fx {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("latch 3D effects"),
            source: wgpu::ShaderSource::Wgsl(format!("{FX}{}", crate::ao3d::WGSL).into()),
        });
        let tex = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("latch 3D effects"),
            entries: &[
                tex(0),
                tex(1),
                tex(2),
                tex(3),
                tex(4),
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 6,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 7,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("latch 3D effects"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        // The composer's targets: linear, clamped.
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let kernels = [6, 10, 14, 18, 22].into_iter().map(kernel).collect();
        Fx { module, layout, pipeline_layout, sampler, pipelines: HashMap::new(), targets: None, ao: None, kernels }
    }

    /// The render's colour and depth targets at `w` × `h`, for three.c to draw into.
    pub(crate) fn scene(&mut self, device: &wgpu::Device, w: u32, h: u32) -> (&wgpu::TextureView, &wgpu::TextureView) {
        if self.targets.as_ref().is_none_or(|t| t.size != (w, h)) {
            self.targets = Some(Targets::new(device, w, h));
        }
        let t = self.targets.as_ref().expect("made above");
        (&t.scene.view, &t.depth.view)
    }

    /// The occlusion's normals and depth at `w` × `h`, for three.c to draw into.
    pub(crate) fn normals(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        w: u32,
        h: u32,
    ) -> (&wgpu::TextureView, &wgpu::TextureView) {
        if self.ao.as_ref().is_none_or(|a| a.size != (w, h)) {
            self.ao = Some(Ao::new(device, queue, w, h));
        }
        let a = self.ao.as_ref().expect("made above");
        (&a.normal.view, &a.depth.view)
    }

    fn pipeline(
        &mut self,
        device: &wgpu::Device,
        entry: &'static str,
        format: wgpu::TextureFormat,
        add: bool,
    ) -> wgpu::RenderPipeline {
        let (module, layout) = (&self.module, &self.pipeline_layout);
        self.pipelines
            .entry((entry, format, add))
            .or_insert_with(|| {
                let one = wgpu::BlendComponent {
                    src_factor: wgpu::BlendFactor::One,
                    dst_factor: wgpu::BlendFactor::One,
                    operation: wgpu::BlendOperation::Add,
                };
                device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                    label: Some(entry),
                    layout: Some(layout),
                    vertex: wgpu::VertexState {
                        module,
                        entry_point: Some("vs"),
                        compilation_options: Default::default(),
                        buffers: &[],
                    },
                    fragment: Some(wgpu::FragmentState {
                        module,
                        entry_point: Some(entry),
                        compilation_options: Default::default(),
                        targets: &[Some(wgpu::ColorTargetState {
                            format,
                            blend: add.then_some(wgpu::BlendState { color: one, alpha: one }),
                            write_mask: wgpu::ColorWrites::ALL,
                        })],
                    }),
                    primitive: Default::default(),
                    depth_stencil: None,
                    multisample: Default::default(),
                    multiview_mask: None,
                    cache: None,
                })
            })
            .clone()
    }

    fn pass(&mut self, device: &wgpu::Device, enc: &mut wgpu::CommandEncoder, p: Pass<'_>) {
        let pipeline = self.pipeline(device, p.entry, p.target.1, p.add);
        let buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: None,
            contents: &p.u.bytes(),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let view = |k: usize| wgpu::BindingResource::TextureView(p.inputs.get(k).unwrap_or(&p.inputs[0]));
        let bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: view(0) },
                wgpu::BindGroupEntry { binding: 1, resource: view(1) },
                wgpu::BindGroupEntry { binding: 2, resource: view(2) },
                wgpu::BindGroupEntry { binding: 3, resource: view(3) },
                wgpu::BindGroupEntry { binding: 4, resource: view(4) },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(p.depth) },
                wgpu::BindGroupEntry { binding: 6, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                wgpu::BindGroupEntry { binding: 7, resource: buffer.as_entire_binding() },
            ],
        });
        let load = if p.add { wgpu::LoadOp::Load } else { wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT) };
        let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some(p.entry),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: p.target.0,
                resolve_target: None,
                depth_slice: None,
                ops: wgpu::Operations { load, store: wgpu::StoreOp::Store },
            })],
            ..Default::default()
        });
        pass.set_pipeline(&pipeline);
        pass.set_bind_group(0, &bg, &[]);
        pass.draw(0..3, 0..1);
    }

    /// The depth of three.c's render into [`Fx::scene`]'s targets as greys, into `out` (RGBA8): white
    /// at the camera, black at `range` and beyond.
    pub(crate) fn depth_picture(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        out: &wgpu::TextureView,
        range: f32,
        camera: &Lens,
    ) {
        let Some(t) = self.targets.take() else { return };
        let mut enc = device.create_command_encoder(&Default::default());
        let u = Uni { a: [range, 0.0, 0.0, 0.0], b: camera.planes(), ..Default::default() };
        let target = (out, wgpu::TextureFormat::Rgba8Unorm);
        let inputs = &[&t.ping.view];
        self.pass(
            device,
            &mut enc,
            Pass { entry: "distance_grey", target, add: false, inputs, depth: &t.depth.view, u },
        );
        queue.submit([enc.finish()]);
        self.targets = Some(t);
    }

    /// The passes after three.c's render into [`Fx::scene`]'s targets, ending in `out` (RGBA8,
    /// `w` × `h`, as the screen the composer's last pass draws to).
    pub(crate) fn run(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, out: &wgpu::TextureView, s: &Settings) {
        let Some(t) = self.targets.take() else { return };
        let mut enc = device.create_command_encoder(&Default::default());
        let px = |tex: &Tex| [1.0 / tex.texture.width() as f32, 1.0 / tex.texture.height() as f32];
        let full = px(&t.scene);
        let ao = self.ao.take();
        let kernels = self.kernels.clone();
        let mut pass = |entry: &'static str,
                        target: (&wgpu::TextureView, wgpu::TextureFormat),
                        add: bool,
                        inputs: &[&wgpu::TextureView],
                        u: Uni| {
            // (the occlusion's passes read the depth its normals were drawn with)
            let of_normals = ao.as_ref().filter(|_| matches!(entry, "gtao" | "denoise"));
            let depth = of_normals.map_or(&t.depth.view, |a| &a.depth.view);
            self.pass(device, &mut enc, Pass { entry, target, add, inputs, depth, u });
        };
        // The composer's read buffer: the render's, then each swapping pass's.
        let mut cur = &t.scene;
        if let (Some([radius, intensity]), Some(ao)) = (s.ao, &ao) {
            let Lens { project, unproject, .. } = s.camera;
            let [.., perspective, _] = s.camera.planes();
            let u = Uni { px: full, a: [radius, perspective, 0.0, 0.0], project, unproject, ..Default::default() };
            pass("gtao", (&ao.open.view, HALF), false, &[&ao.normal.view, &ao.square.view], u);
            let u = Uni { px: full, unproject, ..Default::default() };
            pass("denoise", (&ao.soft.view, HALF), false, &[&ao.open.view, &ao.normal.view, &ao.noise.view], u);
            let u = Uni { px: full, a: [intensity, 0.0, 0.0, 0.0], ..Default::default() };
            pass("ao_blend", (&t.ping.view, HALF), false, &[&cur.view, &ao.soft.view], u);
            cur = &t.ping;
        }
        // A pass's own target: the buffer the picture isn't in.
        let other = |cur: &Tex| if std::ptr::eq(cur, &t.ping) { &t.pong } else { &t.ping };
        if let Some(a) = s.dof {
            let u = Uni { px: full, a, b: s.camera.planes(), ..Default::default() };
            let next = other(cur);
            pass("bokeh", (&next.view, HALF), false, &[&cur.view], u);
            cur = next;
        }
        if let Some([strength, radius, threshold]) = s.bloom {
            let u = Uni { px: px(&t.bright), a: [threshold, 0.01, 0.0, 0.0], ..Default::default() };
            pass("high_pass", (&t.bright.view, HALF), false, &[&cur.view], u);
            let mut input = &t.bright;
            for (i, (center, offsets, weights)) in kernels.into_iter().enumerate() {
                let inv = px(&t.h[i]);
                let pairs = offsets.len() as f32;
                let u = |dir: [f32; 2]| Uni {
                    px: inv,
                    dir: [dir[0] * inv[0], dir[1] * inv[1]],
                    a: [center, pairs, 0.0, 0.0],
                    w: weights.clone(),
                    o: offsets.clone(),
                    ..Default::default()
                };
                pass("blur", (&t.h[i].view, HALF), false, &[&input.view], u([1.0, 0.0]));
                pass("blur", (&t.v[i].view, HALF), false, &[&t.h[i].view], u([0.0, 1.0]));
                input = &t.v[i];
            }
            let blurs: Vec<&wgpu::TextureView> = t.v.iter().map(|v| &v.view).collect();
            let u = Uni { px: px(&t.h[0]), a: [strength, radius, 0.0, 0.0], ..Default::default() };
            pass("composite", (&t.h[0].view, HALF), false, &blurs, u);
            let u = Uni { px: full, ..Default::default() };
            pass("copy", (&cur.view, HALF), true, &[&t.h[0].view], u);
        }
        let tone = [s.exposure, s.tone_mapping as f32, 1.0, 0.0];
        match s.vignette {
            Some(darkness) => {
                let next = other(cur);
                let u = Uni { px: full, a: tone, ..Default::default() };
                pass("output", (&next.view, HALF), false, &[&cur.view], u);
                let u = Uni { px: full, a: [1.0, darkness, 0.0, 0.0], ..Default::default() };
                pass("vignette", (out, wgpu::TextureFormat::Rgba8Unorm), false, &[&next.view], u);
            }
            None => {
                let u = Uni { px: full, a: tone, ..Default::default() };
                pass("output", (out, wgpu::TextureFormat::Rgba8Unorm), false, &[&cur.view], u);
            }
        }
        queue.submit([enc.finish()]);
        self.targets = Some(t);
        self.ao = ao;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kernels_pair_taps_as_three_does() {
        // kernelRadius 6: coefficients 0..5, pairs (1, 2), (3, 4), (5, -).
        let (c0, o, w) = kernel(6);
        assert_eq!(o.len(), 3);
        assert!((c0 - 0.39894 / 2.0).abs() < 1e-7);
        assert!(o[0] > 1.0 && o[0] < 2.0 && (o[2] - 5.0).abs() < 1e-6);
        assert!(w.iter().all(|w| *w > 0.0));
        assert_eq!(kernel(22).1.len(), 11);
    }

    #[test]
    fn halves_round_as_math_round() {
        assert_eq!(round(67.5), 68);
        assert_eq!(round(270.0 / 2.0), 135);
        assert_eq!(round(135.0 / 2.0), 68);
    }
}
