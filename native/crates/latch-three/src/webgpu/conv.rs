//! webgpu.h's enums and flags as wgpu's. An `Undefined` takes the default webgpu.h gives it;
//! a value wgpu has no counterpart for is `None`, which the caller reports.
#![allow(non_upper_case_globals)]

use super::ffi::*;
use wgpu::{AstcBlock, AstcChannel, TextureFormat as F};

pub fn texture_format(f: WGPUTextureFormat) -> Option<F> {
    let astc =
        |block, srgb: bool| F::Astc { block, channel: if srgb { AstcChannel::UnormSrgb } else { AstcChannel::Unorm } };
    Some(match f {
        WGPUTextureFormat_R8Unorm => F::R8Unorm,
        WGPUTextureFormat_R8Snorm => F::R8Snorm,
        WGPUTextureFormat_R8Uint => F::R8Uint,
        WGPUTextureFormat_R8Sint => F::R8Sint,
        WGPUTextureFormat_R16Unorm => F::R16Unorm,
        WGPUTextureFormat_R16Snorm => F::R16Snorm,
        WGPUTextureFormat_R16Uint => F::R16Uint,
        WGPUTextureFormat_R16Sint => F::R16Sint,
        WGPUTextureFormat_R16Float => F::R16Float,
        WGPUTextureFormat_RG8Unorm => F::Rg8Unorm,
        WGPUTextureFormat_RG8Snorm => F::Rg8Snorm,
        WGPUTextureFormat_RG8Uint => F::Rg8Uint,
        WGPUTextureFormat_RG8Sint => F::Rg8Sint,
        WGPUTextureFormat_R32Float => F::R32Float,
        WGPUTextureFormat_R32Uint => F::R32Uint,
        WGPUTextureFormat_R32Sint => F::R32Sint,
        WGPUTextureFormat_RG16Unorm => F::Rg16Unorm,
        WGPUTextureFormat_RG16Snorm => F::Rg16Snorm,
        WGPUTextureFormat_RG16Uint => F::Rg16Uint,
        WGPUTextureFormat_RG16Sint => F::Rg16Sint,
        WGPUTextureFormat_RG16Float => F::Rg16Float,
        WGPUTextureFormat_RGBA8Unorm => F::Rgba8Unorm,
        WGPUTextureFormat_RGBA8UnormSrgb => F::Rgba8UnormSrgb,
        WGPUTextureFormat_RGBA8Snorm => F::Rgba8Snorm,
        WGPUTextureFormat_RGBA8Uint => F::Rgba8Uint,
        WGPUTextureFormat_RGBA8Sint => F::Rgba8Sint,
        WGPUTextureFormat_BGRA8Unorm => F::Bgra8Unorm,
        WGPUTextureFormat_BGRA8UnormSrgb => F::Bgra8UnormSrgb,
        WGPUTextureFormat_RGB10A2Uint => F::Rgb10a2Uint,
        WGPUTextureFormat_RGB10A2Unorm => F::Rgb10a2Unorm,
        WGPUTextureFormat_RG11B10Ufloat => F::Rg11b10Ufloat,
        WGPUTextureFormat_RGB9E5Ufloat => F::Rgb9e5Ufloat,
        WGPUTextureFormat_RG32Float => F::Rg32Float,
        WGPUTextureFormat_RG32Uint => F::Rg32Uint,
        WGPUTextureFormat_RG32Sint => F::Rg32Sint,
        WGPUTextureFormat_RGBA16Unorm => F::Rgba16Unorm,
        WGPUTextureFormat_RGBA16Snorm => F::Rgba16Snorm,
        WGPUTextureFormat_RGBA16Uint => F::Rgba16Uint,
        WGPUTextureFormat_RGBA16Sint => F::Rgba16Sint,
        WGPUTextureFormat_RGBA16Float => F::Rgba16Float,
        WGPUTextureFormat_RGBA32Float => F::Rgba32Float,
        WGPUTextureFormat_RGBA32Uint => F::Rgba32Uint,
        WGPUTextureFormat_RGBA32Sint => F::Rgba32Sint,
        WGPUTextureFormat_Stencil8 => F::Stencil8,
        WGPUTextureFormat_Depth16Unorm => F::Depth16Unorm,
        WGPUTextureFormat_Depth24Plus => F::Depth24Plus,
        WGPUTextureFormat_Depth24PlusStencil8 => F::Depth24PlusStencil8,
        WGPUTextureFormat_Depth32Float => F::Depth32Float,
        WGPUTextureFormat_Depth32FloatStencil8 => F::Depth32FloatStencil8,
        WGPUTextureFormat_BC1RGBAUnorm => F::Bc1RgbaUnorm,
        WGPUTextureFormat_BC1RGBAUnormSrgb => F::Bc1RgbaUnormSrgb,
        WGPUTextureFormat_BC2RGBAUnorm => F::Bc2RgbaUnorm,
        WGPUTextureFormat_BC2RGBAUnormSrgb => F::Bc2RgbaUnormSrgb,
        WGPUTextureFormat_BC3RGBAUnorm => F::Bc3RgbaUnorm,
        WGPUTextureFormat_BC3RGBAUnormSrgb => F::Bc3RgbaUnormSrgb,
        WGPUTextureFormat_BC4RUnorm => F::Bc4RUnorm,
        WGPUTextureFormat_BC4RSnorm => F::Bc4RSnorm,
        WGPUTextureFormat_BC5RGUnorm => F::Bc5RgUnorm,
        WGPUTextureFormat_BC5RGSnorm => F::Bc5RgSnorm,
        WGPUTextureFormat_BC6HRGBUfloat => F::Bc6hRgbUfloat,
        WGPUTextureFormat_BC6HRGBFloat => F::Bc6hRgbFloat,
        WGPUTextureFormat_BC7RGBAUnorm => F::Bc7RgbaUnorm,
        WGPUTextureFormat_BC7RGBAUnormSrgb => F::Bc7RgbaUnormSrgb,
        WGPUTextureFormat_ETC2RGB8Unorm => F::Etc2Rgb8Unorm,
        WGPUTextureFormat_ETC2RGB8UnormSrgb => F::Etc2Rgb8UnormSrgb,
        WGPUTextureFormat_ETC2RGB8A1Unorm => F::Etc2Rgb8A1Unorm,
        WGPUTextureFormat_ETC2RGB8A1UnormSrgb => F::Etc2Rgb8A1UnormSrgb,
        WGPUTextureFormat_ETC2RGBA8Unorm => F::Etc2Rgba8Unorm,
        WGPUTextureFormat_ETC2RGBA8UnormSrgb => F::Etc2Rgba8UnormSrgb,
        WGPUTextureFormat_EACR11Unorm => F::EacR11Unorm,
        WGPUTextureFormat_EACR11Snorm => F::EacR11Snorm,
        WGPUTextureFormat_EACRG11Unorm => F::EacRg11Unorm,
        WGPUTextureFormat_EACRG11Snorm => F::EacRg11Snorm,
        WGPUTextureFormat_ASTC4x4Unorm | WGPUTextureFormat_ASTC4x4UnormSrgb => {
            astc(AstcBlock::B4x4, f == WGPUTextureFormat_ASTC4x4UnormSrgb)
        }
        WGPUTextureFormat_ASTC5x4Unorm | WGPUTextureFormat_ASTC5x4UnormSrgb => {
            astc(AstcBlock::B5x4, f == WGPUTextureFormat_ASTC5x4UnormSrgb)
        }
        WGPUTextureFormat_ASTC5x5Unorm | WGPUTextureFormat_ASTC5x5UnormSrgb => {
            astc(AstcBlock::B5x5, f == WGPUTextureFormat_ASTC5x5UnormSrgb)
        }
        WGPUTextureFormat_ASTC6x5Unorm | WGPUTextureFormat_ASTC6x5UnormSrgb => {
            astc(AstcBlock::B6x5, f == WGPUTextureFormat_ASTC6x5UnormSrgb)
        }
        WGPUTextureFormat_ASTC6x6Unorm | WGPUTextureFormat_ASTC6x6UnormSrgb => {
            astc(AstcBlock::B6x6, f == WGPUTextureFormat_ASTC6x6UnormSrgb)
        }
        WGPUTextureFormat_ASTC8x5Unorm | WGPUTextureFormat_ASTC8x5UnormSrgb => {
            astc(AstcBlock::B8x5, f == WGPUTextureFormat_ASTC8x5UnormSrgb)
        }
        WGPUTextureFormat_ASTC8x6Unorm | WGPUTextureFormat_ASTC8x6UnormSrgb => {
            astc(AstcBlock::B8x6, f == WGPUTextureFormat_ASTC8x6UnormSrgb)
        }
        WGPUTextureFormat_ASTC8x8Unorm | WGPUTextureFormat_ASTC8x8UnormSrgb => {
            astc(AstcBlock::B8x8, f == WGPUTextureFormat_ASTC8x8UnormSrgb)
        }
        WGPUTextureFormat_ASTC10x5Unorm | WGPUTextureFormat_ASTC10x5UnormSrgb => {
            astc(AstcBlock::B10x5, f == WGPUTextureFormat_ASTC10x5UnormSrgb)
        }
        WGPUTextureFormat_ASTC10x6Unorm | WGPUTextureFormat_ASTC10x6UnormSrgb => {
            astc(AstcBlock::B10x6, f == WGPUTextureFormat_ASTC10x6UnormSrgb)
        }
        WGPUTextureFormat_ASTC10x8Unorm | WGPUTextureFormat_ASTC10x8UnormSrgb => {
            astc(AstcBlock::B10x8, f == WGPUTextureFormat_ASTC10x8UnormSrgb)
        }
        WGPUTextureFormat_ASTC10x10Unorm | WGPUTextureFormat_ASTC10x10UnormSrgb => {
            astc(AstcBlock::B10x10, f == WGPUTextureFormat_ASTC10x10UnormSrgb)
        }
        WGPUTextureFormat_ASTC12x10Unorm | WGPUTextureFormat_ASTC12x10UnormSrgb => {
            astc(AstcBlock::B12x10, f == WGPUTextureFormat_ASTC12x10UnormSrgb)
        }
        WGPUTextureFormat_ASTC12x12Unorm | WGPUTextureFormat_ASTC12x12UnormSrgb => {
            astc(AstcBlock::B12x12, f == WGPUTextureFormat_ASTC12x12UnormSrgb)
        }
        _ => return None,
    })
}

pub fn vertex_format(f: WGPUVertexFormat) -> Option<wgpu::VertexFormat> {
    use wgpu::VertexFormat as V;
    Some(match f {
        WGPUVertexFormat_Uint8 => V::Uint8,
        WGPUVertexFormat_Uint8x2 => V::Uint8x2,
        WGPUVertexFormat_Uint8x4 => V::Uint8x4,
        WGPUVertexFormat_Sint8 => V::Sint8,
        WGPUVertexFormat_Sint8x2 => V::Sint8x2,
        WGPUVertexFormat_Sint8x4 => V::Sint8x4,
        WGPUVertexFormat_Unorm8 => V::Unorm8,
        WGPUVertexFormat_Unorm8x2 => V::Unorm8x2,
        WGPUVertexFormat_Unorm8x4 => V::Unorm8x4,
        WGPUVertexFormat_Snorm8 => V::Snorm8,
        WGPUVertexFormat_Snorm8x2 => V::Snorm8x2,
        WGPUVertexFormat_Snorm8x4 => V::Snorm8x4,
        WGPUVertexFormat_Uint16 => V::Uint16,
        WGPUVertexFormat_Uint16x2 => V::Uint16x2,
        WGPUVertexFormat_Uint16x4 => V::Uint16x4,
        WGPUVertexFormat_Sint16 => V::Sint16,
        WGPUVertexFormat_Sint16x2 => V::Sint16x2,
        WGPUVertexFormat_Sint16x4 => V::Sint16x4,
        WGPUVertexFormat_Unorm16 => V::Unorm16,
        WGPUVertexFormat_Unorm16x2 => V::Unorm16x2,
        WGPUVertexFormat_Unorm16x4 => V::Unorm16x4,
        WGPUVertexFormat_Snorm16 => V::Snorm16,
        WGPUVertexFormat_Snorm16x2 => V::Snorm16x2,
        WGPUVertexFormat_Snorm16x4 => V::Snorm16x4,
        WGPUVertexFormat_Float16 => V::Float16,
        WGPUVertexFormat_Float16x2 => V::Float16x2,
        WGPUVertexFormat_Float16x4 => V::Float16x4,
        WGPUVertexFormat_Float32 => V::Float32,
        WGPUVertexFormat_Float32x2 => V::Float32x2,
        WGPUVertexFormat_Float32x3 => V::Float32x3,
        WGPUVertexFormat_Float32x4 => V::Float32x4,
        WGPUVertexFormat_Uint32 => V::Uint32,
        WGPUVertexFormat_Uint32x2 => V::Uint32x2,
        WGPUVertexFormat_Uint32x3 => V::Uint32x3,
        WGPUVertexFormat_Uint32x4 => V::Uint32x4,
        WGPUVertexFormat_Sint32 => V::Sint32,
        WGPUVertexFormat_Sint32x2 => V::Sint32x2,
        WGPUVertexFormat_Sint32x3 => V::Sint32x3,
        WGPUVertexFormat_Sint32x4 => V::Sint32x4,
        WGPUVertexFormat_Unorm10_10_10_2 => V::Unorm10_10_10_2,
        WGPUVertexFormat_Unorm8x4BGRA => V::Unorm8x4Bgra,
        _ => return None,
    })
}

/// A feature webgpu.h names, as wgpu's; `CoreFeaturesAndLimits` is every wgpu device's.
pub fn feature(f: WGPUFeatureName) -> Option<wgpu::Features> {
    use wgpu::Features as X;
    Some(match f {
        WGPUFeatureName_CoreFeaturesAndLimits => X::empty(),
        WGPUFeatureName_DepthClipControl => X::DEPTH_CLIP_CONTROL,
        WGPUFeatureName_Depth32FloatStencil8 => X::DEPTH32FLOAT_STENCIL8,
        WGPUFeatureName_TextureCompressionBC => X::TEXTURE_COMPRESSION_BC,
        WGPUFeatureName_TextureCompressionBCSliced3D => X::TEXTURE_COMPRESSION_BC_SLICED_3D,
        WGPUFeatureName_TextureCompressionETC2 => X::TEXTURE_COMPRESSION_ETC2,
        WGPUFeatureName_TextureCompressionASTC => X::TEXTURE_COMPRESSION_ASTC,
        WGPUFeatureName_TextureCompressionASTCSliced3D => X::TEXTURE_COMPRESSION_ASTC_SLICED_3D,
        WGPUFeatureName_TimestampQuery => X::TIMESTAMP_QUERY,
        WGPUFeatureName_IndirectFirstInstance => X::INDIRECT_FIRST_INSTANCE,
        WGPUFeatureName_ShaderF16 => X::SHADER_F16,
        WGPUFeatureName_RG11B10UfloatRenderable => X::RG11B10UFLOAT_RENDERABLE,
        WGPUFeatureName_BGRA8UnormStorage => X::BGRA8UNORM_STORAGE,
        WGPUFeatureName_Float32Filterable => X::FLOAT32_FILTERABLE,
        WGPUFeatureName_Float32Blendable => X::FLOAT32_BLENDABLE,
        WGPUFeatureName_ClipDistances => X::CLIP_DISTANCES,
        WGPUFeatureName_DualSourceBlending => X::DUAL_SOURCE_BLENDING,
        WGPUFeatureName_Subgroups => X::SUBGROUP,
        _ => return None,
    })
}

pub fn view_dimension(d: WGPUTextureViewDimension) -> Option<wgpu::TextureViewDimension> {
    use wgpu::TextureViewDimension as D;
    Some(match d {
        WGPUTextureViewDimension_1D => D::D1,
        WGPUTextureViewDimension_2D => D::D2,
        WGPUTextureViewDimension_2DArray => D::D2Array,
        WGPUTextureViewDimension_Cube => D::Cube,
        WGPUTextureViewDimension_CubeArray => D::CubeArray,
        WGPUTextureViewDimension_3D => D::D3,
        _ => return None,
    })
}

pub fn texture_dimension(d: WGPUTextureDimension) -> wgpu::TextureDimension {
    match d {
        WGPUTextureDimension_1D => wgpu::TextureDimension::D1,
        WGPUTextureDimension_3D => wgpu::TextureDimension::D3,
        _ => wgpu::TextureDimension::D2,
    }
}

pub fn aspect(a: WGPUTextureAspect) -> wgpu::TextureAspect {
    match a {
        WGPUTextureAspect_StencilOnly => wgpu::TextureAspect::StencilOnly,
        WGPUTextureAspect_DepthOnly => wgpu::TextureAspect::DepthOnly,
        _ => wgpu::TextureAspect::All,
    }
}

pub fn address_mode(m: WGPUAddressMode) -> wgpu::AddressMode {
    match m {
        WGPUAddressMode_Repeat => wgpu::AddressMode::Repeat,
        WGPUAddressMode_MirrorRepeat => wgpu::AddressMode::MirrorRepeat,
        _ => wgpu::AddressMode::ClampToEdge,
    }
}

pub fn filter_mode(m: WGPUFilterMode) -> wgpu::FilterMode {
    if m == WGPUFilterMode_Linear { wgpu::FilterMode::Linear } else { wgpu::FilterMode::Nearest }
}

pub fn mipmap_filter_mode(m: WGPUMipmapFilterMode) -> wgpu::MipmapFilterMode {
    if m == WGPUMipmapFilterMode_Linear { wgpu::MipmapFilterMode::Linear } else { wgpu::MipmapFilterMode::Nearest }
}

pub fn compare(c: WGPUCompareFunction) -> Option<wgpu::CompareFunction> {
    use wgpu::CompareFunction as C;
    Some(match c {
        WGPUCompareFunction_Never => C::Never,
        WGPUCompareFunction_Less => C::Less,
        WGPUCompareFunction_Equal => C::Equal,
        WGPUCompareFunction_LessEqual => C::LessEqual,
        WGPUCompareFunction_Greater => C::Greater,
        WGPUCompareFunction_NotEqual => C::NotEqual,
        WGPUCompareFunction_GreaterEqual => C::GreaterEqual,
        WGPUCompareFunction_Always => C::Always,
        _ => return None,
    })
}

pub fn topology(t: WGPUPrimitiveTopology) -> wgpu::PrimitiveTopology {
    use wgpu::PrimitiveTopology as T;
    match t {
        WGPUPrimitiveTopology_PointList => T::PointList,
        WGPUPrimitiveTopology_LineList => T::LineList,
        WGPUPrimitiveTopology_LineStrip => T::LineStrip,
        WGPUPrimitiveTopology_TriangleStrip => T::TriangleStrip,
        _ => T::TriangleList,
    }
}

pub fn index_format(f: WGPUIndexFormat) -> Option<wgpu::IndexFormat> {
    match f {
        WGPUIndexFormat_Uint16 => Some(wgpu::IndexFormat::Uint16),
        WGPUIndexFormat_Uint32 => Some(wgpu::IndexFormat::Uint32),
        _ => None,
    }
}

pub fn stencil_operation(o: WGPUStencilOperation) -> wgpu::StencilOperation {
    use wgpu::StencilOperation as S;
    match o {
        WGPUStencilOperation_Zero => S::Zero,
        WGPUStencilOperation_Replace => S::Replace,
        WGPUStencilOperation_Invert => S::Invert,
        WGPUStencilOperation_IncrementClamp => S::IncrementClamp,
        WGPUStencilOperation_DecrementClamp => S::DecrementClamp,
        WGPUStencilOperation_IncrementWrap => S::IncrementWrap,
        WGPUStencilOperation_DecrementWrap => S::DecrementWrap,
        _ => S::Keep,
    }
}

pub fn stencil_face(s: &WGPUStencilFaceState) -> wgpu::StencilFaceState {
    wgpu::StencilFaceState {
        compare: compare(s.compare).unwrap_or(wgpu::CompareFunction::Always),
        fail_op: stencil_operation(s.failOp),
        depth_fail_op: stencil_operation(s.depthFailOp),
        pass_op: stencil_operation(s.passOp),
    }
}

pub fn blend_factor(f: WGPUBlendFactor, default: wgpu::BlendFactor) -> wgpu::BlendFactor {
    use wgpu::BlendFactor as B;
    match f {
        WGPUBlendFactor_Zero => B::Zero,
        WGPUBlendFactor_One => B::One,
        WGPUBlendFactor_Src => B::Src,
        WGPUBlendFactor_OneMinusSrc => B::OneMinusSrc,
        WGPUBlendFactor_SrcAlpha => B::SrcAlpha,
        WGPUBlendFactor_OneMinusSrcAlpha => B::OneMinusSrcAlpha,
        WGPUBlendFactor_Dst => B::Dst,
        WGPUBlendFactor_OneMinusDst => B::OneMinusDst,
        WGPUBlendFactor_DstAlpha => B::DstAlpha,
        WGPUBlendFactor_OneMinusDstAlpha => B::OneMinusDstAlpha,
        WGPUBlendFactor_SrcAlphaSaturated => B::SrcAlphaSaturated,
        WGPUBlendFactor_Constant => B::Constant,
        WGPUBlendFactor_OneMinusConstant => B::OneMinusConstant,
        WGPUBlendFactor_Src1 => B::Src1,
        WGPUBlendFactor_OneMinusSrc1 => B::OneMinusSrc1,
        WGPUBlendFactor_Src1Alpha => B::Src1Alpha,
        WGPUBlendFactor_OneMinusSrc1Alpha => B::OneMinusSrc1Alpha,
        _ => default,
    }
}

pub fn blend_component(c: &WGPUBlendComponent) -> wgpu::BlendComponent {
    use wgpu::BlendOperation as O;
    wgpu::BlendComponent {
        src_factor: blend_factor(c.srcFactor, wgpu::BlendFactor::One),
        dst_factor: blend_factor(c.dstFactor, wgpu::BlendFactor::Zero),
        operation: match c.operation {
            WGPUBlendOperation_Subtract => O::Subtract,
            WGPUBlendOperation_ReverseSubtract => O::ReverseSubtract,
            WGPUBlendOperation_Min => O::Min,
            WGPUBlendOperation_Max => O::Max,
            _ => O::Add,
        },
    }
}

pub fn load_op<V>(op: WGPULoadOp, clear: V) -> wgpu::LoadOp<V> {
    if op == WGPULoadOp_Clear { wgpu::LoadOp::Clear(clear) } else { wgpu::LoadOp::Load }
}

pub fn store_op(op: WGPUStoreOp) -> wgpu::StoreOp {
    if op == WGPUStoreOp_Discard { wgpu::StoreOp::Discard } else { wgpu::StoreOp::Store }
}

/// Each set bit of `bits` that `table` names, as its flag.
fn flags<T: Copy + std::ops::BitOr<Output = T>>(bits: u64, empty: T, table: &[(u64, T)]) -> T {
    table.iter().filter(|(bit, _)| bits & bit != 0).fold(empty, |acc, &(_, flag)| acc | flag)
}

pub fn buffer_usage(u: WGPUBufferUsage) -> wgpu::BufferUsages {
    use wgpu::BufferUsages as B;
    flags(
        u,
        B::empty(),
        &[
            (WGPUBufferUsage_MapRead, B::MAP_READ),
            (WGPUBufferUsage_MapWrite, B::MAP_WRITE),
            (WGPUBufferUsage_CopySrc, B::COPY_SRC),
            (WGPUBufferUsage_CopyDst, B::COPY_DST),
            (WGPUBufferUsage_Index, B::INDEX),
            (WGPUBufferUsage_Vertex, B::VERTEX),
            (WGPUBufferUsage_Uniform, B::UNIFORM),
            (WGPUBufferUsage_Storage, B::STORAGE),
            (WGPUBufferUsage_Indirect, B::INDIRECT),
            (WGPUBufferUsage_QueryResolve, B::QUERY_RESOLVE),
        ],
    )
}

const TEXTURE_USAGES: [(u64, wgpu::TextureUsages); 6] = [
    (WGPUTextureUsage_CopySrc, wgpu::TextureUsages::COPY_SRC),
    (WGPUTextureUsage_CopyDst, wgpu::TextureUsages::COPY_DST),
    (WGPUTextureUsage_TextureBinding, wgpu::TextureUsages::TEXTURE_BINDING),
    (WGPUTextureUsage_StorageBinding, wgpu::TextureUsages::STORAGE_BINDING),
    (WGPUTextureUsage_RenderAttachment, wgpu::TextureUsages::RENDER_ATTACHMENT),
    (WGPUTextureUsage_TransientAttachment, wgpu::TextureUsages::TRANSIENT_ATTACHMENT),
];

pub fn texture_usage(u: WGPUTextureUsage) -> wgpu::TextureUsages {
    flags(u, wgpu::TextureUsages::empty(), &TEXTURE_USAGES)
}

/// wgpu's usages as webgpu.h's (`wgpuTextureGetUsage`).
pub fn texture_usage_bits(u: wgpu::TextureUsages) -> WGPUTextureUsage {
    TEXTURE_USAGES.iter().filter(|(_, flag)| u.contains(*flag)).fold(0, |acc, (bit, _)| acc | bit)
}

pub fn shader_stages(s: WGPUShaderStage) -> wgpu::ShaderStages {
    use wgpu::ShaderStages as S;
    flags(
        s,
        S::empty(),
        &[
            (WGPUShaderStage_Vertex, S::VERTEX),
            (WGPUShaderStage_Fragment, S::FRAGMENT),
            (WGPUShaderStage_Compute, S::COMPUTE),
        ],
    )
}

pub fn color_writes(m: WGPUColorWriteMask) -> wgpu::ColorWrites {
    use wgpu::ColorWrites as C;
    flags(
        m,
        C::empty(),
        &[
            (WGPUColorWriteMask_Red, C::RED),
            (WGPUColorWriteMask_Green, C::GREEN),
            (WGPUColorWriteMask_Blue, C::BLUE),
            (WGPUColorWriteMask_Alpha, C::ALPHA),
        ],
    )
}
