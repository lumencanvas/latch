//! Mip chains for the maps a material gets on a wire. The app's map of a canvas or a shader's
//! picture is a `CanvasTexture` (registry/3d/shared.ts's `convertToThreeTexture`): mipmapped
//! (`LinearMipmapLinearFilter`, `generateMipmaps`), its levels made again at each upload, which is
//! every frame (`needsUpdate`). WebGL's `generateMipmap` halves each level with a box filter: in
//! the stored values for an RGBA8 texture (no colour space), in linear light for an sRGB one
//! (SRGB8_ALPHA8, as three uploads a map whose colour space is sRGB). An sRGB map's levels here
//! are drawn through sRGB views of the same texture, so they're averaged decoded and stored encoded.
//! Here: the picture copied into a mipmapped texture of the same format, each level drawn from the
//! one above by one linear sample at the centre of each 2 × 2 block, which is their average.

use crate::gpu::FORMAT;

const SHADER: &str = r"
@group(0) @binding(0) var t: texture_2d<f32>;
@group(0) @binding(1) var s: sampler;
struct O { @builtin(position) p: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> O {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: O;
  o.p = vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
  o.uv = uv;
  return o;
}
@fragment fn fs(o: O) -> @location(0) vec4f { return textureSampleLevel(t, s, o.uv, 0.0); }
";

pub(crate) struct Mips {
    layout: wgpu::BindGroupLayout,
    /// Drawing stored values, and drawing through sRGB views.
    pipelines: [wgpu::RenderPipeline; 2],
    sampler: wgpu::Sampler,
}

const SRGB: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;

/// The levels three.js gives a `w` × `h` texture: down to 1 × 1 on its longer side.
pub(crate) fn levels(w: u32, h: u32) -> u32 {
    32 - w.max(h).max(1).leading_zeros()
}

impl Mips {
    pub(crate) fn new(device: &wgpu::Device) -> Mips {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("latch mips"),
            source: wgpu::ShaderSource::Wgsl(SHADER.into()),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("latch mips"),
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
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("latch mips"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = |format: wgpu::TextureFormat| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("latch mips"),
                layout: Some(&pipeline_layout),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some("fs"),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                multiview_mask: None,
                cache: None,
            })
        };
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        Mips { pipelines: [pipeline(FORMAT), pipeline(SRGB)], layout, sampler }
    }

    /// A mipmapped texture for a `w` × `h` picture (all its levels), for [`Mips::fill`].
    pub(crate) fn texture(device: &wgpu::Device, w: u32, h: u32) -> wgpu::Texture {
        device.create_texture(&wgpu::TextureDescriptor {
            label: Some("latch mipmapped map"),
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: levels(w, h),
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: FORMAT,
            usage: wgpu::TextureUsages::TEXTURE_BINDING
                | wgpu::TextureUsages::COPY_DST
                | wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[SRGB],
            texture_binding_view_dimension: None,
        })
    }

    /// `src` (one level, the same size) into `dst`'s first level, and each smaller level from the
    /// one above (averaged in linear light when `srgb`).
    pub(crate) fn fill(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        src: &wgpu::Texture,
        dst: &wgpu::Texture,
        srgb: bool,
    ) {
        let mut enc = device.create_command_encoder(&Default::default());
        enc.copy_texture_to_texture(src.as_image_copy(), dst.as_image_copy(), src.size());
        let level = |l: u32| {
            dst.create_view(&wgpu::TextureViewDescriptor {
                format: srgb.then_some(SRGB),
                base_mip_level: l,
                mip_level_count: Some(1),
                ..Default::default()
            })
        };
        for l in 1..dst.mip_level_count() {
            let (from, to) = (level(l - 1), level(l));
            let bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: wgpu::BindingResource::TextureView(&from) },
                    wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&self.sampler) },
                ],
            });
            let mut p = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("latch mips"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &to,
                    resolve_target: None,
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            p.set_pipeline(&self.pipelines[usize::from(srgb)]);
            p.set_bind_group(0, &bg, &[]);
            p.draw(0..3, 0..1);
        }
        queue.submit([enc.finish()]);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn levels_are_three_js_s() {
        assert_eq!(super::levels(1, 1), 1);
        assert_eq!(super::levels(2, 1), 2);
        assert_eq!(super::levels(256, 64), 9);
        assert_eq!(super::levels(300, 200), 9);
        assert_eq!(super::levels(512, 512), 10);
    }
}
