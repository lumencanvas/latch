//! A webgpu.h on the wgpu crate: the 64 entry points three.c's WebGPU backend calls (and Dawn's
//! `wgpuDeviceGetAdapter` and `wgpuAdapterGetInstance`), so three.c draws on the same
//! `wgpu::Device` as latch-gfx and hands it textures with no copy.
//!
//! Every handle is an `Arc` of one of the types below, cast to webgpu.h's opaque pointer:
//! `…AddRef` adds a count, `…Release` drops one. The types (`ffi`) are generated from the same
//! `include/webgpu/webgpu.h` three.c compiles against. A wgpu error goes where the device sends
//! its uncaptured errors, as WebGPU's would; a value with no wgpu counterpart (a format wgpu
//! lacks) stops the program with what it was.

mod api;
mod conv;
#[allow(non_camel_case_types, non_snake_case, non_upper_case_globals, dead_code, unsafe_op_in_unsafe_fn, clippy::all)]
pub mod ffi;

use std::sync::{Arc, Mutex};

/// `WGPU_STRLEN`, `WGPU_WHOLE_SIZE`, `WGPU_WHOLE_MAP_SIZE` (webgpu.h's `SIZE_MAX` and
/// `UINT64_MAX`, which bindgen can't evaluate).
pub(crate) const STRLEN: usize = usize::MAX;
pub(crate) const WHOLE_SIZE: u64 = u64::MAX;
pub(crate) const WHOLE_MAP_SIZE: usize = usize::MAX;

/// A device three.c draws on. `WGPUAdapter` and `WGPUInstance`
/// are this too (three.c only reaches them to process events while it waits for a readback).
pub struct Device {
    pub(crate) device: wgpu::Device,
}

pub(crate) struct Queue {
    pub(crate) queue: wgpu::Queue,
}

pub(crate) struct Buffer {
    pub(crate) buffer: wgpu::Buffer,
    /// The ranges `wgpuBufferGetConstMappedRange` handed out, kept until `wgpuBufferUnmap`.
    pub(crate) views: Mutex<Vec<wgpu::BufferView>>,
}

pub(crate) struct Texture(pub(crate) wgpu::Texture);
pub(crate) struct TextureView(pub(crate) wgpu::TextureView);
pub(crate) struct Sampler(pub(crate) wgpu::Sampler);
pub(crate) struct ShaderModule(pub(crate) wgpu::ShaderModule);
pub(crate) struct BindGroupLayout(pub(crate) wgpu::BindGroupLayout);
pub(crate) struct BindGroup(pub(crate) wgpu::BindGroup);
pub(crate) struct PipelineLayout(pub(crate) wgpu::PipelineLayout);
pub(crate) struct RenderPipeline(pub(crate) wgpu::RenderPipeline);
pub(crate) struct ComputePipeline(pub(crate) wgpu::ComputePipeline);
pub(crate) struct QuerySet(pub(crate) wgpu::QuerySet);
/// Finished by `wgpuCommandEncoderFinish`; a pass borrows it while it's open.
pub(crate) struct CommandEncoder(pub(crate) Mutex<Option<wgpu::CommandEncoder>>);
/// Taken by `wgpuQueueSubmit`.
pub(crate) struct CommandBuffer(pub(crate) Mutex<Option<wgpu::CommandBuffer>>);
/// Dropped by `…End`.
pub(crate) struct RenderPass(pub(crate) Mutex<Option<wgpu::RenderPass<'static>>>);
pub(crate) struct ComputePass(pub(crate) Mutex<Option<wgpu::ComputePass<'static>>>);

/// A new handle holding `value`.
pub(crate) fn into_handle<T, H>(value: T) -> *mut H {
    Arc::into_raw(Arc::new(value)) as *mut H
}

/// The value behind a handle. Safety: `h` is a live handle of a `T`.
pub(crate) unsafe fn of<'a, T, H>(h: *mut H) -> &'a T {
    unsafe { &*(h as *const T) }
}

/// Safety: `h` is a live handle of a `T`.
pub(crate) unsafe fn add_ref<T, H>(h: *mut H) {
    unsafe { Arc::increment_strong_count(h as *const T) }
}

/// Safety: `h` is a live handle of a `T`, and the caller gives up this count.
pub(crate) unsafe fn release<T, H>(h: *mut H) {
    if !h.is_null() {
        unsafe { Arc::decrement_strong_count(h as *const T) }
    }
}

/// A handle three.c can draw with: a `WGPUDevice` and its `WGPUQueue`, released when dropped.
pub struct DeviceHandle {
    device: ffi::WGPUDevice,
    queue: ffi::WGPUQueue,
}

impl DeviceHandle {
    /// `device` and `queue` as webgpu.h handles.
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        DeviceHandle {
            device: into_handle(Device { device: device.clone() }),
            queue: into_handle(Queue { queue: queue.clone() }),
        }
    }

    pub fn device(&self) -> ffi::WGPUDevice {
        self.device
    }

    pub fn queue(&self) -> ffi::WGPUQueue {
        self.queue
    }
}

impl Drop for DeviceHandle {
    fn drop(&mut self) {
        // Safety: made by `new`, released once.
        unsafe {
            release::<Device, _>(self.device);
            release::<Queue, _>(self.queue);
        }
    }
}

/// A texture as a `WGPUTexture` handle (`t3_texture_from_wgpu`'s, or a render's target), owned
/// by the caller: release it with [`release_texture`] or let three.c own it.
pub fn texture_handle(texture: &wgpu::Texture) -> ffi::WGPUTexture {
    into_handle(Texture(texture.clone()))
}

/// A view as a `WGPUTextureView` handle (`t3_renderer_wgpu_set_output`'s), released with
/// [`release_texture_view`].
pub fn texture_view_handle(view: &wgpu::TextureView) -> ffi::WGPUTextureView {
    into_handle(TextureView(view.clone()))
}

/// The texture behind a `WGPUTexture` (three.c's render target, say).
///
/// # Safety
/// `h` is a live handle this module made.
pub unsafe fn texture_of(h: ffi::WGPUTexture) -> wgpu::Texture {
    unsafe { of::<Texture, _>(h).0.clone() }
}

/// Gives up a count of a texture handle.
///
/// # Safety
/// `h` is a live handle this module made, and the caller holds the count it gives up.
pub unsafe fn release_texture(h: ffi::WGPUTexture) {
    unsafe { release::<Texture, _>(h) }
}

/// Gives up a count of a view handle.
///
/// # Safety
/// `h` is a live handle this module made, and the caller holds the count it gives up.
pub unsafe fn release_texture_view(h: ffi::WGPUTextureView) {
    unsafe { release::<TextureView, _>(h) }
}
