//! Drawing (the `gpu` feature): each view's model drawn by Mocari's wgpu renderer into a texture
//! the view's size, cleared transparent, and read back as the browser's WebGL canvas gives its
//! picture up (`premultipliedAlpha: true`, read unpremultiplied).

use crate::model::{Model, Texture};
use mocari::render::wgpu::{WgpuLive2dRenderer, WgpuModelRenderer, WgpuTexture};

/// The GPU every view draws on.
pub struct Gpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
    /// Makes the models' textures (its pipelines are made again per model, the same).
    renderer: WgpuLive2dRenderer,
}

const FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;

impl Gpu {
    /// The system's GPU, or `None` where there's none to draw on.
    pub fn open() -> Option<Gpu> {
        pollster::block_on(async {
            let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
            let adapter = instance.request_adapter(&wgpu::RequestAdapterOptions::default()).await.ok()?;
            let required_limits = wgpu::Limits::default().using_resolution(adapter.limits());
            let (device, queue) =
                adapter.request_device(&wgpu::DeviceDescriptor { required_limits, ..Default::default() }).await.ok()?;
            let renderer = WgpuLive2dRenderer::new(&device, FORMAT);
            Some(Gpu { device, queue, renderer })
        })
    }
}

/// One model ready to draw: its renderer, textures, and the view's target.
pub struct Drawing {
    renderer: WgpuModelRenderer,
    textures: Vec<WgpuTexture>,
    target: wgpu::Texture,
    readback: wgpu::Buffer,
    size: (u32, u32),
}

/// Rows padded to wgpu's copy alignment.
fn padded(width: u32) -> u32 {
    (width * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT
}

impl Drawing {
    /// The model's textures uploaded and its renderer made at `width` × `height`; the message
    /// the browser would give where the GPU can't.
    pub fn new(
        gpu: &Gpu,
        model: &Model,
        textures: &[Option<Texture>],
        width: u32,
        height: u32,
    ) -> Result<Drawing, String> {
        let gone = |e: &dyn std::fmt::Display| format!("the GPU couldn't draw it ({e})");
        // A texture the settings name none for samples as nothing.
        let blank = Texture { levels: vec![(1, 1, vec![0; 4])] };
        let textures = textures
            .iter()
            .map(|t| {
                let levels: Vec<(u32, u32, &[u8])> =
                    t.as_ref().unwrap_or(&blank).levels.iter().map(|(w, h, p)| (*w, *h, &p[..])).collect();
                gpu.renderer.create_rgba8_texture_levels(&gpu.device, &gpu.queue, &levels).map_err(|e| gone(&e))
            })
            .collect::<Result<Vec<_>, _>>()?;
        let renderer =
            WgpuModelRenderer::new(&gpu.device, &model.runtime, FORMAT, width, height).map_err(|e| gone(&e))?;
        let target = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("live2d.view"),
            size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: FORMAT,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
            texture_binding_view_dimension: None,
        });
        let readback = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("live2d.readback"),
            size: u64::from(padded(width)) * u64::from(height),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        Ok(Drawing { renderer, textures, target, readback, size: (width, height) })
    }

    /// The model drawn with `transform` (column-major, model units to the frame's −1–1): its
    /// picture, straight RGBA rows top first; `None` where the GPU failed.
    pub fn draw(&mut self, gpu: &Gpu, model: &Model, transform: [f32; 16]) -> Option<Vec<u8>> {
        let (w, h) = self.size;
        let view = self.target.create_view(&wgpu::TextureViewDescriptor::default());
        let mut encoder = gpu.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("live2d") });
        let matrix = mocari::core::Matrix44::from_array(transform);
        self.renderer
            .render(
                &gpu.queue,
                &mut encoder,
                &model.runtime,
                &self.textures,
                &matrix,
                &view,
                Some(wgpu::Color::TRANSPARENT),
            )
            .ok()?;
        let row = padded(w);
        encoder.copy_texture_to_buffer(
            self.target.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &self.readback,
                layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(row), rows_per_image: Some(h) },
            },
            wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        );
        gpu.queue.submit([encoder.finish()]);
        let slice = self.readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        gpu.device.poll(wgpu::PollType::wait_indefinitely()).ok()?;
        rx.recv().ok()?.ok()?;
        let mut out = Vec::with_capacity((w * h * 4) as usize);
        {
            let data = slice.get_mapped_range().ok()?;
            for y in 0..h as usize {
                let start = y * row as usize;
                out.extend_from_slice(&data[start..start + w as usize * 4]);
            }
        }
        self.readback.unmap();
        unpremultiply(&mut out);
        Some(out)
    }
}

/// Premultiplied pixels to straight, rounded to nearest.
fn unpremultiply(rgba: &mut [u8]) {
    for px in rgba.chunks_exact_mut(4) {
        let a = u32::from(px[3]);
        if a == 0 {
            px[..3].fill(0);
        } else if a < 255 {
            for c in &mut px[..3] {
                *c = ((u32::from(*c) * 255 + a / 2) / a).min(255) as u8;
            }
        }
    }
}
