//! Environment 3D's light on the GPU host ([`latch_core::gfx::Gfx::three_environment`]): three
//! r187's `PMREMGenerator` in three.c, fed as the app feeds three's
//! (services/visual/environment.ts):
//!
//! - **room**: three's `RoomEnvironment` (examples/jsm/environments/RoomEnvironment.js) built in
//!   three.c object for object, then `fromScene(room, 0.04)`;
//! - **sky**: three's `Sky` shader (examples/jsm/objects/Sky.js, its clouds too) ported to WGSL
//!   and drawn into a half-float equirectangular texture four times as wide as the cube's side,
//!   which `fromEquirectangular` turns into the 256 cube the app's `fromScene(sky, 0, 0.1, 100)`
//!   renders. Its cube camera sits at the sky box's centre, so a texel is the sky along its
//!   direction either way; only the resampling differs (the sun's 0.5° disc is the visible part);
//! - **an HDRI**: `HDRLoader`'s half floats (`hdr`), fetched by the host's [`Fetch`], uploaded as
//!   three uploads them and given to `fromEquirectangular`, as the app gives it the texture.
//!
//! [`Fetch`]: latch_core::gfx::Fetch
//!
//! Every call into three.c is made under the host's lock (`gpu3d`).

use latch_core::gfx::{EnvFrom, ThreeEnv};
use latch_core::three::math::quat_from_euler_xyz;
use latch_three::sys::*;
use latch_three::webgpu::{texture_handle, texture_view_handle};
use latch_value::Value;
use latch_value::number::to_number;
use std::collections::HashMap;
use std::ffi::c_void;

/// The sky's half-float equirectangular texture: `fromEquirectangular` makes its cube a quarter
/// of this wide (`_setSize(width / 4)`), 256 as `fromScene`'s default.
const SKY_W: u32 = 1024;
const SKY_H: u32 = 512;

/// three's `Sky` (r187), its vertex stage's per-sky values worked out per texel. A texel's row 0
/// is the equirect's bottom (v = 0, looking straight down), as three samples one.
const SKY: &str = r"
struct Sky {
  sun: vec3<f32>, turbidity: f32,
  rayleigh: f32, mie_coefficient: f32, mie_g: f32, cloud_scale: f32,
  cloud_speed: f32, cloud_coverage: f32, cloud_density: f32, cloud_elevation: f32,
  show_sun_disc: f32, time: f32, size: vec2<f32>,
}
@group(0) @binding(0) var<uniform> u: Sky;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  var p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  return vec4(p[i], 0.0, 1.0);
}

const e = 2.71828182845904523536028747135266249775724709369995957;
const pi = 3.141592653589793238462643383279502884197169;
const totalRayleigh = vec3<f32>(5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5);
const MieConst = vec3<f32>(1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14);
const cutoffAngle = 1.6110731556870734;
const steepness = 1.5;
const EE = 1000.0;
const rayleighZenithLength = 8.4e3;
const mieZenithLength = 1.25e3;
const sunAngularDiameterCos = 0.999956676946448443553574619906976478926848692873900859324;
const THREE_OVER_SIXTEENPI = 0.05968310365946075;
const ONE_OVER_FOURPI = 0.07957747154594767;

fn sunIntensity(zenithAngleCos: f32) -> f32 {
  let z = clamp(zenithAngleCos, -1.0, 1.0);
  return EE * max(0.0, 1.0 - pow(e, -((cutoffAngle - acos(z)) / steepness)));
}

fn totalMie(T: f32) -> vec3<f32> {
  let c = (0.2 * T) * 10e-18;
  return 0.434 * c * MieConst;
}

fn gradient(i: vec2<f32>) -> vec2<f32> {
  var p = fract(i.xyx * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.xx + p.yz) * p.zy) * 2.0 - 1.0;
}

fn noise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = dot(gradient(i), f);
  let b = dot(gradient(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  let c = dot(gradient(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  let d = dot(gradient(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y) * 1.6;
}

fn fbm(p0: vec2<f32>, drift: f32) -> f32 {
  var p = p0;
  var result = 0.0;
  var amplitude = 1.0;
  for (var i = 0; i < 4; i++) {
    result += amplitude * noise(p);
    amplitude *= 0.5;
    p = p * 2.0 + drift;
  }
  return result;
}

fn rayleighPhase(cosTheta: f32) -> f32 {
  return THREE_OVER_SIXTEENPI * (1.0 + pow(cosTheta, 2.0));
}

fn hgPhase(cosTheta: f32, g: f32) -> f32 {
  let g2 = pow(g, 2.0);
  let inverse = 1.0 / pow(1.0 - 2.0 * g * cosTheta + g2, 1.5);
  return ONE_OVER_FOURPI * ((1.0 - g2) * inverse);
}

@fragment fn sky(@builtin(position) pos: vec4<f32>) -> @location(0) vec4<f32> {
  // three's equirectUV, inverted.
  let uv = pos.xy / u.size;
  let phi = (uv.x - 0.5) * 2.0 * pi;
  let lat = (uv.y - 0.5) * pi;
  let direction = vec3(cos(phi) * cos(lat), sin(lat), sin(phi) * cos(lat));

  // The vertex stage's.
  let vSunDirection = normalize(u.sun);
  let vSunE = sunIntensity(vSunDirection.y);
  let vSunfade = 1.0 - clamp(1.0 - exp(u.sun.y / 450000.0), 0.0, 1.0);
  let rayleighCoefficient = u.rayleigh - (1.0 * (1.0 - vSunfade));
  let vBetaR = totalRayleigh * rayleighCoefficient;
  let vBetaM = totalMie(u.turbidity) * u.mie_coefficient;

  let zenithAngle = acos(max(0.0, direction.y));
  let inverse = 1.0 / (cos(zenithAngle) + 0.15 * pow(93.885 - ((zenithAngle * 180.0) / pi), -1.253));
  let sR = rayleighZenithLength * inverse;
  let sM = mieZenithLength * inverse;
  let Fex = exp(-(vBetaR * sR + vBetaM * sM));

  let cosTheta = dot(direction, vSunDirection);
  let rPhase = rayleighPhase(cosTheta * 0.5 + 0.5);
  let betaRTheta = vBetaR * rPhase;
  let mPhase = hgPhase(cosTheta, u.mie_g);
  let betaMTheta = vBetaM * mPhase;

  var Lin = pow(vSunE * ((betaRTheta + betaMTheta) / (vBetaR + vBetaM)) * (1.0 - Fex), vec3(1.5));
  Lin *= mix(vec3(1.0), pow(vSunE * ((betaRTheta + betaMTheta) / (vBetaR + vBetaM)) * Fex, vec3(1.0 / 2.0)),
             clamp(pow(1.0 - vSunDirection.y, 5.0), 0.0, 1.0));

  let L0 = vec3(0.1) * Fex;
  let sundisc = clamp((cosTheta - sunAngularDiameterCos) * 50000.0, 0.0, 1.0) * u.show_sun_disc;
  let sundiscColor = (760.0 * sundisc) * min(vSunE * Fex, vec3(80.0));
  var texColor = (Lin + L0) * 0.04 + sundiscColor + vec3(0.0, 0.0003, 0.00075);

  if (direction.y > 0.0 && u.cloud_coverage > 0.0) {
    let elevation = mix(1.0, 0.1, u.cloud_elevation);
    var cloudUV = direction.xz / (direction.y * elevation);
    cloudUV *= u.cloud_scale;
    cloudUV += u.time * u.cloud_speed;
    let evolve = u.time * u.cloud_speed * 300.0;
    let cloudNoise = clamp(fbm(cloudUV * 1000.0, evolve) * 0.7 + 0.5, 0.0, 1.0);
    let region = noise(cloudUV * 300.0) * 0.37 + 0.5;
    let cov = clamp(u.cloud_coverage + (region - 0.5) * 0.6, 0.0, 1.0);
    let threshold = 1.0 - cov;
    var cloudMask = smoothstep(threshold, threshold + 0.3, cloudNoise);
    let horizonFade = smoothstep(0.0, 0.03 + 0.06 * u.cloud_elevation, direction.y);
    cloudMask *= horizonFade;
    let dayFactor = smoothstep(-0.08, 0.3, vSunDirection.y);
    let sunColor = vSunE * Fex * 0.22 * 0.04;
    let skyAmbient = Lin * 0.04 + vec3(0.0, 0.0003, 0.00075);
    let depth = max(0.0, cloudNoise - threshold);
    let beer = exp(depth * -4.0);
    let powder = 1.0 - beer * beer;
    let shade = mix(0.45, 1.0, clamp(beer * powder * 2.6, 0.0, 1.0));
    let silver = clamp(0.51 / pow(1.49 - cosTheta * 1.4, 1.5), 0.0, 3.0);
    let edge = cloudMask * (1.0 - cloudMask) * 4.0;
    var cloudColor = skyAmbient + sunColor * shade;
    cloudColor += sunColor * silver * edge * 0.6;
    cloudColor *= max(dayFactor, 0.03);
    let alpha = (1.0 - exp(depth * u.cloud_density * -12.0)) * horizonFade;
    texColor -= L0 * 0.04 * alpha;
    let cloudAerial = mix(texColor, cloudColor, Fex);
    texColor = mix(texColor, cloudAerial, alpha);
  }
  return vec4(texColor, 1.0);
}";

/// [`SKY`]'s pipeline and its uniforms.
struct SkyPass {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    buffer: wgpu::Buffer,
}

impl SkyPass {
    fn new(device: &wgpu::Device) -> SkyPass {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("latch sky"),
            source: wgpu::ShaderSource::Wgsl(SKY.into()),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("latch sky"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vs"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("sky"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::TextureFormat::Rgba16Float.into())],
            }),
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        let buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("latch sky"),
            size: 64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        SkyPass { pipeline, layout, buffer }
    }

    /// The sky with `uniforms` (as `EnvFrom::Sky` lists them), drawn into a new texture.
    fn draw(&self, device: &wgpu::Device, queue: &wgpu::Queue, uniforms: &[(&'static str, Value)]) -> wgpu::Texture {
        let get =
            |name: &str, d: f64| uniforms.iter().find(|(n, _)| *n == name).map_or(d, |(_, v)| to_number(v)) as f32;
        let sun: Vec<f32> = match uniforms.iter().find(|(n, _)| *n == "sunPosition") {
            Some((_, Value::Array(xs))) if xs.len() == 3 => xs.iter().map(|x| to_number(x) as f32).collect(),
            _ => vec![0.0; 3],
        };
        let values: [f32; 16] = [
            sun[0],
            sun[1],
            sun[2],
            get("turbidity", 2.0),
            get("rayleigh", 1.0),
            get("mieCoefficient", 0.005),
            get("mieDirectionalG", 0.8),
            get("cloudScale", 0.0002),
            get("cloudSpeed", 0.00002),
            get("cloudCoverage", 0.4),
            get("cloudDensity", 0.4),
            get("cloudElevation", 0.5),
            get("showSunDisc", 1.0),
            get("time", 0.0),
            SKY_W as f32,
            SKY_H as f32,
        ];
        let bytes: Vec<u8> = values.iter().flat_map(|v| v.to_le_bytes()).collect();
        queue.write_buffer(&self.buffer, 0, &bytes);
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("latch sky"),
            size: wgpu::Extent3d { width: SKY_W, height: SKY_H, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let view = texture.create_view(&Default::default());
        let bind = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.layout,
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: self.buffer.as_entire_binding() }],
        });
        let mut enc = device.create_command_encoder(&Default::default());
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("latch sky"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &view,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &bind, &[]);
            pass.draw(0..3, 0..1);
        }
        queue.submit([enc.finish()]);
        texture
    }
}

/// The PMREMs made, by the number the store's texture stands for.
pub(crate) struct Envs {
    generator: *mut t3_pmrem_generator,
    made: HashMap<u64, *mut t3_render_target>,
    next: u64,
    sky: Option<SkyPass>,
}

impl Envs {
    pub(crate) fn new() -> Envs {
        Envs { generator: std::ptr::null_mut(), made: HashMap::new(), next: 0, sky: None }
    }

    /// The PMREM numbered `n`'s texture, while it's held.
    pub(crate) fn texture(&self, n: u64) -> Option<*mut t3_texture> {
        // Safety: a target this holds.
        self.made.get(&n).map(|rt| unsafe { (**rt).texture })
    }

    /// A PMREM for `env` on renderer `r`: its number, or 0 when it can't be made.
    ///
    /// # Safety
    /// `r` is the host's live renderer, called under its lock.
    pub(crate) unsafe fn make(
        &mut self,
        r: *mut t3_renderer,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        env: &ThreeEnv,
        hdr: Option<&crate::hdr::Hdr>,
    ) -> Result<u64, String> {
        unsafe {
            if self.generator.is_null() {
                self.generator = t3_pmrem_generator_new(r);
            }
            let rt = match &env.from {
                EnvFrom::Room => {
                    let [sigma, near, far] = env.planes.unwrap_or([0.04, 0.1, 100.0]);
                    let room = room();
                    let rt = t3_pmrem_from_scene(self.generator, room, sigma as f32, near as f32, far as f32);
                    t3_release(room as *mut c_void);
                    rt
                }
                EnvFrom::Sky { uniforms, .. } => {
                    let sky = self.sky.get_or_insert_with(|| SkyPass::new(device));
                    let texture = sky.draw(device, queue, uniforms);
                    let view = texture.create_view(&Default::default());
                    // three.c owns the handles it's given.
                    let t = t3_texture_from_wgpu(
                        texture_handle(&texture) as *mut c_void,
                        texture_view_handle(&view) as *mut c_void,
                        SKY_W as i32,
                        SKY_H as i32,
                        1,
                        false,
                        true,
                    );
                    let rt = t3_pmrem_from_equirectangular(self.generator, t);
                    t3_release(t as *mut c_void);
                    rt
                }
                EnvFrom::Equirect(_) => {
                    let Some(hdr) = hdr else { return Err("the HDRI isn't loaded".into()) };
                    let (texture, width, height) = hdr_texture(device, queue, hdr);
                    let view = texture.create_view(&Default::default());
                    // `fromEquirectangular(texture)`: linear filtering, no mipmaps (the loader's).
                    let t = t3_texture_from_wgpu(
                        texture_handle(&texture) as *mut c_void,
                        texture_view_handle(&view) as *mut c_void,
                        width as i32,
                        height as i32,
                        1,
                        false,
                        true,
                    );
                    let rt = t3_pmrem_from_equirectangular(self.generator, t);
                    t3_release(t as *mut c_void);
                    rt
                }
            };
            if rt.is_null() {
                return Err("three.c couldn't make the environment's PMREM".into());
            }
            self.next += 1;
            self.made.insert(self.next, rt);
            Ok(self.next)
        }
    }

    /// `target.dispose()`.
    pub(crate) fn free(&mut self, n: u64) {
        if let Some(rt) = self.made.remove(&n) {
            // Safety: our hold, given up once.
            unsafe { t3_release(rt as *mut c_void) };
        }
    }
}

impl Drop for Envs {
    fn drop(&mut self) {
        for (_, rt) in self.made.drain() {
            // Safety: our holds.
            unsafe { t3_release(rt as *mut c_void) };
        }
        if !self.generator.is_null() {
            // Safety: made by `make`, destroyed once.
            unsafe { t3_pmrem_generator_destroy(self.generator) };
        }
    }
}

/// An HDRI as three uploads the loader's `DataTexture`: half floats, `flipY` (the file's top row
/// at v = 1, so its last row is texel row 0 here, the equirect's bottom), with its size. Where
/// WebGL's upload fails (no texels, a side past the GPU's largest, or fewer half floats than the
/// size needs), the texture is incomplete and samples black, opaque: so it is here, one such texel.
fn hdr_texture(device: &wgpu::Device, queue: &wgpu::Queue, hdr: &crate::hdr::Hdr) -> (wgpu::Texture, u32, u32) {
    let max = device.limits().max_texture_dimension_2d;
    let (w, h) = (hdr.width as usize, hdr.height as usize);
    let fails = w == 0 || h == 0 || hdr.width > max || hdr.height > max || hdr.rgba.len() < w * h * 4;
    let black = [0, 0, 0, 0x3c00];
    let (width, height, rows): (u32, u32, Vec<&[u16]>) = if fails {
        (1, 1, vec![&black[..]])
    } else {
        (hdr.width, hdr.height, hdr.rgba[..w * h * 4].chunks_exact(w * 4).rev().collect())
    };
    let size = wgpu::Extent3d { width, height, depth_or_array_layers: 1 };
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("hdri"),
        size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
        texture_binding_view_dimension: None,
    });
    let bytes: Vec<u8> = rows.into_iter().flatten().flat_map(|h| h.to_le_bytes()).collect();
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        &bytes,
        wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(width * 8), rows_per_image: Some(height) },
        size,
    );
    (texture, width, height)
}

/// `new RoomEnvironment()` (r187): a lit box of a room with six boxes in it and six emissive
/// panels, the scene moved down 3.5.
///
/// # Safety
/// Calls three.c; the scene returned is the caller's hold.
unsafe fn room() -> *mut t3_scene {
    unsafe {
        let scene = t3_scene_new();
        t3_object_set_position(scene as *mut c_void, 0.0, -3.5, 0.0);
        let geometry = t3_box_geometry_new(1.0, 1.0, 1.0, 1, 1, 1);
        // `geometry.deleteAttribute('uv')`.
        t3_geometry_set_attribute(geometry, T3_ATTR_UV, std::ptr::null_mut());
        let room_material = t3_material_new(T3_MESH_STANDARD_MATERIAL);
        (*room_material).side = T3_BACK_SIDE;
        let box_material = t3_material_new(T3_MESH_STANDARD_MATERIAL);
        let add = |parent: *mut t3_scene, o: *mut c_void| {
            t3_object_add(parent as *mut t3_object, o);
            t3_release(o);
        };
        let main = t3_point_light_new(0xffffff, 900.0, 28.0, 2.0);
        t3_object_set_position(main as *mut c_void, 0.418, 16.199, 0.300);
        add(scene, main as *mut c_void);
        let room = t3_mesh_new(geometry, room_material);
        t3_object_set_position(room as *mut c_void, -0.757, 13.219, 0.717);
        t3_object_set_scale(room as *mut c_void, 31.713, 28.305, 28.591);
        add(scene, room as *mut c_void);
        let boxes = t3_instanced_mesh_new(geometry, box_material, 6);
        let placed: [([f64; 3], f64, [f64; 3]); 6] = [
            ([-10.906, 2.009, 1.846], -0.195, [2.328, 7.905, 4.651]),
            ([-5.607, -0.754, -0.758], 0.994, [1.970, 1.534, 3.955]),
            ([6.167, 0.857, 7.803], 0.561, [3.927, 6.285, 3.687]),
            ([-2.017, 0.018, 6.124], 0.333, [2.002, 4.566, 2.064]),
            ([2.291, -0.756, -2.621], -0.286, [1.546, 1.552, 1.496]),
            ([-2.193, -0.369, -5.547], 0.516, [3.875, 3.487, 2.986]),
        ];
        for (i, (p, ry, s)) in placed.iter().enumerate() {
            let q = quat_from_euler_xyz(0.0, *ry, 0.0);
            let mut m = t3_mat4::default();
            t3_mat4_compose_d(&mut m, p.as_ptr(), q.as_ptr(), s.as_ptr());
            t3_instanced_mesh_set_matrix_at(boxes, i as i32, &m);
        }
        add(scene, boxes as *mut c_void);
        // `createAreaLightMaterial(intensity)`: black, lit only by its own emission.
        let panels: [(f64, [f32; 3], [f32; 3]); 6] = [
            (50.0, [-16.116, 14.37, 8.208], [0.1, 2.428, 2.739]),
            (50.0, [-16.109, 18.021, -8.207], [0.1, 2.425, 2.751]),
            (17.0, [14.904, 12.198, -1.832], [0.15, 4.265, 6.331]),
            (43.0, [-0.462, 8.89, 14.520], [4.38, 5.441, 0.088]),
            (20.0, [3.235, 11.486, -12.541], [2.5, 2.0, 0.1]),
            (100.0, [0.0, 20.0, 0.0], [1.0, 0.1, 1.0]),
        ];
        for (intensity, p, s) in panels {
            let m = t3_material_new(T3_MESH_LAMBERT_MATERIAL);
            (*m).color = t3_color { r: 0.0, g: 0.0, b: 0.0 };
            (*m).emissive = t3_color { r: 1.0, g: 1.0, b: 1.0 };
            (*m).emissive_intensity = intensity as f32;
            let panel = t3_mesh_new(geometry, m);
            t3_release(m as *mut c_void);
            t3_object_set_position(panel as *mut c_void, p[0], p[1], p[2]);
            t3_object_set_scale(panel as *mut c_void, s[0], s[1], s[2]);
            add(scene, panel as *mut c_void);
        }
        t3_release(geometry as *mut c_void);
        t3_release(room_material as *mut c_void);
        t3_release(box_material as *mut c_void);
        scene
    }
}
