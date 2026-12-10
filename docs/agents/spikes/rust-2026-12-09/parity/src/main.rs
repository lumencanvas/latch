//! SPIKE: render one naga-translated LATCH fragment shader headless through wgpu (Metal on a Mac)
//! and write raw RGBA8, rows bottom-first (as WebGL's readPixels gives them).
//! usage: wgpu-render <shader.wgsl> <uniforms.json> <input.rgba> <size> <out.rgba>
use std::{collections::HashMap, fs, num::NonZeroU32};

const VERTEX: &str = r#"
struct VOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32> }
@vertex fn main(@builtin(vertex_index) i: u32) -> VOut {
  // One triangle covering the target; uv is (0,0) bottom-left, as on three's plane.
  var p = array<vec2<f32>, 3>(vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  var o: VOut; o.pos = vec4(p[i], 0.0, 1.0); o.uv = (p[i] + 1.0) * 0.5; return o;
}"#;

fn floats(v: &serde_json::Value) -> Vec<f64> {
    match v {
        serde_json::Value::Number(n) => vec![n.as_f64().unwrap()],
        serde_json::Value::Bool(b) => vec![if *b { 1.0 } else { 0.0 }],
        serde_json::Value::Array(a) => a.iter().flat_map(floats).collect(),
        serde_json::Value::Object(o) => ["x", "y", "z", "w"].iter().filter_map(|k| o.get(*k)).flat_map(floats).collect(),
        _ => vec![],
    }
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (wgsl, uni, input, size, out) = (&a[1], &a[2], &a[3], a[4].parse::<u32>().unwrap(), &a[5]);
    let src = fs::read_to_string(wgsl).unwrap();
    let values: HashMap<String, serde_json::Value> = serde_json::from_str(&fs::read_to_string(uni).unwrap()).unwrap();
    let module = naga::front::wgsl::parse_str(&src).expect("wgsl");

    // Reflect the uniform block's layout and the texture/sampler bindings from the shader itself.
    let mut ubo: Vec<u8> = vec![];
    let mut ubo_binding = None;
    let mut textures = vec![];
    let mut samplers = vec![];
    for (_, var) in module.global_variables.iter() {
        let Some(b) = &var.binding else { continue };
        match &module.types[var.ty].inner {
            naga::TypeInner::Struct { members, span } if var.space == naga::AddressSpace::Uniform => {
                ubo = vec![0u8; *span as usize];
                ubo_binding = Some(b.binding);
                for m in members {
                    let name = m.name.clone().unwrap_or_default();
                    // naga appends `_` to names ending in a digit (u_color1 → u_color1_); bools went in as `<name>_i`.
                    let base = name.strip_suffix('_').filter(|n| n.ends_with(|c: char| c.is_ascii_digit())).unwrap_or(&name);
                    let v = values.get(base).or_else(|| base.strip_suffix("_i").and_then(|n| values.get(n)));
                    let Some(v) = v else { eprintln!("  no value for {name}"); continue };
                    let nums = floats(v);
                    // (scalar kind, components per element, element stride)
                    let (kind, comps, stride, count) = match &module.types[m.ty].inner {
                        naga::TypeInner::Scalar(s) => (s.kind, 1, 4, 1),
                        naga::TypeInner::Vector { size, scalar } => (scalar.kind, *size as u32, 0, 1),
                        naga::TypeInner::Array { base, size: naga::ArraySize::Constant(n), stride } => match &module.types[*base].inner {
                            naga::TypeInner::Scalar(s) => (s.kind, 1, *stride, n.get()),
                            naga::TypeInner::Vector { size, scalar } => (scalar.kind, *size as u32, *stride, n.get()),
                            t => panic!("array of {t:?}"),
                        },
                        t => panic!("uniform {name}: {t:?}"),
                    };
                    for e in 0..count {
                        for c in 0..comps {
                            let x = nums.get((e * comps + c) as usize).copied().unwrap_or(0.0);
                            let at = (m.offset + e * stride + c * 4) as usize;
                            let bytes = match kind {
                                naga::ScalarKind::Float => (x as f32).to_le_bytes(),
                                naga::ScalarKind::Sint => (x as i32).to_le_bytes(),
                                naga::ScalarKind::Uint => (x as u32).to_le_bytes(),
                                naga::ScalarKind::Bool => (if x != 0.0 { 1u32 } else { 0 }).to_le_bytes(),
                                k => panic!("{k:?}"),
                            };
                            ubo[at..at + 4].copy_from_slice(&bytes);
                        }
                    }
                }
            }
            naga::TypeInner::Image { dim: naga::ImageDimension::D2, .. } => textures.push(b.binding),
            naga::TypeInner::Sampler { .. } => samplers.push(b.binding),
            t => panic!("binding {}: {t:?}", b.binding),
        }
    }

    pollster::block_on(async {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let adapter = instance.request_adapter(&wgpu::RequestAdapterOptions::default()).await.expect("adapter");
        let (device, queue) = adapter.request_device(&wgpu::DeviceDescriptor::default()).await.expect("device");
        let fmt = wgpu::TextureFormat::Rgba8Unorm;
        let ext = wgpu::Extent3d { width: size, height: size, depth_or_array_layers: 1 };
        let tex = |usage| device.create_texture(&wgpu::TextureDescriptor { label: None, size: ext, mip_level_count: 1, sample_count: 1, dimension: wgpu::TextureDimension::D2, format: fmt, usage, view_formats: &[], texture_binding_view_dimension: None });

        // The input picture, rows bottom-first: texel row 0 is v = 0 in both APIs.
        let pixels = fs::read(input).unwrap();
        let input_tex = tex(wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST);
        queue.write_texture(input_tex.as_image_copy(), &pixels, wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(size * 4), rows_per_image: None }, ext);
        let input_view = input_tex.create_view(&Default::default());
        // three's render targets: linear filtering, clamp to edge, no mipmaps.
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor { mag_filter: wgpu::FilterMode::Linear, min_filter: wgpu::FilterMode::Linear, ..Default::default() });

        let vis = wgpu::ShaderStages::FRAGMENT;
        let mut layout_entries = vec![];
        if let Some(b) = ubo_binding {
            layout_entries.push(wgpu::BindGroupLayoutEntry { binding: b, visibility: vis, ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None }, count: None });
        }
        for &b in &textures {
            layout_entries.push(wgpu::BindGroupLayoutEntry { binding: b, visibility: vis, ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }, count: None });
        }
        for &b in &samplers {
            layout_entries.push(wgpu::BindGroupLayoutEntry { binding: b, visibility: vis, ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering), count: None });
        }
        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &layout_entries });
        let ubo_buf = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: ubo.len().max(16) as u64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        queue.write_buffer(&ubo_buf, 0, &ubo);
        let mut entries = vec![];
        if let Some(b) = ubo_binding { entries.push(wgpu::BindGroupEntry { binding: b, resource: ubo_buf.as_entire_binding() }); }
        for &b in &textures { entries.push(wgpu::BindGroupEntry { binding: b, resource: wgpu::BindingResource::TextureView(&input_view) }); }
        for &b in &samplers { entries.push(wgpu::BindGroupEntry { binding: b, resource: wgpu::BindingResource::Sampler(&sampler) }); }
        let bg = device.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &bgl, entries: &entries });

        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let vs = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl(VERTEX.into()) });
        let fs_mod = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: None, source: wgpu::ShaderSource::Wgsl(src.clone().into()) });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&bgl)], immediate_size: 0 });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: None, layout: Some(&pl),
            vertex: wgpu::VertexState { module: &vs, entry_point: Some("main"), buffers: &[], compilation_options: Default::default() },
            fragment: Some(wgpu::FragmentState { module: &fs_mod, entry_point: Some("main"), targets: &[Some(fmt.into())], compilation_options: Default::default() }),
            primitive: Default::default(), depth_stencil: None, multisample: Default::default(), multiview_mask: None, cache: None,
        });
        if let Some(e) = scope.pop().await { eprintln!("{e}"); std::process::exit(2) }

        let target = tex(wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC);
        let view = target.create_view(&Default::default());
        let readback = device.create_buffer(&wgpu::BufferDescriptor { label: None, size: (size * size * 4) as u64, usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ, mapped_at_creation: false });
        let mut enc = device.create_command_encoder(&Default::default());
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: None,
                color_attachments: &[Some(wgpu::RenderPassColorAttachment { view: &view, resolve_target: None, depth_slice: None, ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store } })],
                ..Default::default()
            });
            pass.set_pipeline(&pipeline);
            pass.set_bind_group(0, &bg, &[]);
            pass.draw(0..3, 0..1);
        }
        assert!(size * 4 % 256 == 0, "size must be a multiple of 64");
        enc.copy_texture_to_buffer(target.as_image_copy(), wgpu::TexelCopyBufferInfo { buffer: &readback, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(size * 4), rows_per_image: None } }, ext);
        queue.submit([enc.finish()]);
        readback.slice(..).map_async(wgpu::MapMode::Read, |r| r.unwrap());
        device.poll(wgpu::PollType::wait_indefinitely()).unwrap();
        let data = readback.slice(..).get_mapped_range().unwrap().to_vec();
        // wgpu row 0 is the top; flip so row 0 is the bottom, as readPixels gives it.
        let row = (size * 4) as usize;
        let flipped: Vec<u8> = data.chunks(row).rev().flatten().copied().collect();
        fs::write(out, flipped).unwrap();
        let _ = NonZeroU32::new(1);
    });
}
