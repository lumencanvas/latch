//! The webgpu.h entry points three.c calls, each on the wgpu crate. Safety, for every function
//! here: the caller keeps webgpu.h's contract (live handles of the right kinds, valid
//! descriptors and spans), as three.c does.
#![allow(non_snake_case, non_upper_case_globals, clippy::missing_safety_doc)]

use super::conv;
use super::ffi::*;
use super::*;
use std::borrow::Cow;
use std::ffi::{CStr, c_void};
use std::num::{NonZeroU32, NonZeroU64};

/// A `WGPUStringView`'s text: `None` for the null view.
unsafe fn text<'a>(s: WGPUStringView) -> Option<&'a str> {
    if s.data.is_null() {
        return None;
    }
    let bytes = if s.length == STRLEN {
        unsafe { CStr::from_ptr(s.data) }.to_bytes()
    } else {
        unsafe { std::slice::from_raw_parts(s.data as *const u8, s.length) }
    };
    std::str::from_utf8(bytes).ok()
}

/// `count` items at `ptr` (null with a count of 0 is the empty list).
unsafe fn list<'a, T>(ptr: *const T, count: usize) -> &'a [T] {
    if ptr.is_null() || count == 0 { &[] } else { unsafe { std::slice::from_raw_parts(ptr, count) } }
}

/// A value webgpu.h allows and wgpu has no counterpart for (a format wgpu lacks). wgpu can't
/// raise an error on a device from outside, and a null handle would only fail later, so this
/// stops with what it was (a panic in an `extern "C"` function aborts); three.c's scenes never
/// ask for one.
fn unsupported(_device: &Device, what: &str) -> ! {
    panic!("latch-three webgpu: {what} has no wgpu counterpart")
}

/// The pipeline-overridable constants of a stage.
unsafe fn constants(ptr: *const WGPUConstantEntry, count: usize) -> Vec<(String, f64)> {
    unsafe { list(ptr, count) }.iter().filter_map(|c| Some((unsafe { text(c.key) }?.to_owned(), c.value))).collect()
}

// ── Device ───────────────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceGetAdapter(device: WGPUDevice) -> WGPUAdapter {
    device as WGPUAdapter
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuAdapterGetInstance(adapter: WGPUAdapter) -> WGPUInstance {
    adapter as WGPUInstance
}

/// Waits for the device's queue and runs what finished (three.c calls this in a loop while a
/// readback's map is pending).
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuInstanceProcessEvents(instance: WGPUInstance) {
    let device = unsafe { of::<Device, _>(instance) };
    let _ = device.device.poll(wgpu::PollType::wait_indefinitely());
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceHasFeature(device: WGPUDevice, feature: WGPUFeatureName) -> WGPUBool {
    let device = unsafe { of::<Device, _>(device) };
    conv::feature(feature).is_some_and(|f| device.device.features().contains(f)) as WGPUBool
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceGetLimits(device: WGPUDevice, limits: *mut WGPULimits) -> WGPUStatus {
    let l = unsafe { of::<Device, _>(device) }.device.limits();
    let out = unsafe { &mut *limits };
    out.maxTextureDimension1D = l.max_texture_dimension_1d;
    out.maxTextureDimension2D = l.max_texture_dimension_2d;
    out.maxTextureDimension3D = l.max_texture_dimension_3d;
    out.maxTextureArrayLayers = l.max_texture_array_layers;
    out.maxBindGroups = l.max_bind_groups;
    out.maxBindGroupsPlusVertexBuffers = l.max_bind_groups_plus_vertex_buffers;
    out.maxBindingsPerBindGroup = l.max_bindings_per_bind_group;
    out.maxDynamicUniformBuffersPerPipelineLayout = l.max_dynamic_uniform_buffers_per_pipeline_layout;
    out.maxDynamicStorageBuffersPerPipelineLayout = l.max_dynamic_storage_buffers_per_pipeline_layout;
    out.maxSampledTexturesPerShaderStage = l.max_sampled_textures_per_shader_stage;
    out.maxSamplersPerShaderStage = l.max_samplers_per_shader_stage;
    out.maxStorageBuffersPerShaderStage = l.max_storage_buffers_per_shader_stage;
    out.maxStorageTexturesPerShaderStage = l.max_storage_textures_per_shader_stage;
    out.maxUniformBuffersPerShaderStage = l.max_uniform_buffers_per_shader_stage;
    out.maxUniformBufferBindingSize = l.max_uniform_buffer_binding_size;
    out.maxStorageBufferBindingSize = l.max_storage_buffer_binding_size;
    out.minUniformBufferOffsetAlignment = l.min_uniform_buffer_offset_alignment;
    out.minStorageBufferOffsetAlignment = l.min_storage_buffer_offset_alignment;
    out.maxVertexBuffers = l.max_vertex_buffers;
    out.maxBufferSize = l.max_buffer_size;
    out.maxVertexAttributes = l.max_vertex_attributes;
    out.maxVertexBufferArrayStride = l.max_vertex_buffer_array_stride;
    out.maxInterStageShaderVariables = l.max_inter_stage_shader_variables;
    out.maxColorAttachments = l.max_color_attachments;
    out.maxColorAttachmentBytesPerSample = l.max_color_attachment_bytes_per_sample;
    out.maxComputeWorkgroupStorageSize = l.max_compute_workgroup_storage_size;
    out.maxComputeInvocationsPerWorkgroup = l.max_compute_invocations_per_workgroup;
    out.maxComputeWorkgroupSizeX = l.max_compute_workgroup_size_x;
    out.maxComputeWorkgroupSizeY = l.max_compute_workgroup_size_y;
    out.maxComputeWorkgroupSizeZ = l.max_compute_workgroup_size_z;
    out.maxComputeWorkgroupsPerDimension = l.max_compute_workgroups_per_dimension;
    out.maxImmediateSize = l.max_immediate_size;
    WGPUStatus_Success
}

// ── Buffers ──────────────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateBuffer(device: WGPUDevice, desc: *const WGPUBufferDescriptor) -> WGPUBuffer {
    let (device, d) = unsafe { (of::<Device, _>(device), &*desc) };
    let buffer = device.device.create_buffer(&wgpu::BufferDescriptor {
        label: unsafe { text(d.label) },
        size: d.size,
        usage: conv::buffer_usage(d.usage),
        mapped_at_creation: d.mappedAtCreation != 0,
    });
    into_handle(Buffer { buffer, views: Mutex::new(Vec::new()) })
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuBufferAddRef(buffer: WGPUBuffer) {
    unsafe { add_ref::<Buffer, _>(buffer) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuBufferRelease(buffer: WGPUBuffer) {
    unsafe { release::<Buffer, _>(buffer) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuBufferMapAsync(
    buffer: WGPUBuffer,
    mode: WGPUMapMode,
    offset: usize,
    size: usize,
    info: WGPUBufferMapCallbackInfo,
) -> WGPUFuture {
    let b = unsafe { of::<Buffer, _>(buffer) };
    let end = if size == WHOLE_MAP_SIZE { b.buffer.size() } else { (offset + size) as u64 };
    let mode = if mode & WGPUMapMode_Write != 0 { wgpu::MapMode::Write } else { wgpu::MapMode::Read };
    // The callback runs from the device's poll (`wgpuInstanceProcessEvents`), as
    // `WGPUCallbackMode_AllowProcessEvents` asks; the user pointers travel as integers.
    let (callback, u1, u2) = (info.callback, info.userdata1 as usize, info.userdata2 as usize);
    b.buffer.slice(offset as u64..end).map_async(mode, move |result| {
        if let Some(callback) = callback {
            let status = if result.is_ok() { WGPUMapAsyncStatus_Success } else { WGPUMapAsyncStatus_Error };
            let message = WGPUStringView { data: std::ptr::null(), length: 0 };
            unsafe { callback(status, message, u1 as *mut c_void, u2 as *mut c_void) }
        }
    });
    WGPUFuture { id: 0 }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuBufferGetConstMappedRange(
    buffer: WGPUBuffer,
    offset: usize,
    size: usize,
) -> *const c_void {
    let b = unsafe { of::<Buffer, _>(buffer) };
    let end = if size == WHOLE_MAP_SIZE { b.buffer.size() } else { (offset + size) as u64 };
    match b.buffer.slice(offset as u64..end).get_mapped_range() {
        Ok(view) => {
            let ptr = view.as_ptr() as *const c_void;
            b.views.lock().unwrap().push(view);
            ptr
        }
        Err(_) => std::ptr::null(),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuBufferUnmap(buffer: WGPUBuffer) {
    let b = unsafe { of::<Buffer, _>(buffer) };
    b.views.lock().unwrap().clear();
    b.buffer.unmap();
}

// ── Textures and samplers ────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateTexture(
    device: WGPUDevice,
    desc: *const WGPUTextureDescriptor,
) -> WGPUTexture {
    let (device, d) = unsafe { (of::<Device, _>(device), &*desc) };
    let Some(format) = conv::texture_format(d.format) else {
        unsupported(device, &format!("texture format {}", d.format))
    };
    let view_formats: Vec<wgpu::TextureFormat> =
        unsafe { list(d.viewFormats, d.viewFormatCount) }.iter().filter_map(|&f| conv::texture_format(f)).collect();
    // `WGPUTextureBindingViewDimension`, compatibility mode's: the only chained struct three.c
    // gives a texture (wgpu ignores it outside compatibility mode, as WebGPU does).
    let mut binding_view_dimension = None;
    let mut chain = d.nextInChain as *const WGPUChainedStruct;
    while let Some(link) = unsafe { chain.as_ref() } {
        if link.sType == WGPUSType_TextureBindingViewDimension {
            let ext = unsafe { &*(chain as *const WGPUTextureBindingViewDimension) };
            binding_view_dimension = conv::view_dimension(ext.textureBindingViewDimension);
        }
        chain = link.next;
    }
    let texture = device.device.create_texture(&wgpu::TextureDescriptor {
        label: unsafe { text(d.label) },
        size: wgpu::Extent3d {
            width: d.size.width,
            height: d.size.height,
            depth_or_array_layers: d.size.depthOrArrayLayers,
        },
        mip_level_count: d.mipLevelCount.max(1),
        sample_count: d.sampleCount.max(1),
        dimension: conv::texture_dimension(d.dimension),
        format,
        usage: conv::texture_usage(d.usage),
        view_formats: &view_formats,
        texture_binding_view_dimension: binding_view_dimension,
    });
    into_handle(Texture(texture))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuTextureRelease(texture: WGPUTexture) {
    unsafe { release::<Texture, _>(texture) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuTextureGetWidth(texture: WGPUTexture) -> u32 {
    unsafe { of::<Texture, _>(texture) }.0.width()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuTextureGetHeight(texture: WGPUTexture) -> u32 {
    unsafe { of::<Texture, _>(texture) }.0.height()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuTextureGetUsage(texture: WGPUTexture) -> WGPUTextureUsage {
    conv::texture_usage_bits(unsafe { of::<Texture, _>(texture) }.0.usage())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuTextureCreateView(
    texture: WGPUTexture,
    desc: *const WGPUTextureViewDescriptor,
) -> WGPUTextureView {
    let texture = unsafe { of::<Texture, _>(texture) };
    let view = match unsafe { desc.as_ref() } {
        None => texture.0.create_view(&wgpu::TextureViewDescriptor::default()),
        Some(d) => texture.0.create_view(&wgpu::TextureViewDescriptor {
            label: unsafe { text(d.label) },
            format: conv::texture_format(d.format),
            dimension: conv::view_dimension(d.dimension),
            usage: (d.usage != 0).then(|| conv::texture_usage(d.usage)),
            aspect: conv::aspect(d.aspect),
            base_mip_level: d.baseMipLevel,
            mip_level_count: (d.mipLevelCount != WGPU_MIP_LEVEL_COUNT_UNDEFINED).then_some(d.mipLevelCount),
            base_array_layer: d.baseArrayLayer,
            array_layer_count: (d.arrayLayerCount != WGPU_ARRAY_LAYER_COUNT_UNDEFINED).then_some(d.arrayLayerCount),
            // Identity: three.c chains no `WGPUTextureComponentSwizzleDescriptor`.
            ..Default::default()
        }),
    };
    into_handle(TextureView(view))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuTextureViewRelease(view: WGPUTextureView) {
    unsafe { release::<TextureView, _>(view) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateSampler(
    device: WGPUDevice,
    desc: *const WGPUSamplerDescriptor,
) -> WGPUSampler {
    let device = unsafe { of::<Device, _>(device) };
    let sampler = match unsafe { desc.as_ref() } {
        None => device.device.create_sampler(&wgpu::SamplerDescriptor { lod_max_clamp: 32.0, ..Default::default() }),
        Some(d) => device.device.create_sampler(&wgpu::SamplerDescriptor {
            label: unsafe { text(d.label) },
            address_mode_u: conv::address_mode(d.addressModeU),
            address_mode_v: conv::address_mode(d.addressModeV),
            address_mode_w: conv::address_mode(d.addressModeW),
            mag_filter: conv::filter_mode(d.magFilter),
            min_filter: conv::filter_mode(d.minFilter),
            mipmap_filter: conv::mipmap_filter_mode(d.mipmapFilter),
            lod_min_clamp: d.lodMinClamp,
            lod_max_clamp: d.lodMaxClamp,
            compare: conv::compare(d.compare),
            anisotropy_clamp: d.maxAnisotropy.max(1),
            border_color: None,
        }),
    };
    into_handle(Sampler(sampler))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuSamplerRelease(sampler: WGPUSampler) {
    unsafe { release::<Sampler, _>(sampler) }
}

// ── Shaders, layouts, bind groups, pipelines ─────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateShaderModule(
    device: WGPUDevice,
    desc: *const WGPUShaderModuleDescriptor,
) -> WGPUShaderModule {
    let (device, d) = unsafe { (of::<Device, _>(device), &*desc) };
    let mut code = None;
    let mut chain = d.nextInChain as *const WGPUChainedStruct;
    while let Some(link) = unsafe { chain.as_ref() } {
        if link.sType == WGPUSType_ShaderSourceWGSL {
            let wgsl = unsafe { &*(chain as *const WGPUShaderSourceWGSL) };
            code = unsafe { text(wgsl.code) };
        }
        chain = link.next;
    }
    let Some(code) = code else { unsupported(device, "a shader module without WGSL") };
    let module = device.device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: unsafe { text(d.label) },
        source: wgpu::ShaderSource::Wgsl(Cow::Borrowed(code)),
    });
    into_handle(ShaderModule(module))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuShaderModuleRelease(module: WGPUShaderModule) {
    unsafe { release::<ShaderModule, _>(module) }
}

fn binding_type(e: &WGPUBindGroupLayoutEntry) -> Option<wgpu::BindingType> {
    if e.buffer.type_ != WGPUBufferBindingType_BindingNotUsed {
        let ty = match e.buffer.type_ {
            WGPUBufferBindingType_Storage => wgpu::BufferBindingType::Storage { read_only: false },
            WGPUBufferBindingType_ReadOnlyStorage => wgpu::BufferBindingType::Storage { read_only: true },
            _ => wgpu::BufferBindingType::Uniform,
        };
        return Some(wgpu::BindingType::Buffer {
            ty,
            has_dynamic_offset: e.buffer.hasDynamicOffset != 0,
            min_binding_size: NonZeroU64::new(e.buffer.minBindingSize),
        });
    }
    if e.sampler.type_ != WGPUSamplerBindingType_BindingNotUsed {
        return Some(wgpu::BindingType::Sampler(match e.sampler.type_ {
            WGPUSamplerBindingType_NonFiltering => wgpu::SamplerBindingType::NonFiltering,
            WGPUSamplerBindingType_Comparison => wgpu::SamplerBindingType::Comparison,
            _ => wgpu::SamplerBindingType::Filtering,
        }));
    }
    if e.texture.sampleType != WGPUTextureSampleType_BindingNotUsed {
        let sample_type = match e.texture.sampleType {
            WGPUTextureSampleType_UnfilterableFloat => wgpu::TextureSampleType::Float { filterable: false },
            WGPUTextureSampleType_Depth => wgpu::TextureSampleType::Depth,
            WGPUTextureSampleType_Sint => wgpu::TextureSampleType::Sint,
            WGPUTextureSampleType_Uint => wgpu::TextureSampleType::Uint,
            _ => wgpu::TextureSampleType::Float { filterable: true },
        };
        return Some(wgpu::BindingType::Texture {
            sample_type,
            view_dimension: conv::view_dimension(e.texture.viewDimension).unwrap_or(wgpu::TextureViewDimension::D2),
            multisampled: e.texture.multisampled != 0,
        });
    }
    if e.storageTexture.access != WGPUStorageTextureAccess_BindingNotUsed {
        let access = match e.storageTexture.access {
            WGPUStorageTextureAccess_ReadOnly => wgpu::StorageTextureAccess::ReadOnly,
            WGPUStorageTextureAccess_ReadWrite => wgpu::StorageTextureAccess::ReadWrite,
            _ => wgpu::StorageTextureAccess::WriteOnly,
        };
        return Some(wgpu::BindingType::StorageTexture {
            access,
            format: conv::texture_format(e.storageTexture.format)?,
            view_dimension: conv::view_dimension(e.storageTexture.viewDimension)
                .unwrap_or(wgpu::TextureViewDimension::D2),
        });
    }
    None
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateBindGroupLayout(
    device: WGPUDevice,
    desc: *const WGPUBindGroupLayoutDescriptor,
) -> WGPUBindGroupLayout {
    let (device, d) = unsafe { (of::<Device, _>(device), &*desc) };
    let mut entries = Vec::new();
    for e in unsafe { list(d.entries, d.entryCount) } {
        let Some(ty) = binding_type(e) else { unsupported(device, &format!("bind group layout entry {}", e.binding)) };
        entries.push(wgpu::BindGroupLayoutEntry {
            binding: e.binding,
            visibility: conv::shader_stages(e.visibility),
            ty,
            count: if e.bindingArraySize > 1 { NonZeroU32::new(e.bindingArraySize) } else { None },
        });
    }
    let layout = device.device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: unsafe { text(d.label) },
        entries: &entries,
    });
    into_handle(BindGroupLayout(layout))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuBindGroupLayoutRelease(layout: WGPUBindGroupLayout) {
    unsafe { release::<BindGroupLayout, _>(layout) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateBindGroup(
    device: WGPUDevice,
    desc: *const WGPUBindGroupDescriptor,
) -> WGPUBindGroup {
    let (device, d) = unsafe { (of::<Device, _>(device), &*desc) };
    let mut entries = Vec::new();
    for e in unsafe { list(d.entries, d.entryCount) } {
        let resource = if !e.buffer.is_null() {
            let buffer = &unsafe { of::<Buffer, _>(e.buffer) }.buffer;
            let size = if e.size == WHOLE_SIZE { None } else { NonZeroU64::new(e.size) };
            wgpu::BindingResource::Buffer(wgpu::BufferBinding { buffer, offset: e.offset, size })
        } else if !e.sampler.is_null() {
            wgpu::BindingResource::Sampler(&unsafe { of::<Sampler, _>(e.sampler) }.0)
        } else if !e.textureView.is_null() {
            wgpu::BindingResource::TextureView(&unsafe { of::<TextureView, _>(e.textureView) }.0)
        } else {
            unsupported(device, &format!("bind group entry {} with no resource", e.binding))
        };
        entries.push(wgpu::BindGroupEntry { binding: e.binding, resource });
    }
    let layout = &unsafe { of::<BindGroupLayout, _>(d.layout) }.0;
    let group = device.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: unsafe { text(d.label) },
        layout,
        entries: &entries,
    });
    into_handle(BindGroup(group))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuBindGroupRelease(group: WGPUBindGroup) {
    unsafe { release::<BindGroup, _>(group) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreatePipelineLayout(
    device: WGPUDevice,
    desc: *const WGPUPipelineLayoutDescriptor,
) -> WGPUPipelineLayout {
    let (device, d) = unsafe { (of::<Device, _>(device), &*desc) };
    let layouts: Vec<Option<&wgpu::BindGroupLayout>> = unsafe { list(d.bindGroupLayouts, d.bindGroupLayoutCount) }
        .iter()
        .map(|&l| (!l.is_null()).then(|| &unsafe { of::<BindGroupLayout, _>(l) }.0))
        .collect();
    let layout = device.device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: unsafe { text(d.label) },
        bind_group_layouts: &layouts,
        immediate_size: d.immediateSize,
    });
    into_handle(PipelineLayout(layout))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuPipelineLayoutRelease(layout: WGPUPipelineLayout) {
    unsafe { release::<PipelineLayout, _>(layout) }
}

/// A shader stage: its module, entry point and constants.
struct Stage {
    module: wgpu::ShaderModule,
    entry: Option<String>,
    constants: Vec<(String, f64)>,
}

impl Stage {
    /// Safety: live handles, and lists and strings as webgpu.h has them.
    unsafe fn read(module: WGPUShaderModule, entry: WGPUStringView, list: *const WGPUConstantEntry, n: usize) -> Stage {
        unsafe {
            Stage {
                module: of::<ShaderModule, _>(module).0.clone(),
                entry: text(entry).map(str::to_owned),
                constants: constants(list, n),
            }
        }
    }

    fn constants(&self) -> Vec<(&str, f64)> {
        self.constants.iter().map(|(k, x)| (k.as_str(), *x)).collect()
    }
}

/// A `WGPURenderPipelineDescriptor` in wgpu's terms, holding all it names: it can be made on another thread.
struct PipelineParts {
    label: Option<String>,
    layout: Option<wgpu::PipelineLayout>,
    vertex: Stage,
    buffers: Vec<(u64, wgpu::VertexStepMode, Vec<wgpu::VertexAttribute>)>,
    fragment: Option<(Stage, Vec<Option<wgpu::ColorTargetState>>)>,
    primitive: wgpu::PrimitiveState,
    depth_stencil: Option<wgpu::DepthStencilState>,
    multisample: wgpu::MultisampleState,
}

impl PipelineParts {
    /// Safety: a descriptor as webgpu.h has it, of live handles.
    unsafe fn read(device: &Device, d: &WGPURenderPipelineDescriptor) -> PipelineParts {
        let layout = (!d.layout.is_null()).then(|| unsafe { of::<PipelineLayout, _>(d.layout) }.0.clone());

        let v = &d.vertex;
        let mut buffers = Vec::new();
        for b in unsafe { list(v.buffers, v.bufferCount) } {
            let mut attrs = Vec::new();
            for a in unsafe { list(b.attributes, b.attributeCount) } {
                let Some(format) = conv::vertex_format(a.format) else {
                    unsupported(device, &format!("vertex format {}", a.format))
                };
                attrs.push(wgpu::VertexAttribute { format, offset: a.offset, shader_location: a.shaderLocation });
            }
            let step = if b.stepMode == WGPUVertexStepMode_Instance {
                wgpu::VertexStepMode::Instance
            } else {
                wgpu::VertexStepMode::Vertex
            };
            buffers.push((b.arrayStride, step, attrs));
        }

        let fragment = unsafe { d.fragment.as_ref() };
        let mut targets = Vec::new();
        for t in fragment.map(|f| unsafe { list(f.targets, f.targetCount) }).unwrap_or(&[]) {
            if t.format == WGPUTextureFormat_Undefined {
                targets.push(None);
                continue;
            }
            let Some(format) = conv::texture_format(t.format) else {
                unsupported(device, &format!("colour target format {}", t.format))
            };
            let blend = unsafe { t.blend.as_ref() }.map(|b| wgpu::BlendState {
                color: conv::blend_component(&b.color),
                alpha: conv::blend_component(&b.alpha),
            });
            targets.push(Some(wgpu::ColorTargetState { format, blend, write_mask: conv::color_writes(t.writeMask) }));
        }

        let depth_stencil = match unsafe { d.depthStencil.as_ref() } {
            None => None,
            Some(ds) => {
                let Some(format) = conv::texture_format(ds.format) else {
                    unsupported(device, &format!("depth format {}", ds.format))
                };
                Some(wgpu::DepthStencilState {
                    format,
                    depth_write_enabled: Some(ds.depthWriteEnabled == WGPUOptionalBool_True),
                    depth_compare: conv::compare(ds.depthCompare),
                    stencil: wgpu::StencilState {
                        front: conv::stencil_face(&ds.stencilFront),
                        back: conv::stencil_face(&ds.stencilBack),
                        read_mask: ds.stencilReadMask,
                        write_mask: ds.stencilWriteMask,
                    },
                    bias: wgpu::DepthBiasState {
                        constant: ds.depthBias,
                        slope_scale: ds.depthBiasSlopeScale,
                        clamp: ds.depthBiasClamp,
                    },
                })
            }
        };

        let p = &d.primitive;
        let primitive = wgpu::PrimitiveState {
            topology: conv::topology(p.topology),
            strip_index_format: conv::index_format(p.stripIndexFormat),
            front_face: if p.frontFace == WGPUFrontFace_CW { wgpu::FrontFace::Cw } else { wgpu::FrontFace::Ccw },
            cull_mode: match p.cullMode {
                WGPUCullMode_Front => Some(wgpu::Face::Front),
                WGPUCullMode_Back => Some(wgpu::Face::Back),
                _ => None,
            },
            unclipped_depth: p.unclippedDepth != 0,
            polygon_mode: wgpu::PolygonMode::Fill,
            conservative: false,
        };

        PipelineParts {
            label: unsafe { text(d.label) }.map(str::to_owned),
            layout,
            vertex: unsafe { Stage::read(v.module, v.entryPoint, v.constants, v.constantCount) },
            buffers,
            fragment: fragment
                .map(|f| (unsafe { Stage::read(f.module, f.entryPoint, f.constants, f.constantCount) }, targets)),
            primitive,
            depth_stencil,
            multisample: wgpu::MultisampleState {
                count: d.multisample.count.max(1),
                mask: d.multisample.mask as u64,
                alpha_to_coverage_enabled: d.multisample.alphaToCoverageEnabled != 0,
            },
        }
    }

    fn make(&self, device: &wgpu::Device) -> wgpu::RenderPipeline {
        let buffers: Vec<_> = self
            .buffers
            .iter()
            .map(|(array_stride, step_mode, attributes)| {
                Some(wgpu::VertexBufferLayout { array_stride: *array_stride, step_mode: *step_mode, attributes })
            })
            .collect();
        let vertex_constants = self.vertex.constants();
        let fragment_constants = self.fragment.as_ref().map(|(f, _)| f.constants()).unwrap_or_default();
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: self.label.as_deref(),
            layout: self.layout.as_ref(),
            vertex: wgpu::VertexState {
                module: &self.vertex.module,
                entry_point: self.vertex.entry.as_deref(),
                compilation_options: wgpu::PipelineCompilationOptions {
                    constants: &vertex_constants,
                    ..Default::default()
                },
                buffers: &buffers,
            },
            primitive: self.primitive,
            depth_stencil: self.depth_stencil.clone(),
            multisample: self.multisample,
            fragment: self.fragment.as_ref().map(|(f, targets)| wgpu::FragmentState {
                module: &f.module,
                entry_point: f.entry.as_deref(),
                compilation_options: wgpu::PipelineCompilationOptions {
                    constants: &fragment_constants,
                    ..Default::default()
                },
                targets,
            }),
            multiview_mask: None,
            cache: None,
        })
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateRenderPipeline(
    device: WGPUDevice,
    desc: *const WGPURenderPipelineDescriptor,
) -> WGPURenderPipeline {
    let device = unsafe { of::<Device, _>(device) };
    let parts = unsafe { PipelineParts::read(device, &*desc) };
    into_handle(RenderPipeline(parts.make(&device.device)))
}

/// Made on another thread, which calls back from there (`WGPUCallbackMode_AllowSpontaneous`, the one mode three.c
/// asks for). One that's wrong goes where the device sends its errors, as one made here does.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateRenderPipelineAsync(
    device: WGPUDevice,
    desc: *const WGPURenderPipelineDescriptor,
    info: WGPUCreateRenderPipelineAsyncCallbackInfo,
) -> WGPUFuture {
    /// The caller's two pointers, for the callback alone.
    struct Theirs(*mut c_void, *mut c_void);
    // Safety: the caller lets the callback be called on any thread.
    unsafe impl Send for Theirs {}
    let device = unsafe { of::<Device, _>(device) };
    if info.mode != WGPUCallbackMode_AllowSpontaneous {
        unsupported(device, "a pipeline's callback at a time of its own")
    }
    let parts = unsafe { PipelineParts::read(device, &*desc) };
    let (gpu, theirs) = (device.device.clone(), Theirs(info.userdata1, info.userdata2));
    crate::workers::run(move || {
        let theirs = theirs;
        let pipeline = into_handle(RenderPipeline(parts.make(&gpu)));
        if let Some(callback) = info.callback {
            let message = WGPUStringView { data: std::ptr::null(), length: 0 };
            // Safety: the caller's function, given a pipeline that's its own from here.
            unsafe { callback(WGPUCreatePipelineAsyncStatus_Success, pipeline, message, theirs.0, theirs.1) }
        }
    });
    WGPUFuture { id: 0 }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPipelineGetBindGroupLayout(
    pipeline: WGPURenderPipeline,
    index: u32,
) -> WGPUBindGroupLayout {
    into_handle(BindGroupLayout(unsafe { of::<RenderPipeline, _>(pipeline) }.0.get_bind_group_layout(index)))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPipelineRelease(pipeline: WGPURenderPipeline) {
    unsafe { release::<RenderPipeline, _>(pipeline) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateComputePipeline(
    device: WGPUDevice,
    desc: *const WGPUComputePipelineDescriptor,
) -> WGPUComputePipeline {
    let (device, d) = unsafe { (of::<Device, _>(device), &*desc) };
    let layout = (!d.layout.is_null()).then(|| &unsafe { of::<PipelineLayout, _>(d.layout) }.0);
    let c = &d.compute;
    let consts = unsafe { constants(c.constants, c.constantCount) };
    let consts: Vec<(&str, f64)> = consts.iter().map(|(k, x)| (k.as_str(), *x)).collect();
    let pipeline = device.device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: unsafe { text(d.label) },
        layout,
        module: &unsafe { of::<ShaderModule, _>(c.module) }.0,
        entry_point: unsafe { text(c.entryPoint) },
        compilation_options: wgpu::PipelineCompilationOptions { constants: &consts, ..Default::default() },
        cache: None,
    });
    into_handle(ComputePipeline(pipeline))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuComputePipelineRelease(pipeline: WGPUComputePipeline) {
    unsafe { release::<ComputePipeline, _>(pipeline) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateQuerySet(
    device: WGPUDevice,
    desc: *const WGPUQuerySetDescriptor,
) -> WGPUQuerySet {
    let (device, d) = unsafe { (of::<Device, _>(device), &*desc) };
    let ty = if d.type_ == WGPUQueryType_Timestamp { wgpu::QueryType::Timestamp } else { wgpu::QueryType::Occlusion };
    into_handle(QuerySet(device.device.create_query_set(&wgpu::QuerySetDescriptor {
        label: unsafe { text(d.label) },
        ty,
        count: d.count,
    })))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuQuerySetRelease(set: WGPUQuerySet) {
    unsafe { release::<QuerySet, _>(set) }
}

// ── The queue ────────────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuQueueSubmit(queue: WGPUQueue, count: usize, commands: *const WGPUCommandBuffer) {
    let queue = unsafe { of::<Queue, _>(queue) };
    let buffers: Vec<wgpu::CommandBuffer> = unsafe { list(commands, count) }
        .iter()
        .filter_map(|&c| unsafe { of::<CommandBuffer, _>(c) }.0.lock().unwrap().take())
        .collect();
    queue.queue.submit(buffers);
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuQueueWriteBuffer(
    queue: WGPUQueue,
    buffer: WGPUBuffer,
    offset: u64,
    data: *const c_void,
    size: usize,
) {
    let queue = unsafe { of::<Queue, _>(queue) };
    let bytes = unsafe { list(data as *const u8, size) };
    queue.queue.write_buffer(&unsafe { of::<Buffer, _>(buffer) }.buffer, offset, bytes);
}

fn texel_copy_texture(t: &WGPUTexelCopyTextureInfo) -> wgpu::TexelCopyTextureInfo<'_> {
    wgpu::TexelCopyTextureInfo {
        texture: &unsafe { of::<Texture, _>(t.texture) }.0,
        mip_level: t.mipLevel,
        origin: wgpu::Origin3d { x: t.origin.x, y: t.origin.y, z: t.origin.z },
        aspect: conv::aspect(t.aspect),
    }
}

fn texel_copy_layout(l: &WGPUTexelCopyBufferLayout) -> wgpu::TexelCopyBufferLayout {
    wgpu::TexelCopyBufferLayout {
        offset: l.offset,
        bytes_per_row: (l.bytesPerRow != WGPU_COPY_STRIDE_UNDEFINED).then_some(l.bytesPerRow),
        rows_per_image: (l.rowsPerImage != WGPU_COPY_STRIDE_UNDEFINED).then_some(l.rowsPerImage),
    }
}

fn extent(e: &WGPUExtent3D) -> wgpu::Extent3d {
    wgpu::Extent3d { width: e.width, height: e.height, depth_or_array_layers: e.depthOrArrayLayers }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuQueueWriteTexture(
    queue: WGPUQueue,
    destination: *const WGPUTexelCopyTextureInfo,
    data: *const c_void,
    size: usize,
    layout: *const WGPUTexelCopyBufferLayout,
    write_size: *const WGPUExtent3D,
) {
    let queue = unsafe { of::<Queue, _>(queue) };
    let bytes = unsafe { list(data as *const u8, size) };
    let (dst, layout, write_size) = unsafe { (&*destination, &*layout, &*write_size) };
    queue.queue.write_texture(texel_copy_texture(dst), bytes, texel_copy_layout(layout), extent(write_size));
}

// ── Command encoders ─────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuDeviceCreateCommandEncoder(
    device: WGPUDevice,
    desc: *const WGPUCommandEncoderDescriptor,
) -> WGPUCommandEncoder {
    let device = unsafe { of::<Device, _>(device) };
    let label = unsafe { desc.as_ref() }.and_then(|d| unsafe { text(d.label) });
    let encoder = device.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label });
    into_handle(CommandEncoder(Mutex::new(Some(encoder))))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuCommandEncoderRelease(encoder: WGPUCommandEncoder) {
    unsafe { release::<CommandEncoder, _>(encoder) }
}

/// Runs `f` on an encoder that hasn't been finished (one that has does nothing, as WebGPU's
/// invalid encoder records nothing).
unsafe fn with_encoder<R>(encoder: WGPUCommandEncoder, f: impl FnOnce(&mut wgpu::CommandEncoder) -> R) -> Option<R> {
    unsafe { of::<CommandEncoder, _>(encoder) }.0.lock().unwrap().as_mut().map(f)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuCommandEncoderFinish(
    encoder: WGPUCommandEncoder,
    _desc: *const WGPUCommandBufferDescriptor,
) -> WGPUCommandBuffer {
    let finished = unsafe { of::<CommandEncoder, _>(encoder) }.0.lock().unwrap().take().map(|e| e.finish());
    into_handle(CommandBuffer(Mutex::new(finished)))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuCommandBufferRelease(buffer: WGPUCommandBuffer) {
    unsafe { release::<CommandBuffer, _>(buffer) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuCommandEncoderCopyBufferToBuffer(
    encoder: WGPUCommandEncoder,
    source: WGPUBuffer,
    source_offset: u64,
    destination: WGPUBuffer,
    destination_offset: u64,
    size: u64,
) {
    let (src, dst) = unsafe { (&of::<Buffer, _>(source).buffer, &of::<Buffer, _>(destination).buffer) };
    let size = (size != WHOLE_SIZE).then_some(size);
    unsafe { with_encoder(encoder, |e| e.copy_buffer_to_buffer(src, source_offset, dst, destination_offset, size)) };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuCommandEncoderCopyTextureToTexture(
    encoder: WGPUCommandEncoder,
    source: *const WGPUTexelCopyTextureInfo,
    destination: *const WGPUTexelCopyTextureInfo,
    size: *const WGPUExtent3D,
) {
    let (src, dst, size) = unsafe { (&*source, &*destination, &*size) };
    unsafe {
        with_encoder(encoder, |e| {
            e.copy_texture_to_texture(texel_copy_texture(src), texel_copy_texture(dst), extent(size))
        })
    };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuCommandEncoderCopyTextureToBuffer(
    encoder: WGPUCommandEncoder,
    source: *const WGPUTexelCopyTextureInfo,
    destination: *const WGPUTexelCopyBufferInfo,
    size: *const WGPUExtent3D,
) {
    let (src, dst, size) = unsafe { (&*source, &*destination, &*size) };
    let buffer = &unsafe { of::<Buffer, _>(dst.buffer) }.buffer;
    let dst = wgpu::TexelCopyBufferInfo { buffer, layout: texel_copy_layout(&dst.layout) };
    unsafe { with_encoder(encoder, |e| e.copy_texture_to_buffer(texel_copy_texture(src), dst, extent(size))) };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuCommandEncoderResolveQuerySet(
    encoder: WGPUCommandEncoder,
    set: WGPUQuerySet,
    first: u32,
    count: u32,
    destination: WGPUBuffer,
    destination_offset: u64,
) {
    let (set, dst) = unsafe { (&of::<QuerySet, _>(set).0, &of::<Buffer, _>(destination).buffer) };
    unsafe { with_encoder(encoder, |e| e.resolve_query_set(set, first..first + count, dst, destination_offset)) };
}

// ── Render passes ────────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuCommandEncoderBeginRenderPass(
    encoder: WGPUCommandEncoder,
    desc: *const WGPURenderPassDescriptor,
) -> WGPURenderPassEncoder {
    let d = unsafe { &*desc };
    let color_attachments: Vec<Option<wgpu::RenderPassColorAttachment>> =
        unsafe { list(d.colorAttachments, d.colorAttachmentCount) }
            .iter()
            .map(|c| {
                (!c.view.is_null()).then(|| wgpu::RenderPassColorAttachment {
                    view: &unsafe { of::<TextureView, _>(c.view) }.0,
                    depth_slice: (c.depthSlice != WGPU_DEPTH_SLICE_UNDEFINED).then_some(c.depthSlice),
                    resolve_target: (!c.resolveTarget.is_null())
                        .then(|| &unsafe { of::<TextureView, _>(c.resolveTarget) }.0),
                    ops: wgpu::Operations {
                        load: conv::load_op(
                            c.loadOp,
                            wgpu::Color { r: c.clearValue.r, g: c.clearValue.g, b: c.clearValue.b, a: c.clearValue.a },
                        ),
                        store: conv::store_op(c.storeOp),
                    },
                })
            })
            .collect();
    let depth_stencil_attachment =
        unsafe { d.depthStencilAttachment.as_ref() }.map(|ds| wgpu::RenderPassDepthStencilAttachment {
            view: &unsafe { of::<TextureView, _>(ds.view) }.0,
            depth_ops: (ds.depthReadOnly == 0 && ds.depthLoadOp != WGPULoadOp_Undefined).then(|| wgpu::Operations {
                load: conv::load_op(ds.depthLoadOp, ds.depthClearValue),
                store: conv::store_op(ds.depthStoreOp),
            }),
            stencil_ops: (ds.stencilReadOnly == 0 && ds.stencilLoadOp != WGPULoadOp_Undefined).then(|| {
                wgpu::Operations {
                    load: conv::load_op(ds.stencilLoadOp, ds.stencilClearValue),
                    store: conv::store_op(ds.stencilStoreOp),
                }
            }),
        });
    let timestamp_writes = unsafe { d.timestampWrites.as_ref() }.map(|t| wgpu::RenderPassTimestampWrites {
        query_set: &unsafe { of::<QuerySet, _>(t.querySet) }.0,
        beginning_of_pass_write_index: (t.beginningOfPassWriteIndex != WGPU_QUERY_SET_INDEX_UNDEFINED)
            .then_some(t.beginningOfPassWriteIndex),
        end_of_pass_write_index: (t.endOfPassWriteIndex != WGPU_QUERY_SET_INDEX_UNDEFINED)
            .then_some(t.endOfPassWriteIndex),
    });
    let occlusion_query_set =
        (!d.occlusionQuerySet.is_null()).then(|| &unsafe { of::<QuerySet, _>(d.occlusionQuerySet) }.0);
    let pass = unsafe {
        with_encoder(encoder, |e| {
            e.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: text(d.label),
                color_attachments: &color_attachments,
                depth_stencil_attachment,
                timestamp_writes,
                occlusion_query_set,
                multiview_mask: None,
            })
            .forget_lifetime()
        })
    };
    into_handle(RenderPass(Mutex::new(pass)))
}

/// Runs `f` on a pass that hasn't ended.
unsafe fn with_render_pass(pass: WGPURenderPassEncoder, f: impl FnOnce(&mut wgpu::RenderPass<'static>)) {
    if let Some(p) = unsafe { of::<RenderPass, _>(pass) }.0.lock().unwrap().as_mut() {
        f(p)
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderEnd(pass: WGPURenderPassEncoder) {
    drop(unsafe { of::<RenderPass, _>(pass) }.0.lock().unwrap().take());
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderRelease(pass: WGPURenderPassEncoder) {
    unsafe { release::<RenderPass, _>(pass) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderSetPipeline(pass: WGPURenderPassEncoder, pipeline: WGPURenderPipeline) {
    let pipeline = &unsafe { of::<RenderPipeline, _>(pipeline) }.0;
    unsafe { with_render_pass(pass, |p| p.set_pipeline(pipeline)) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderSetBindGroup(
    pass: WGPURenderPassEncoder,
    index: u32,
    group: WGPUBindGroup,
    offset_count: usize,
    offsets: *const u32,
) {
    let group = (!group.is_null()).then(|| &unsafe { of::<BindGroup, _>(group) }.0);
    let offsets = unsafe { list(offsets, offset_count) };
    unsafe { with_render_pass(pass, |p| p.set_bind_group(index, group, offsets)) }
}

/// A buffer's bytes from `offset`, `size` of them (`WGPU_WHOLE_SIZE`: to the end).
fn buffer_slice(buffer: &wgpu::Buffer, offset: u64, size: u64) -> wgpu::BufferSlice<'_> {
    if size == WHOLE_SIZE { buffer.slice(offset..) } else { buffer.slice(offset..offset + size) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderSetVertexBuffer(
    pass: WGPURenderPassEncoder,
    slot: u32,
    buffer: WGPUBuffer,
    offset: u64,
    size: u64,
) {
    if buffer.is_null() {
        return;
    }
    let buffer = &unsafe { of::<Buffer, _>(buffer) }.buffer;
    unsafe { with_render_pass(pass, |p| p.set_vertex_buffer(slot, buffer_slice(buffer, offset, size))) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderSetIndexBuffer(
    pass: WGPURenderPassEncoder,
    buffer: WGPUBuffer,
    format: WGPUIndexFormat,
    offset: u64,
    size: u64,
) {
    let buffer = &unsafe { of::<Buffer, _>(buffer) }.buffer;
    let format = conv::index_format(format).unwrap_or(wgpu::IndexFormat::Uint16);
    unsafe { with_render_pass(pass, |p| p.set_index_buffer(buffer_slice(buffer, offset, size), format)) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderSetViewport(
    pass: WGPURenderPassEncoder,
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    min_depth: f32,
    max_depth: f32,
) {
    unsafe { with_render_pass(pass, |p| p.set_viewport(x, y, width, height, min_depth, max_depth)) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderSetScissorRect(
    pass: WGPURenderPassEncoder,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
) {
    unsafe { with_render_pass(pass, |p| p.set_scissor_rect(x, y, width, height)) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderDraw(
    pass: WGPURenderPassEncoder,
    vertex_count: u32,
    instance_count: u32,
    first_vertex: u32,
    first_instance: u32,
) {
    unsafe {
        with_render_pass(pass, |p| {
            p.draw(first_vertex..first_vertex + vertex_count, first_instance..first_instance + instance_count)
        })
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderDrawIndexed(
    pass: WGPURenderPassEncoder,
    index_count: u32,
    instance_count: u32,
    first_index: u32,
    base_vertex: i32,
    first_instance: u32,
) {
    unsafe {
        with_render_pass(pass, |p| {
            p.draw_indexed(
                first_index..first_index + index_count,
                base_vertex,
                first_instance..first_instance + instance_count,
            )
        })
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuRenderPassEncoderDrawIndexedIndirect(
    pass: WGPURenderPassEncoder,
    buffer: WGPUBuffer,
    offset: u64,
) {
    let buffer = &unsafe { of::<Buffer, _>(buffer) }.buffer;
    unsafe { with_render_pass(pass, |p| p.draw_indexed_indirect(buffer, offset)) }
}

// ── Compute passes ───────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuCommandEncoderBeginComputePass(
    encoder: WGPUCommandEncoder,
    desc: *const WGPUComputePassDescriptor,
) -> WGPUComputePassEncoder {
    let d = unsafe { desc.as_ref() };
    let timestamp_writes =
        d.and_then(|d| unsafe { d.timestampWrites.as_ref() }).map(|t| wgpu::ComputePassTimestampWrites {
            query_set: &unsafe { of::<QuerySet, _>(t.querySet) }.0,
            beginning_of_pass_write_index: (t.beginningOfPassWriteIndex != WGPU_QUERY_SET_INDEX_UNDEFINED)
                .then_some(t.beginningOfPassWriteIndex),
            end_of_pass_write_index: (t.endOfPassWriteIndex != WGPU_QUERY_SET_INDEX_UNDEFINED)
                .then_some(t.endOfPassWriteIndex),
        });
    let label = d.and_then(|d| unsafe { text(d.label) });
    let pass = unsafe {
        with_encoder(encoder, |e| {
            e.begin_compute_pass(&wgpu::ComputePassDescriptor { label, timestamp_writes }).forget_lifetime()
        })
    };
    into_handle(ComputePass(Mutex::new(pass)))
}

unsafe fn with_compute_pass(pass: WGPUComputePassEncoder, f: impl FnOnce(&mut wgpu::ComputePass<'static>)) {
    if let Some(p) = unsafe { of::<ComputePass, _>(pass) }.0.lock().unwrap().as_mut() {
        f(p)
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuComputePassEncoderEnd(pass: WGPUComputePassEncoder) {
    drop(unsafe { of::<ComputePass, _>(pass) }.0.lock().unwrap().take());
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuComputePassEncoderRelease(pass: WGPUComputePassEncoder) {
    unsafe { release::<ComputePass, _>(pass) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuComputePassEncoderSetPipeline(
    pass: WGPUComputePassEncoder,
    pipeline: WGPUComputePipeline,
) {
    let pipeline = &unsafe { of::<ComputePipeline, _>(pipeline) }.0;
    unsafe { with_compute_pass(pass, |p| p.set_pipeline(pipeline)) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuComputePassEncoderSetBindGroup(
    pass: WGPUComputePassEncoder,
    index: u32,
    group: WGPUBindGroup,
    offset_count: usize,
    offsets: *const u32,
) {
    let group = (!group.is_null()).then(|| &unsafe { of::<BindGroup, _>(group) }.0);
    let offsets = unsafe { list(offsets, offset_count) };
    unsafe { with_compute_pass(pass, |p| p.set_bind_group(index, group, offsets)) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn wgpuComputePassEncoderDispatchWorkgroups(
    pass: WGPUComputePassEncoder,
    x: u32,
    y: u32,
    z: u32,
) {
    unsafe { with_compute_pass(pass, |p| p.dispatch_workgroups(x, y, z)) }
}
