//! Textures: a picture's or a canvas's, as three.c samples it.

use super::values::{comps, flag, num};
use super::{Host, Tx};
use latch_core::three::{Item, Three};
use latch_three::sys::*;
use latch_three::webgpu::{texture_handle, texture_view_handle};
use latch_value::Value;
use std::ffi::c_void;

/// The renderer's name for a model's picture (a decoded bitmap, `bitmap#<n>`, or a loaded one,
/// `image#<n>`), if `image` is one.
pub(super) fn model_picture(image: &Value) -> Option<&str> {
    match image {
        Value::Opaque(s) => {
            s.strip_prefix("handle:").filter(|name| name.starts_with("bitmap#") || name.starts_with("image#"))
        }
        _ => None,
    }
}

/// The renderer's name for a texture's `image`: a wired texture's, or a model's picture.
pub(super) fn image_name(image: &Value) -> Option<&str> {
    model_picture(image).or_else(|| latch_core::gfx::texture_name(image))
}

impl Host {
    /// Says a map three.c can't transform as three.js does: a glTF's turned transform sets the
    /// texture's own matrix (T * R * S), and three.c's (T * S * R about the centre) is the same for an
    /// even scale at the centre 0.
    pub(super) fn check_turn(&mut self, texture: &Item) {
        let (repeat, center) = (comps(texture.get("repeat")), comps(texture.get("center")));
        if let Value::Array(_) = texture.get("matrix")
            && (repeat.first() != repeat.get(1) || center.iter().any(|c| *c != 0.0))
        {
            self.say("a texture turned by a glTF's transform, scaled unevenly, isn't drawn natively yet".into());
        }
    }

    /// Texture item `id` as three.c's texture: the renderer's texture its `image` is, sampled
    /// as the item says (wrap, filters, repeat, offset, colour space). `None` for an item that
    /// isn't one (said once) or a texture that's still loading or that the renderer hasn't got (blank).
    pub(super) fn texture(&mut self, three: &Three, id: u32) -> Option<*mut t3_texture> {
        let item = three.get(id)?;
        if matches!(item.get("buffers"), Value::Object(b)
            if matches!(b.get("sprite"), Some(Value::Str(s)) if s.as_str() == "points-dot"))
        {
            return Some(self.dot);
        }
        // A camera's `VideoTexture` holds its `<video>`; the frames are in the camera's texture.
        let image = match item.get("image") {
            Value::Opaque(s) if s.starts_with("handle:video#") => item.get("cameraTexture"),
            // A script's canvas (latch-code's three.rs): the texture it's drawn into.
            Value::Object(_) => item.get("picture"),
            image => image,
        };
        // A picture still on its way (an FBX shows before its pictures land).
        if image.is_nullish() {
            return None;
        }
        let Some(name) = image_name(image) else {
            self.say(format!("a {} that isn't a picture from a wire isn't drawn natively yet", item.kind));
            return None;
        };
        let unflipped = name.starts_with("image#") && !flag(item.get("flipY"), true);
        let (src, view) = self.pictures.get(name)?.clone();
        // WebGL makes mips when the min filter reads them and `generateMipmaps` is on (three's
        // `textureNeedsGenerateMipmaps`; WebGL 2 any size): a canvas's map, not a video's.
        let mipmapped = matches!(num(item.get("minFilter"), 1008.0) as u32, 1004 | 1005 | 1007 | 1008)
            && flag(item.get("generateMipmaps"), true)
            && src.width().max(src.height()) > 1;
        let srgb = matches!(item.get("colorSpace"), Value::Str(s) if s == "srgb");
        if self.textures.get(&id).is_some_and(|t| {
            t.src != src || t.srgb != srgb || t.mips.as_ref().map(|m| m.1) != mipmapped.then_some(srgb)
        }) {
            let t = self.textures.remove(&id).expect("there");
            // Safety: our hold, given up once (three.c keeps it while a material holds it).
            unsafe { t3_release(t.ptr as *mut c_void) };
        }
        if let std::collections::hash_map::Entry::Vacant(e) = self.textures.entry(id) {
            let mips = match (&self.gpu, mipmapped) {
                (Some((device, _)), true) => {
                    Some((crate::mips::Mips::texture(device, src.width(), src.height()), srgb))
                }
                _ => None,
            };
            // An sRGB map read through an sRGB view: three.c decodes by the format, as WebGL does.
            let srgb_view = |t: &wgpu::Texture| {
                t.create_view(&wgpu::TextureViewDescriptor {
                    format: Some(wgpu::TextureFormat::Rgba8UnormSrgb),
                    ..Default::default()
                })
            };
            let (texture, view) = match (&mips, srgb) {
                (Some((m, _)), true) => (m.clone(), srgb_view(m)),
                (Some((m, _)), false) => (m.clone(), m.create_view(&Default::default())),
                (None, true) => (src.clone(), srgb_view(&src)),
                (None, false) => (src.clone(), view),
            };
            // Safety: handles three.c owns from here (it releases them with the texture).
            let ptr = unsafe {
                t3_texture_from_wgpu(
                    texture_handle(&texture) as *mut c_void,
                    texture_view_handle(&view) as *mut c_void,
                    texture.width() as i32,
                    texture.height() as i32,
                    texture.mip_level_count() as i32,
                    false,
                    true,
                )
            };
            if ptr.is_null() {
                return None;
            }
            e.insert(Tx { src, ptr, mips, srgb });
        }
        let ptr = self.textures[&id].ptr;
        let g = |k: &str| item.get(k);
        // Safety: a live texture of ours.
        unsafe {
            let t = &mut *ptr;
            t.wrap_s = num(g("wrapS"), 1001.0) as t3_wrapping;
            t.wrap_t = num(g("wrapT"), 1001.0) as t3_wrapping;
            t.mag_filter = num(g("magFilter"), 1006.0) as t3_filter;
            t.min_filter = num(g("minFilter"), 1008.0) as t3_filter;
            let two = |v: &Value, d: f32| match comps(v)[..] {
                [x, y] => t3_vec2 { x: x as f32, y: y as f32 },
                _ => t3_vec2 { x: d, y: d },
            };
            t.repeat = two(g("repeat"), 1.0);
            t.offset = two(g("offset"), 0.0);
            t.rotation = num(g("rotation"), 0.0) as f32;
            t.center = two(g("center"), 0.0);
            // (an `<img>`'s rows are kept bottom first, as `flipY` uploads them: one without it is turned)
            if unflipped {
                t.offset.y += t.repeat.y * (1.0 - 2.0 * t.center.y);
                t.repeat.y = -t.repeat.y;
            }
            t.channel = num(g("channel"), 0.0) as i32;
            t.color_space = match g("colorSpace") {
                Value::Str(s) if s == "srgb" => T3_SRGB_COLOR_SPACE,
                Value::Str(s) if s == "srgb-linear" => T3_LINEAR_SRGB_COLOR_SPACE,
                _ => T3_NO_COLOR_SPACE,
            };
        }
        Some(ptr)
    }
}
