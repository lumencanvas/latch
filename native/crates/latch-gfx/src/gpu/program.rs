//! One shader's program: its stages rewritten and compiled ([`crate::glsl`]), where each uniform
//! sits, the values it holds, and its draw into a target.
//!
//! Most shaders have a fragment stage only, drawn as one triangle over the target. Shader's own
//! vertex code gets three's quad instead, its corners the code's to move, with back faces left out
//! as the app's `ShaderMaterial` has them. The app's targets have a depth buffer too, which has
//! nothing to do: the quad's two triangles share an edge, so two that both face front don't overlap.

use super::{FORMAT, Gpu, error};
use crate::glsl;
use latch_core::gfx::{UniformDef, UniformValue};
use latch_value::Value;
use latch_value::number::{to_int32, to_number};
use std::collections::HashMap;

/// One triangle over the target. `uv` is (0, 0) at the bottom left, as on three's plane; y is
/// flipped so texel row 0 is v = 0.
const FULLSCREEN: &str = r"
struct VOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn main(@builtin(vertex_index) i: u32) -> VOut {
  var p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  var o: VOut;
  o.pos = vec4(p[i].x, -p[i].y, 0.0, 1.0);
  o.uv = (p[i] + 1.0) * 0.5;
  return o;
}";

/// What programs draw: the triangle's vertex stage, and three's quad for one with its own.
pub(super) struct Quad {
    fullscreen: wgpu::ShaderModule,
    corners: wgpu::Buffer,
    indices: wgpu::Buffer,
}

impl Quad {
    pub(super) fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let buffer = |bytes: Vec<u8>, usage| {
            let buffer = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("latch quad"),
                size: bytes.len() as u64,
                usage: usage | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            queue.write_buffer(&buffer, 0, &bytes);
            buffer
        };
        Quad {
            fullscreen: device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("latch fullscreen"),
                source: wgpu::ShaderSource::Wgsl(FULLSCREEN.into()),
            }),
            corners: buffer(
                glsl::CORNERS.iter().flatten().flat_map(|x| x.to_le_bytes()).collect(),
                wgpu::BufferUsages::VERTEX,
            ),
            indices: buffer(glsl::INDICES.iter().flat_map(|i| i.to_le_bytes()).collect(), wgpu::BufferUsages::INDEX),
        }
    }
}

/// Where a uniform sits in the block.
struct Member {
    offset: u32,
    kind: naga::ScalarKind,
    comps: u32,
    stride: u32,
    count: u32,
}

/// One stage's bind group: its uniforms' block, then its textures and their samplers.
struct Stage {
    layout: wgpu::BindGroupLayout,
    ubo_size: u64,
    /// By uniform name (a `bool` by its own name, not `<name>_i`).
    members: HashMap<String, Member>,
    samplers: Vec<String>,
    /// Which samplers are cubes.
    cubes: Vec<bool>,
}

pub(super) struct Program {
    pipeline: wgpu::RenderPipeline,
    fragment: Stage,
    /// Shader's own vertex code's.
    vertex: Option<Stage>,
    /// The material's uniform values: what the last render set, else the compile's defaults.
    pub(super) values: HashMap<String, UniformValue>,
}

impl Program {
    /// A fragment shader as WebGL would get it (GLSL ES 1.0, wrapped), and its own vertex shader's
    /// code if it has one, rewritten and built.
    pub(super) fn compile(
        gpu: &Gpu,
        fragment: &str,
        vertex: Option<&str>,
        defs: &[UniformDef],
    ) -> Result<Program, String> {
        let own = vertex.map(glsl::vertex);
        let code = match &own {
            Some((_, varyings)) => glsl::fragment(fragment, varyings).map_err(error)?,
            None => glsl::to_vulkan(fragment),
        };
        let device = &gpu.device;
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let built = Self::build(gpu, &code, own.map(|(v, _)| v).as_ref());
        // Popped whatever happened: scopes nest.
        let refused = pollster::block_on(scope.pop());
        let (pipeline, fragment, vertex) = built?;
        if let Some(e) = refused {
            return Err(error(e));
        }
        let values = defs.iter().map(|d| (d.name.clone(), default_value(d))).collect();
        Ok(Program { pipeline, fragment, vertex, values })
    }

    /// The pipeline of the two stages, and each one's bind group.
    fn build(
        gpu: &Gpu,
        fragment: &glsl::Vulkan,
        vertex: Option<&glsl::Vulkan>,
    ) -> Result<(wgpu::RenderPipeline, Stage, Option<Stage>), String> {
        let device = &gpu.device;
        let vertex = match vertex {
            Some(v) => {
                Some(Stage::compile(device, naga::ShaderStage::Vertex, v).map_err(|e| format!("Vertex shader: {e}"))?)
            }
            None => None,
        };
        let (module, fragment) = Stage::compile(device, naga::ShaderStage::Fragment, fragment)?;
        let layouts: Vec<_> =
            [Some(&fragment), vertex.as_ref().map(|(_, s)| s)].into_iter().flatten().map(|s| Some(&s.layout)).collect();
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &layouts,
            immediate_size: 0,
        });
        let corners = [Some(wgpu::VertexBufferLayout {
            array_stride: 32,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2],
        })];
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: None,
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: vertex.as_ref().map_or(&gpu.quad.fullscreen, |(m, _)| m),
                entry_point: Some("main"),
                buffers: if vertex.is_some() { &corners } else { &[] },
                compilation_options: Default::default(),
            },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("main"),
                targets: &[Some(FORMAT.into())],
                compilation_options: Default::default(),
            }),
            primitive: wgpu::PrimitiveState {
                // A front face goes round the other way with y flipped.
                front_face: wgpu::FrontFace::Cw,
                cull_mode: vertex.is_some().then_some(wgpu::Face::Back),
                ..Default::default()
            },
            depth_stencil: None,
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        Ok((pipeline, fragment, vertex.map(|(_, s)| s)))
    }

    /// Draw it into `target`, cleared. `texture` finds a texture value's view: none, and the shader
    /// reads the blank one.
    pub(super) fn draw<'a>(
        &self,
        gpu: &'a Gpu,
        target: &wgpu::TextureView,
        texture: impl Fn(&Value) -> Option<&'a wgpu::TextureView>,
    ) {
        let fragment = self.fragment.bind(gpu, &self.values, &texture);
        let vertex = self.vertex.as_ref().map(|s| s.bind(gpu, &self.values, &texture));
        let mut enc = gpu.device.create_command_encoder(&Default::default());
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &fragment, &[]);
            match &vertex {
                Some(group) => {
                    pass.set_bind_group(glsl::VERTEX_SET, group, &[]);
                    pass.set_vertex_buffer(0, gpu.quad.corners.slice(..));
                    pass.set_index_buffer(gpu.quad.indices.slice(..), wgpu::IndexFormat::Uint16);
                    pass.draw_indexed(0..glsl::INDICES.len() as u32, 0, 0..1);
                }
                None => pass.draw(0..3, 0..1),
            }
        }
        gpu.queue.submit([enc.finish()]);
    }
}

impl Stage {
    /// `v`, parsed and laid out by naga.
    fn compile(
        device: &wgpu::Device,
        stage: naga::ShaderStage,
        v: &glsl::Vulkan,
    ) -> Result<(wgpu::ShaderModule, Stage), String> {
        let module = naga::front::glsl::Frontend::default()
            .parse(&naga::front::glsl::Options::from(stage), &v.code)
            .map_err(|e| error(e.emit_to_string(&v.code)))?;
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module)
            .map_err(|e| error(e.emit_to_string(&v.code)))?;
        let (members, ubo_size) = members(&module, &v.bools)?;

        let visibility = match stage {
            naga::ShaderStage::Vertex => wgpu::ShaderStages::VERTEX,
            _ => wgpu::ShaderStages::FRAGMENT,
        };
        let entry = |binding, ty| wgpu::BindGroupLayoutEntry { binding, visibility, ty, count: None };
        let mut entries = Vec::new();
        if ubo_size > 0 {
            entries.push(entry(
                0,
                wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
            ));
        }
        for (i, cube) in (0..).zip(&v.cubes) {
            entries.push(entry(
                1 + 2 * i,
                wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: true },
                    view_dimension: if *cube {
                        wgpu::TextureViewDimension::Cube
                    } else {
                        wgpu::TextureViewDimension::D2
                    },
                    multisampled: false,
                },
            ));
            entries.push(entry(2 + 2 * i, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)));
        }
        let layout =
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &entries });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: None,
            source: wgpu::ShaderSource::Naga(std::borrow::Cow::Owned(module)),
        });
        Ok((module, Stage { layout, ubo_size, members, samplers: v.samplers.clone(), cubes: v.cubes.clone() }))
    }

    /// Its bind group under `values`.
    fn bind<'a>(
        &self,
        gpu: &'a Gpu,
        values: &HashMap<String, UniformValue>,
        texture: &impl Fn(&Value) -> Option<&'a wgpu::TextureView>,
    ) -> wgpu::BindGroup {
        let ubo = self.block(values);
        let buf = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: None,
            size: (ubo.len() as u64).max(16),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        gpu.queue.write_buffer(&buf, 0, &ubo);
        let mut entries = Vec::new();
        if self.ubo_size > 0 {
            entries.push(wgpu::BindGroupEntry { binding: 0, resource: buf.as_entire_binding() });
        }
        for (i, s) in self.samplers.iter().enumerate() {
            let view = match values.get(s) {
                _ if self.cubes[i] => &gpu.blank_cube,
                Some(UniformValue::Texture(Some(v))) => texture(v).unwrap_or(&gpu.blank),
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
        gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.layout,
            entries: &entries,
        })
    }

    /// The block's bytes for these values.
    fn block(&self, values: &HashMap<String, UniformValue>) -> Vec<u8> {
        let mut ubo = vec![0u8; self.ubo_size as usize];
        for (name, m) in &self.members {
            let Some(v) = values.get(name) else { continue };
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
}

/// The block's layout as naga laid it out, and its size. `bools`: the uniforms it holds as
/// `<name>_i`.
fn members(module: &naga::Module, bools: &[String]) -> Result<(HashMap<String, Member>, u64), String> {
    let mut members = HashMap::new();
    let mut size = 0;
    for (_, var) in module.global_variables.iter() {
        if var.space != naga::AddressSpace::Uniform {
            continue;
        }
        let naga::TypeInner::Struct { members: ms, span } = &module.types[var.ty].inner else { continue };
        size = u64::from(*span);
        for m in ms {
            let name = m.name.clone().unwrap_or_default();
            let name = match name.strip_suffix("_i") {
                Some(b) if bools.iter().any(|x| x == b) => b.to_owned(),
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
    Ok((members, size))
}

/// A uniform's starting value, as `compileShader` gives three's uniforms object.
fn default_value(d: &UniformDef) -> UniformValue {
    let nums = |v: &Value| match v {
        Value::Array(a) => a.iter().map(to_number).collect(),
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
            v => to_number(v),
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
