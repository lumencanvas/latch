//! The draws that go into textures of LATCH's own instead of the picture: the scene in linear light for
//! the post effects ([`crate::fx3d`]), its depth, and its meshes' normals for the ambient occlusion.

use super::{Host, Made};
use crate::fx3d::{Fx, Lens, Settings};
use latch_core::gfx::{PostEffects, ThreeDraw};
use latch_three::sys::*;
use latch_three::webgpu::{ffi, release_texture_view, texture_view_handle};
use std::collections::HashSet;

/// The scene and camera of a draw, and its size.
#[derive(Clone, Copy)]
pub(super) struct Shot {
    pub scene: *mut t3_scene,
    pub camera: *mut t3_camera,
    pub size: (u32, u32),
}

impl Host {
    /// Runs `draw` with three.c drawing into `color` (half float) and `depth`, `clear`ed first, its
    /// colours in linear light and not tone mapped: all three.c does for a target of ours.
    ///
    /// # Safety
    /// `r` is this host's live renderer, and `draw` only draws with it.
    unsafe fn into_target(
        r: *mut t3_renderer,
        (color, depth): (&wgpu::TextureView, &wgpu::TextureView),
        (w, h): (u32, u32),
        clear: [f32; 4],
        draw: impl FnOnce(),
    ) {
        // Safety: the views outlive the draw; the renderer's settings are put back after it.
        unsafe {
            let (color, depth) = (texture_view_handle(color), texture_view_handle(depth));
            let mut target: t3_external_target = std::mem::zeroed();
            target.color = color as usize;
            target.depth = depth as usize;
            target.color_format = ffi::WGPUTextureFormat_RGBA16Float as i32;
            target.depth_format = ffi::WGPUTextureFormat_Depth32Float as i32;
            target.samples = 1;
            target.clear_rgba = clear;
            target.clear_depth = 1.0;
            (target.w, target.h) = (w as i32, h as i32);
            t3_renderer_set_tone_mapping(r, T3_NO_TONE_MAPPING, 1.0);
            t3_renderer_set_output_color_space(r, T3_LINEAR_SRGB_COLOR_SPACE);
            t3_renderer_set_external_target(r, &target);
            draw();
            t3_renderer_set_external_target(r, std::ptr::null());
            t3_renderer_set_output_color_space(r, T3_SRGB_COLOR_SPACE);
            release_texture_view(color);
            release_texture_view(depth);
        }
    }

    /// The composer's render pass: the scene into [`Fx::scene`]'s targets (three tone maps
    /// only on the way to the screen).
    ///
    /// # Safety
    /// `shot` is live objects of this host's.
    unsafe fn draw_linear(&mut self, device: &wgpu::Device, shot: Shot) {
        let r = self.r;
        let targets = self.fx.get_or_insert_with(|| Fx::new(device)).scene(device, shot.size.0, shot.size.1);
        // Safety: as the caller promises.
        unsafe {
            Host::into_target(r, targets, shot.size, [0.0; 4], || {
                t3_renderer_render(r, shot.scene, shot.camera);
            });
            self.say_problems();
        }
    }

    /// Render 3D's picture through its post effects, into the output.
    ///
    /// # Safety
    /// As [`Host::draw_linear`].
    pub(super) unsafe fn draw_effects(
        &mut self,
        (device, queue): (&wgpu::Device, &wgpu::Queue),
        d: &ThreeDraw<'_>,
        e: &PostEffects,
        shot: Shot,
    ) {
        // Safety: as the caller promises.
        unsafe {
            self.draw_linear(device, shot);
            let single = |v: f64| v as f32;
            let ao = e.ao.filter(|_| self.draw_normals((device, queue), shot));
            let settings = Settings {
                ao: ao.map(|v| v.map(single)),
                dof: e.dof.map(|v| v.map(single)),
                bloom: e.bloom.map(|v| v.map(single)),
                vignette: e.vignette.map(single),
                tone_mapping: d.tone_mapping as i32,
                exposure: d.exposure as f32,
                camera: lens(&*shot.camera),
            };
            if let (Some(fx), Some(out)) = (self.fx.as_mut(), self.out.as_ref()) {
                fx.run(device, queue, &out.view, &settings);
            }
        }
    }

    /// The scene's depth as a picture black at `range`, from the draw the effects made (`drawn`) or one
    /// of its own.
    ///
    /// # Safety
    /// As [`Host::draw_linear`].
    pub(super) unsafe fn draw_depth(
        &mut self,
        (device, queue): (&wgpu::Device, &wgpu::Queue),
        range: f64,
        drawn: bool,
        shot: Shot,
    ) -> Option<wgpu::Texture> {
        // Safety: as the caller promises.
        unsafe {
            if !drawn {
                // The shadow maps are this frame's already, and depth needs none.
                t3_renderer_set_shadow_hold(self.r, true);
                self.draw_linear(device, shot);
                t3_renderer_set_shadow_hold(self.r, false);
            }
            let (w, h) = shot.size;
            if self.depth_out.as_ref().is_none_or(|t| (t.width(), t.height()) != (w, h)) {
                self.depth_out = Some(super::picture_texture(device, w, h));
            }
            let out = self.depth_out.clone()?;
            let view = out.create_view(&Default::default());
            self.fx.as_mut()?.depth_picture(device, queue, &view, range as f32, &lens(&*shot.camera));
            Some(out)
        }
    }

    /// `GTAOPass._renderOverride`: the visible meshes, each drawn with a MeshNormalMaterial in place of
    /// its own, into [`Fx::normals`]'s targets. False when there are none.
    ///
    /// Left out, as each is drawn where its own shader puts it and a normal material would show it
    /// elsewhere: particles, splats and points.
    ///
    /// # Safety
    /// As [`Host::draw_linear`], after a draw of it (the world matrices are that draw's).
    unsafe fn draw_normals(&mut self, (device, queue): (&wgpu::Device, &wgpu::Queue), shot: Shot) -> bool {
        // Safety: live objects of ours; each material list is put back as it was, no holds changed.
        unsafe {
            let solid = |o: &&super::Obj| {
                matches!(o.made, Made::Mesh { .. })
                    && [T3_MESH, T3_SKINNED_MESH, T3_INSTANCED_MESH].contains(&(*o.ptr).type_)
            };
            let meshes: HashSet<*mut t3_object> = self.objects.values().filter(solid).map(|o| o.ptr).collect();
            let mut shown = Vec::new();
            visible(shot.scene as *mut t3_object, &meshes, &mut shown);
            if shown.is_empty() {
                return false;
            }
            let r = self.r;
            let mut own = Vec::new();
            for m in &shown {
                let m = *m as *mut t3_mesh;
                let list = std::slice::from_raw_parts_mut((*m).materials, (*m).material_count as usize);
                own.push((m, list.to_vec()));
                for slot in list.iter_mut().filter(|slot| (***slot).visible) {
                    *slot = self.normal;
                }
            }
            if let Some(fx) = self.fx.as_mut() {
                let targets = fx.normals(device, queue, shot.size.0, shot.size.1);
                Host::into_target(r, targets, shot.size, crate::ao3d::NORMAL_CLEAR, || {
                    t3_renderer_render_objects(r, shot.scene, shot.camera, shown.as_ptr(), shown.len() as i32);
                });
            }
            for (m, list) in own {
                std::slice::from_raw_parts_mut((*m).materials, list.len()).copy_from_slice(&list);
            }
            self.say_problems();
            true
        }
    }

    /// Says what the last render left out: three.c keeps the first problem it noted (a material it has
    /// no program for, say) for good, and went on without what it names.
    ///
    /// # Safety
    /// After a render by this host's live renderer.
    pub(super) unsafe fn say_problems(&mut self) {
        // Safety: as the caller promises.
        unsafe {
            let error = t3_renderer_last_error(self.r);
            if !error.is_null() {
                let e = std::ffi::CStr::from_ptr(error).to_string_lossy().into_owned();
                self.say(format!("three.c: {e}"));
            }
            let skipped = (*t3_renderer_info(self.r)).skipped;
            if skipped > 0 {
                self.say(format!("{skipped} draws had no program in three.c's tables"));
            }
        }
    }
}

/// Those of `meshes` under `o` that are visible, as is everything they are in.
///
/// # Safety
/// `o` is live.
unsafe fn visible(o: *mut t3_object, meshes: &HashSet<*mut t3_object>, out: &mut Vec<*mut t3_object>) {
    // Safety: as the caller promises; its children are live while it is.
    unsafe {
        if !(*o).visible {
            return;
        }
        if meshes.contains(&o) {
            out.push(o);
        }
        for i in 0..(*o).child_count as usize {
            visible(*(*o).children.add(i), meshes, out);
        }
    }
}

fn lens(c: &t3_camera) -> Lens {
    Lens {
        near: c.near,
        far: c.far,
        perspective: c.base.type_ == T3_PERSPECTIVE_CAMERA,
        project: c.projection_matrix.e,
        unproject: c.projection_matrix_inverse.e,
    }
}
