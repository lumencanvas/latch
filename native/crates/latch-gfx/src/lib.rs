//! Native executors for LATCH's visual nodes (docs/agents/plans/N4_GRAPHICS_2026-12.md), on the
//! host's shader renderer ([`latch_core::gfx::Gfx`]): the nodes that render one effect preset, and
//! the effect-shader nodes (blur, blend…), Shader, Main Output, the nodes that read pixels back, the
//! projection warps, LUT FX with its table of pixels, the overlays drawn on a 2D canvas (Text
//! Overlay, Tracking Overlay, Blob Track), the cameras, and Image Loader's pictures.

#[cfg(feature = "gpu")]
mod ao3d;
pub mod blob_track;
pub mod characters;
pub mod clips3d;
pub mod depth_mesh3d;
pub mod effects;
pub mod emulator;
#[cfg(feature = "gpu")]
mod env3d;
pub mod environment3d;
pub mod frames;
pub mod fx;
#[cfg(feature = "gpu")]
mod fx3d;
pub mod glsl;
#[cfg(feature = "gpu")]
pub mod gpu;
#[cfg(feature = "gpu")]
mod gpu3d;
pub mod gpu_particles;
pub mod hdr;
pub mod image_fx_lut;
pub mod image_loader;
pub mod lut;
#[cfg(feature = "gpu")]
mod mips;
pub mod nodes;
pub mod opencv;
pub mod outputs;
mod overlay;
pub mod particles3d;
pub mod pick3d;
pub mod points3d;
pub mod presets;
pub mod probe;
pub mod projection;
pub mod screen_capture;
pub mod shader;
pub mod shapes3d;
pub mod shared_pictures;
pub mod snapshot;
pub mod stream_deck;
pub mod text3d;
pub mod text_overlay;
pub mod texture_to_data;
pub mod three3d;
pub mod tracking_overlay;
pub mod video_player;
pub mod webcam;
pub mod webcam_snapshot;

use latch_core::registry::{Ported, Registry};

pub const NODES: &[&[Ported]] = &[
    nodes::NODES,
    three3d::NODES,
    characters::NODES,
    clips3d::NODES,
    particles3d::NODES,
    points3d::NODES,
    depth_mesh3d::NODES,
    gpu_particles::NODES,
    environment3d::NODES,
    pick3d::NODES,
    shapes3d::NODES,
    text3d::NODES,
    effects::NODES,
    emulator::NODES,
    outputs::NODES,
    shader::NODES,
    frames::NODES,
    probe::NODES,
    projection::NODES,
    text_overlay::NODES,
    tracking_overlay::NODES,
    opencv::NODES,
    blob_track::NODES,
    image_fx_lut::NODES,
    stream_deck::NODES,
    snapshot::NODES,
    texture_to_data::NODES,
    screen_capture::NODES,
    shared_pictures::NODES,
    video_player::NODES,
    webcam::NODES,
    webcam_snapshot::NODES,
    image_loader::NODES,
];

/// Every ported node of this crate.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    NODES.iter().flat_map(|f| f.iter())
}

/// Add every node of this crate to a host's registry.
pub fn register(r: &mut Registry) {
    r.add_ported(ported());
}
