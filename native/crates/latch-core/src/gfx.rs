//! The host's shader renderer: what `ThreeShaderRenderer` (`services/visual/ThreeShaderRenderer.ts`)
//! is to the effect nodes (docs/agents/plans/N4_GRAPHICS_2026-12.md §4). A node reaches it through
//! [`crate::net::Net::gfx`]; a host without one gives `None`, and the nodes output no texture (a
//! wired source also reports it can't be read). The browser has no such case (a page that can't
//! make a WebGL context throws in the node), so that is native policy.
//!
//! A texture is a handle, `handle:texture#<name>`: a render's output is named `<render id>/<n>`, the
//! n-th target made for that id, as [`Targets`] names them, so a replay and a real renderer name
//! them alike.

use crate::canvas::{CanvasId, ImageData, Op};
use latch_value::Value;
use latch_value::number::number_to_string;
use std::collections::HashMap;

/// A file's bytes, fetched as the page fetches one (a URL resolved against it), or the failure's
/// message: what a host that can reach files gives its renderer for loads it makes itself
/// ([`Gfx::three_hdr_load`]). Called off the main thread.
pub type Fetch = std::sync::Arc<dyn Fn(&str) -> Result<Vec<u8>, String> + Send + Sync>;

/// A uniform's value as a node sets it (`ThreeShaderUniform.value`).
#[derive(Debug, Clone, PartialEq)]
pub enum UniformValue {
    /// `float`, `int`.
    Num(f64),
    Bool(bool),
    /// `vec2`, `vec3`, `vec4`, `vec3[]` (flat).
    Nums(Vec<f64>),
    /// `sampler2D`: a texture, or none (the renderer binds its blank texture).
    Texture(Option<Value>),
}

/// `{ name, type, value }`, one uniform a render sets.
#[derive(Debug, Clone, PartialEq)]
pub struct Uniform {
    pub name: String,
    /// The GLSL type: `float`, `int`, `bool`, `vec2`, `vec3`, `vec4`, `vec3[]`, `sampler2D`.
    pub ty: &'static str,
    pub value: UniformValue,
}

/// A uniform the renderer declares and defaults at compile (`GlslUniformDef`).
#[derive(Debug, Clone, PartialEq)]
pub struct UniformDef {
    pub name: String,
    pub ty: String,
    pub default: Value,
    /// An array's length (`vec3 name[count]`).
    pub count: Option<f64>,
}

/// A texture's pixels: RGBA8, rows bottom first (as WebGL's `readPixels` gives them).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pixels {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// A compiled shader (the material), as the host knows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Shader(pub u64);

/// A pixel reader (`createAsyncReader`), as the host numbers them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Reader(pub u64);

/// One `renderer.render(scene, camera)` of the 3D renderer (`ThreeRenderer`'s `WebGLRenderer`), with
/// the renderer's state as the draw finds it.
pub struct ThreeDraw<'a> {
    pub three: &'a crate::three::Three,
    /// The node drawing (Render 3D): a host keeps each node's canvas draw apart, as the app copies
    /// the shared canvas into the node's own.
    pub owner: &'a str,
    pub scene: u32,
    pub camera: u32,
    /// The render target drawn into (`rt-<n>`, numbered as made, its size as given and whether it
    /// keeps depth), or `None` for the 3D canvas.
    pub target: Option<(String, Value, Value, bool)>,
    /// The target's size as given, or the canvas's.
    pub size: [Value; 2],
    /// The width and height Render 3D was given: what a host with three's own renderer sizes by.
    pub asked: [Value; 2],
    /// `renderer.toneMapping` (three's constant) and `toneMappingExposure`.
    pub tone_mapping: f64,
    pub exposure: f64,
    /// Render 3D's post effects, when the draw goes through them.
    pub effects: Option<PostEffects>,
}

/// What a PMREM (`PMREMGenerator`, Environment 3D's light) is made from.
#[derive(Clone, Debug, PartialEq)]
pub enum EnvFrom {
    /// three's `RoomEnvironment` (a soft-boxed studio).
    Room,
    /// A scene holding three's `Sky` alone: its uniforms' values (a vector as an array of three)
    /// in the order three's `SkyShader` lists them, and the box's scale.
    Sky { uniforms: Vec<(&'static str, Value)>, scale: [f64; 3] },
    /// An HDRI the host loaded ([`Gfx::three_hdr_load`]): the load's number.
    Equirect(u64),
}

/// `pmrem.fromScene(scene, sigma, near, far)` or `pmrem.fromEquirectangular(texture)`: the cube
/// map's side (`_cubeSize`), and for a scene the blur and the cube camera's planes.
#[derive(Clone, Debug, PartialEq)]
pub struct ThreeEnv {
    pub from: EnvFrom,
    pub size: f64,
    /// `sigma`, `near` and `far`, for a scene.
    pub planes: Option<[f64; 3]>,
}

/// Render 3D's post effects (`PostFx`, services/visual/postfx.ts): three's `EffectComposer`, a
/// pass for each effect on, each with the settings `PostFx` gives it.
#[derive(Clone, Debug, PartialEq)]
pub struct PostEffects {
    /// The composer's size as Render 3D gives it (its controls, unconverted).
    pub size: [Value; 2],
    /// `GTAOPass`: radius and blend intensity.
    pub ao: Option<[f64; 2]>,
    /// `BokehPass`: focus, aperture (three's: the control's / 1000), max blur and aspect.
    pub dof: Option<[f64; 4]>,
    /// `UnrealBloomPass`: strength, radius and threshold.
    pub bloom: Option<[f64; 3]>,
    /// `VignetteShader`, after the output pass: darkness (its offset 1).
    pub vignette: Option<f64>,
}

impl PostEffects {
    /// `passPlan`: the passes in order (the output pass tone maps and converts to sRGB).
    pub fn plan(&self) -> Vec<&'static str> {
        let mut p = vec!["render"];
        if self.ao.is_some() {
            p.push("ao");
        }
        if self.dof.is_some() {
            p.push("dof");
        }
        if self.bloom.is_some() {
            p.push("bloom");
        }
        p.push("output");
        if self.vignette.is_some() {
            p.push("vignette");
        }
        p
    }
}

/// What Render 3D says of a headset where there can be none (`xrStatus`).
pub const NO_XR: &str = "No VR or AR here: open LATCH in a headset\u{2019}s browser";

/// The renderer's calls the effect nodes make, and the host's own.
pub trait Gfx: Send {
    /// `setTime(t)`: the time `iTime` reads. It also begins the pointer's frame
    /// (`beginPointerFrame(t)`): a press since the last time is `iMouse`'s click for this one.
    fn set_time(&mut self, t: f64);
    /// The output pointer as this frame starts (`getPointer()`), which `iMouse` reads: a host
    /// with a pointer hands it over before the frame's nodes run. Without one it stays unpressed
    /// at the origin, so `iMouse` is zeros.
    fn set_pointer(&mut self, _pointer: &crate::input::PointerState) {}
    /// `compileShader(code, vertex, shadertoy, defs)`: a fragment shader, wrapped as Shadertoy
    /// code or (`shadertoy` off and its own `main`) raw, its uniforms from `defs` declared where
    /// `code` doesn't and defaulted; `vertex` the custom vertex shader, `None` for the default. The
    /// error message on failure.
    fn compile_shader(
        &mut self,
        code: &str,
        vertex: Option<&str>,
        shadertoy: bool,
        defs: &[UniformDef],
    ) -> Result<Shader, String>;
    /// `compileShader(code, undefined, true, defs)`, as the effect presets compile.
    fn compile(&mut self, code: &str, defs: &[UniformDef]) -> Result<Shader, String> {
        self.compile_shader(code, None, true, defs)
    }
    /// `render(shader, uniforms, id, width, height)`: into `id`'s render target at that size (512
    /// on a side not given), the built-in uniforms set; the texture, or `None` (context lost).
    fn render(
        &mut self,
        shader: Shader,
        uniforms: &[Uniform],
        id: &str,
        width: Option<f64>,
        height: Option<f64>,
    ) -> Option<Value>;
    /// A texture's size (`image.width`, `image.height`); `None` when `v` isn't a texture.
    fn texture_size(&self, v: &Value) -> Option<(f64, f64)>;
    /// The `<video>` a camera's texture holds as its `image` (`video#<n>`), as the app's does;
    /// `None` for any other value.
    fn texture_video(&self, _v: &Value) -> Option<Value> {
        None
    }
    /// `resolveEffectSource`'s canvases, one per key (`effectVideoState`): a renderer's
    /// bookkeeping, as its canvases are. `None` from one without 2D canvases.
    fn effect_canvases(&mut self) -> Option<&mut EffectCanvases> {
        None
    }
    /// What output `id` shows this frame (`updateOutputSurface`): a renderer with a window shows
    /// its chosen output there; one without does nothing.
    fn show(&mut self, _id: &str, _texture: Option<&Value>) {}
    /// `gcRenderTargets(isOwned)`: free the targets of render ids no longer owned.
    fn gc_render_targets(&mut self, owned: &dyn Fn(&str) -> bool);
    /// `deleteRenderTarget(id)`: free every target whose key starts `${id}_`, at any size (Frame
    /// Delay freeing ring slots it no longer needs).
    fn delete_render_target(&mut self, id: &str);
    /// `getRenderTarget(id, w, h)`: the texture of the target a render made under `id` at that
    /// size, if there is one.
    fn render_target(&self, id: &str, width: f64, height: f64) -> Option<Value>;
    /// `createAsyncReader(webgl, w, h)` (`services/visual/readback.ts`): reads of `w × h` RGBA,
    /// one in flight at a time.
    fn reader(&mut self, width: u32, height: u32) -> Reader;
    /// `reader.read(target)`: start reading `target` (a texture [`Gfx::render_target`] gave),
    /// unless a read is in flight.
    fn reader_read(&mut self, reader: Reader, target: &Value);
    /// `reader.poll()`: the bytes of a read that landed (RGBA, bottom row first), once; `None`
    /// while nothing new is ready.
    fn reader_poll(&mut self, reader: Reader) -> Option<Vec<u8>>;
    /// `reader.dispose()`.
    fn reader_free(&mut self, reader: Reader);
    /// `material.dispose()`: a compiled shader (not an effect material) its node is done with.
    fn free(&mut self, _shader: Shader) {}
    /// `getEffectShader(key) ?? compileEffectShader(code, key)`: the effect material every node
    /// shares under `key`, made from `code` on first use and kept for the session ([`Effects`]).
    fn effect(&mut self, key: &str, code: &str) -> Result<Shader, String>;
    /// On an effect material: `uniforms[name].value = v` (one value), or
    /// `uniforms[name].value.set(...v)` (a vector's components). The `TypeError` the browser throws
    /// when the material has no `name`.
    fn set_uniform(&mut self, shader: Shader, name: &str, v: &[Value]) -> Result<(), String>;
    /// A 3D draw: the texture it drew, and its depth when the target keeps one. `None` without a
    /// 3D renderer (native policy: the browser always has one), and Render 3D outputs no texture.
    fn three_render(&mut self, _draw: &ThreeDraw<'_>) -> Option<(Value, Option<Value>)> {
        None
    }
    /// A Render 3D has no scene to draw, or is gone: what was kept for its draws is let go.
    fn three_end(&mut self, _owner: &str) {}
    /// What a Render 3D says of VR and AR (`xrStatus`).
    fn three_xr(&mut self, _owner: &str) -> String {
        NO_XR.to_owned()
    }
    /// A PMREM made for Environment 3D (the cube render, blur and prefilter three's generator
    /// runs): the host's number for it, which the scene's environment texture stands for. 0
    /// without a 3D renderer.
    fn three_environment(&mut self, _env: &ThreeEnv) -> u64 {
        0
    }
    /// `target.dispose()` of a PMREM [`Gfx::three_environment`] made.
    fn three_environment_free(&mut self, _env: u64) {}
    /// How the renderer fetches files it loads itself (an HDRI): the host's. Without one, those
    /// loads fail as an unreachable file does.
    fn set_fetch(&mut self, _fetch: Fetch) {}
    /// `new HDRLoader().loadAsync(url)`: the load's number, answered by [`Gfx::three_hdr_loaded`].
    fn three_hdr_load(&mut self, _url: &str) -> u64 {
        0
    }
    /// HDR load `load`'s texture size once it has loaded, or why it failed; `None` while it's on
    /// its way. A host without an HDR loader fails it.
    fn three_hdr_loaded(&mut self, _load: u64) -> Option<Result<[f64; 2], String>> {
        Some(Err("this host can't load an HDRI".into()))
    }
    /// `texture.dispose()` of a loaded HDRI.
    fn three_hdr_free(&mut self, _load: u64) {}
    /// A load nobody waits for any more (its node was let go of): its texture is disposed when it
    /// lands, as the app's promise does.
    fn three_hdr_forget(&mut self, _load: u64) {}
    /// A texture's pixels, for the host (a picture written out, a window), not the nodes. `None`
    /// for a texture it doesn't hold, or a renderer that can't read back.
    fn pixels(&mut self, _texture: &Value) -> Option<Pixels> {
        None
    }
    /// A recent `canvas_read` by its number (`image-data#<n>`), for a service the read was handed
    /// to. `None` once the renderer has let it go.
    fn image_data(&mut self, _id: u64) -> Option<crate::canvas::ImageData> {
        None
    }

    // The 2D canvases the overlay nodes draw on ([`crate::canvas`]). A renderer without one keeps
    // these defaults: no canvas, so those nodes output no texture.

    /// A canvas for `owner` (an overlay's `createSurface(owner)`: its node's id), 300 × 150 and
    /// blank; `None` without a 2D canvas.
    fn canvas_new(&mut self, _owner: &str) -> Option<CanvasId> {
        None
    }
    /// A canvas made at a size (`new OffscreenCanvas(width, height)`), not 300 × 150: as one made
    /// and sized, but the sizing is no call of the node's (a recording logs none).
    fn canvas_new_sized(&mut self, owner: &str, width: f64, height: f64) -> Option<CanvasId> {
        let id = self.canvas_new(owner)?;
        self.canvas_draw(id, &[Op::Width(width), Op::Height(height)]);
        Some(id)
    }
    /// A canvas a module keeps for the session, named `key` (made `width` × `height` the first
    /// time it's asked for, as a module's `document.createElement('canvas')` sized at once, and the
    /// same canvas after), never freed: Mouth Voice's probe. `None` without a 2D canvas.
    fn canvas_module(&mut self, _key: &str, _width: f64, _height: f64) -> Option<CanvasId> {
        None
    }
    /// A module's canvas made with no size set (the AI nodes' scratch canvas, sized before each
    /// use): kept for the session, as [`Gfx::canvas_module`]'s.
    fn canvas_shared(&mut self, _key: &str) -> Option<CanvasId> {
        None
    }
    /// What a node did to `canvas` since it last handed any over, in order.
    fn canvas_draw(&mut self, _canvas: CanvasId, _ops: &[Op]) {}
    /// `canvas` (`width` × `height`) drawn into another, which names it `handle`: what was done to
    /// it is drawn already. A recording logs what was done since it was last taken
    /// (`gfxCanvasDrawn`).
    fn canvas_drawn(&mut self, _canvas: CanvasId, _handle: &Value, _width: u32, _height: u32) {}
    /// `measureText(text).width` on `canvas` as it stands (its font).
    fn canvas_measure(&mut self, _canvas: CanvasId, _text: &str) -> f64 {
        0.0
    }
    /// `canvas` uploaded at its size (`createTexture(canvas, owner)` the first time, `updateTexture`
    /// after): its texture, the same one for the canvas's life ([`Targets::canvas`] names it).
    fn canvas_publish(&mut self, _canvas: CanvasId, _width: u32, _height: u32) -> Option<Value> {
        None
    }
    /// `canvas` uploaded into a new texture, its old one disposed (`texture.dispose()`, then
    /// `createTexture(canvas)`: the Emulator's, at a new size).
    fn canvas_republish(&mut self, canvas: CanvasId, width: u32, height: u32) -> Option<Value> {
        self.canvas_publish(canvas, width, height)
    }
    /// `canvas` and its texture freed (`disposeSurface`).
    fn canvas_free(&mut self, _canvas: CanvasId) {}
    /// What a 2D canvas draws of `texture.image` (CLASP Video Send's): a canvas's texture, the
    /// `<video>` a camera's texture holds, the `<img>` of a picture's; `None` for a render's, whose
    /// `image` is no picture (the browser's `drawImage` throws), and for anything not a texture.
    fn texture_image(&mut self, _texture: &Value) -> Option<Value> {
        None
    }
    /// `threeTextureToImageData`'s pixels: `texture` rendered at `width` × `height` and read back
    /// (Segment Anything cuts its picture out of them). `None` from a renderer that can't read.
    fn texture_pixels(&mut self, _texture: &Value, _width: u32, _height: u32) -> Option<ImageData> {
        None
    }
    /// `texture` drawn at `width` × `height`, as an `ImageData` of its own (Texture to Data's
    /// output). `None` from a renderer whose nodes name one by the texture it's of.
    fn texture_data(&mut self, _texture: &Value, _width: f64, _height: f64) -> Option<Value> {
        None
    }
    /// `createDataTexture(pixels, w, h, owner)`: a texture of RGBA8 pixels made on the CPU (LUT
    /// FX's table), top row first, sampled linearly with no mipmaps: its value, or `None` from a
    /// renderer that has none.
    fn data_texture(&mut self, _owner: &str, _width: u32, _height: u32, _rgba: &[u8]) -> Option<Value> {
        None
    }
    /// Such a texture's `dispose()`.
    fn data_texture_free(&mut self, _texture: &Value) {}
    /// A camera frame uploaded into `owner`'s texture (`createTexture(video, owner)` the first
    /// time, `texture` `None`; `updateTexture` after): the texture. `None` from a renderer that
    /// can't take camera frames.
    fn video_texture(&mut self, _owner: &str, _texture: Option<&Value>, _camera: &crate::net::Camera) -> Option<Value> {
        None
    }
    /// A camera texture freed (`texture.dispose()`).
    fn video_texture_free(&mut self, _texture: &Value) {}
    /// A camera's newest frame (RGBA, top row first), from a host with cameras, before the frame's
    /// nodes run: what its textures show from then on (a `VideoTexture` uploads the `<video>`'s
    /// current frame when drawn).
    fn camera_frame(&mut self, _camera: u32, _width: u32, _height: u32, _rgba: &[u8]) {}
    /// A camera closed: its frames are no longer kept.
    fn camera_gone(&mut self, _camera: u32) {}
    /// `createTexture(img, owner)`: a texture of a loaded picture, uploaded once, sampled
    /// linearly: its value, or `None` from a renderer that has none.
    fn image_texture(&mut self, _owner: &str, _picture: &crate::net::Picture) -> Option<Value> {
        None
    }
    /// Such a texture's `dispose()`.
    fn image_texture_free(&mut self, _texture: &Value) {}
    /// A picture's pixels (RGBA, unpremultiplied, top row first) from a host that loads pictures,
    /// before the load is told: what a texture made of it shows. Kept until one is.
    fn picture_pixels(&mut self, _picture: u32, _width: u32, _height: u32, _rgba: Vec<u8>) {}
    /// A bitmap's pixels (RGBA, unpremultiplied, top row first: [`crate::net::Net::bitmap_decode`])
    /// from a host that decodes them, before the decode is told: what a texture whose `image` is
    /// `bitmap#<n>` shows. Kept while the renderer lives.
    fn bitmap_pixels(&mut self, _bitmap: u32, _width: u32, _height: u32, _rgba: Vec<u8>) {}
    /// A loaded picture that a texture in the 3D store shows (its `image` is `image#<n>`, as
    /// three's `TextureLoader` sets one): its pixels ([`Gfx::picture_pixels`]) kept as a bitmap's
    /// are, the bottom row first (`flipY`).
    fn picture_shown(&mut self, _picture: &crate::net::Picture) {}
    /// `getImageData` of `rect` (`[x, y, w, h]`, both sides positive, as
    /// [`crate::canvas::image_data_rect`] gives it) on `canvas` as it stands: RGBA, unpremultiplied,
    /// top row first, transparent black outside the canvas. `Err` is a read the browser refused (the
    /// message it threw), which draws nothing but is still a read: a recording logs it with what
    /// was done before it. `None` (the default, from a renderer that can't read) reads as blank.
    fn canvas_read(&mut self, _canvas: CanvasId, _rect: Result<[i64; 4], &str>) -> Option<ImageData> {
        None
    }
    /// `toDataURL('image/png')` of `canvas` as it stands (`width` × `height`, neither 0): a read of
    /// the whole canvas, as [`Gfx::canvas_read`], given as a PNG's data URL. The pixels are the
    /// contract, not the bytes (Chrome's encoder can't be matched), so a recording names the read
    /// instead (`data:image/png;base64,canvas-read-<n>`). `None` (the default, from a renderer that
    /// can't read) is `data:,`.
    fn canvas_data_url(&mut self, _canvas: CanvasId, _width: u32, _height: u32) -> Option<String> {
        None
    }
    /// `toDataURL('image/jpeg', quality)` of `canvas`, as [`Gfx::canvas_data_url`] (a recording
    /// names the read: `data:image/jpeg;base64,canvas-read-<n>`). `None` is `data:,`.
    fn canvas_jpeg_url(&mut self, _canvas: CanvasId, _width: u32, _height: u32, _quality: f64) -> Option<String> {
        None
    }
    /// three's `texture.version` for a texture: how many times it was flagged for upload. A canvas
    /// texture's goes up at each upload (1 at the first); a render target's stays 0.
    fn texture_version(&self, _v: &Value) -> f64 {
        0.0
    }
    /// three's `texture.isRenderTargetTexture`: a render's output, which changes without its version
    /// moving (and a story's texture, standing for one); not a canvas texture.
    fn is_render_target(&self, v: &Value) -> bool {
        texture_name(v).is_some()
    }
}

/// A texture's handle.
pub fn texture(name: &str) -> Value {
    Value::Opaque(format!("handle:texture#{name}"))
}

/// `drawableOf(input)` with `sizeOf`, for a texture reaching a native node: the texture, at the
/// size a readback reads it (`threeTextureToImageData`: `image.width || image.videoWidth || 512` a
/// side, then as a canvas holds a size); anything else isn't drawable.
///
/// A canvas-backed texture (one overlay into another) is drawn straight from its canvas in the
/// browser, at the canvas's size; that's the same size here while its node runs (a canvas is never
/// sized below 1 × 1 by `fitSurface`).
pub fn drawable(g: &dyn Gfx, input: &Value) -> Option<(Value, f64, f64)> {
    texture_name(input)?;
    let (w, h) = g.texture_size(input).unwrap_or((0.0, 0.0));
    // `x || 512`, then set as a canvas's side (the scratch canvas the pixels go through).
    let side = |s: f64, default: u32| {
        f64::from(crate::canvas::reflect_size(if s == 0.0 || s.is_nan() { 512.0 } else { s }, default))
    };
    Some((input.clone(), side(w, 300), side(h, 150)))
}

/// `effectVideoState`: per key (a node's id, or `${id}::<slot>`), the canvas a camera's `<video>`
/// is drawn on for an effect to sample, in the order they were made.
pub type EffectCanvases = indexmap::IndexMap<String, CanvasId>;

/// `effectKeyOwner(key)`: the node an effect key belongs to (`${id}::<slot>` → `id`).
pub fn effect_key_owner(key: &str) -> &str {
    key.find("::").map_or(key, |i| &key[..i])
}

/// `resolveEffectSource(key, renderer, input)` for what reaches a native node. A camera's texture
/// (its `image` the `<video>`) is drawn on the key's canvas (made the first time, sized to the
/// video), which is uploaded (`createTexture(canvas)` unnamed, `updateTexture` after) and sampled
/// in its place: the app draws it because a video-backed texture samples black through its
/// offscreen renderer. A video with no picture yet (no size) is `None`. Any other texture passes
/// as it is, at its size (`|| 512` a side); anything else is `None`.
pub fn effect_source(g: &mut dyn Gfx, key: &str, input: &Value) -> Option<(Value, f64, f64)> {
    let (w, h) = g.texture_size(input)?;
    let Some(video) = g.texture_video(input) else {
        let side = |s: f64| if s == 0.0 || s.is_nan() { 512.0 } else { s };
        return Some((input.clone(), side(w), side(h)));
    };
    video_source(g, key, &video, w, h)
}

/// `resolveEffectSource(key, …)` for a `<video>` of `w` × `h` (a camera's or a shared screen's):
/// drawn on the key's canvas, uploaded, and sampled in its place; `None` with no picture yet.
pub fn video_source(g: &mut dyn Gfx, key: &str, video: &Value, w: f64, h: f64) -> Option<(Value, f64, f64)> {
    // `video.videoWidth || 0`, and `!w || !h || readyState < 2`: a stream's video plays once it
    // has a stream, so it has a picture once it has a size.
    if w == 0.0 || h == 0.0 || w.is_nan() || h.is_nan() {
        return None;
    }
    let video = video.clone();
    let canvas = match g.effect_canvases()?.get(key).copied() {
        Some(c) => c,
        None => {
            let c = g.canvas_new("")?;
            g.effect_canvases()?.insert(key.to_owned(), c);
            c
        }
    };
    g.canvas_draw(canvas, &[Op::Width(w), Op::Height(h), Op::DrawImage(video, 0.0, 0.0, w, h)]);
    let texture = g.canvas_publish(canvas, w as u32, h as u32)?;
    Some((texture, w, h))
}

/// `disposeEffectKey` for each key `gone` says: its canvas and texture freed.
pub fn effect_canvases_free(g: &mut dyn Gfx, gone: &dyn Fn(&str) -> bool) {
    let Some(map) = g.effect_canvases() else { return };
    let freed: Vec<CanvasId> = map.iter().filter(|(k, _)| gone(k)).map(|(_, c)| *c).collect();
    map.retain(|k, _| !gone(k));
    for c in freed {
        g.canvas_free(c);
    }
}

/// The name in a texture's handle, if `v` is one.
pub fn texture_name(v: &Value) -> Option<&str> {
    match v {
        Value::Opaque(s) => s.strip_prefix("handle:texture#"),
        _ => None,
    }
}

/// The renderer's own bookkeeping, which a node can see: the render targets (one per render id
/// and size, `${id}_${w}_${h}`, a new size freeing the old), what each texture is called and how
/// big it is (a freed one keeps its `image`), the time and `iFrame`, which counts every render.
#[derive(Debug, Default)]
pub struct Targets {
    pub time: f64,
    pub frame: f64,
    /// Target key → its texture's name, in creation order (`renderTargets`).
    targets: indexmap::IndexMap<String, String>,
    /// Render id → its current target key, in first-use order (`renderTargetKeyByNode`).
    key_of: indexmap::IndexMap<String, String>,
    /// How many targets each render id has had.
    made: HashMap<String, u64>,
    sizes: HashMap<String, (f64, f64)>,
    outside: std::collections::HashSet<String>,
    /// Canvas textures not yet freed, and how many each owner has had.
    canvases: std::collections::HashSet<String>,
    canvases_made: HashMap<String, u64>,
    /// How many camera textures each owner has had (they're kept with the canvases: uploaded
    /// whole, versioned, no render's).
    videos_made: HashMap<String, u64>,
    /// The `<video>` each camera texture holds (a freed one keeps it, as its `image`).
    video_of: HashMap<String, Value>,
    /// `effectVideoState`'s canvases ([`effect_source`]).
    pub effect_canvases: EffectCanvases,
    /// Textures of pixels not yet freed, and how many each owner has had.
    datas: std::collections::HashSet<String>,
    datas_made: HashMap<String, u64>,
    /// How many picture textures each owner has had (kept with the textures of pixels).
    images_made: HashMap<String, u64>,
    /// Every canvas texture's `version` (freed ones too, as a held three texture keeps its own).
    versions: HashMap<String, f64>,
    /// Freed textures, oldest first: each keeps its size (a freed three texture keeps its `image`)
    /// until [`FREED_SIZES`] newer ones have been freed.
    freed: std::collections::VecDeque<String>,
}

/// How many freed textures keep their sizes. The browser keeps a freed texture's size for as long
/// as anything holds the texture; a native value can't say whether it's still held, so the most
/// recent are kept (a node one resize, or a thousand, behind still reads its input's size).
const FREED_SIZES: usize = 1024;

/// `renderer.render`'s default output size.
pub const DEFAULT_SIZE: f64 = 512.0;

impl Targets {
    /// A texture from outside the renderer (an upstream node's output in a story), by name.
    pub fn outside(&mut self, name: &str, w: f64, h: f64) {
        self.sizes.insert(name.to_owned(), (w, h));
        self.outside.insert(name.to_owned());
    }

    /// An image's texture from outside (a Webcam Snapshot's): no render's, uploaded once.
    pub fn outside_image(&mut self, name: &str, w: f64, h: f64) {
        self.outside(name, w, h);
        self.versions.insert(name.to_owned(), 1.0);
    }

    /// An image's texture from outside uploaded again (a new picture): its version moves.
    pub fn uploaded(&mut self, name: &str) {
        if let Some(v) = self.versions.get_mut(name) {
            *v += 1.0;
        }
    }

    /// Whether texture `name` is still held: a target or canvas not yet freed, or one from outside.
    pub fn holds(&self, name: &str) -> bool {
        self.outside.contains(name)
            || self.canvases.contains(name)
            || self.datas.contains(name)
            || self.targets.values().any(|n| n == name)
    }

    /// A new canvas texture for `owner`, at its first upload: `<owner>/canvas<n>`, n counting the
    /// owner's canvases (as fakeGfx names them, and as render targets are `<id>/<n>`).
    pub fn canvas(&mut self, owner: &str, w: f64, h: f64) -> Value {
        let n = self.canvases_made.entry(owner.to_owned()).or_insert(0);
        *n += 1;
        let name = format!("{owner}/canvas{n}");
        self.sizes.insert(name.clone(), (w, h));
        self.canvases.insert(name.clone());
        // `createTexture` flags it for upload once (`needsUpdate`).
        self.versions.insert(name.clone(), 1.0);
        texture(&name)
    }

    /// A new camera texture for `owner`, at its first upload: `<owner>/video<n>`, as fakeGfx names
    /// them. Uploaded again with [`Targets::canvas_resized`] and freed with
    /// [`Targets::canvas_freed`], as a canvas's.
    pub fn video(&mut self, owner: &str, w: f64, h: f64, video: Value) -> Value {
        let n = self.videos_made.entry(owner.to_owned()).or_insert(0);
        *n += 1;
        let name = format!("{owner}/video{n}");
        self.video_of.insert(name.clone(), video);
        self.sizes.insert(name.clone(), (w, h));
        self.canvases.insert(name.clone());
        self.versions.insert(name.clone(), 1.0);
        texture(&name)
    }

    /// A camera texture uploaded from `video` (`updateTexture(texture, video)` sets its `image`).
    pub fn video_uploaded(&mut self, texture: &Value, video: Value) {
        if let Some(name) = texture_name(texture) {
            self.video_of.insert(name.to_owned(), video);
        }
    }

    /// The `<video>` camera texture `v` holds.
    pub fn video_of(&self, v: &Value) -> Option<Value> {
        self.video_of.get(texture_name(v)?).cloned()
    }

    /// A new texture of pixels for `owner`: `<owner>/data<n>`, n counting the owner's, as fakeGfx
    /// names them. Uploaded once (`needsUpdate`), and no render target.
    pub fn data(&mut self, owner: &str, w: f64, h: f64) -> Value {
        let n = self.datas_made.entry(owner.to_owned()).or_insert(0);
        *n += 1;
        let name = format!("{owner}/data{n}");
        self.sizes.insert(name.clone(), (w, h));
        self.datas.insert(name.clone());
        self.versions.insert(name.clone(), 1.0);
        texture(&name)
    }

    /// A new texture of a picture for `owner`: `<owner>/image<n>`, n counting the owner's, as
    /// fakeGfx names them. Uploaded once, no render target, and freed as a texture of pixels is
    /// ([`Targets::data_freed`]).
    pub fn image(&mut self, owner: &str, w: f64, h: f64) -> Value {
        let n = self.images_made.entry(owner.to_owned()).or_insert(0);
        *n += 1;
        let name = format!("{owner}/image{n}");
        self.sizes.insert(name.clone(), (w, h));
        self.datas.insert(name.clone());
        self.versions.insert(name.clone(), 1.0);
        texture(&name)
    }

    /// A texture of pixels freed: its size stays readable for a while, as a target's does.
    pub fn data_freed(&mut self, texture: &Value) {
        if let Some(name) = texture_name(texture)
            && self.datas.remove(name)
        {
            self.forget(name.to_owned());
        }
    }

    /// A canvas texture uploaded again (`updateTexture`), at the canvas's size now (`texture.image`
    /// is the canvas): flagged for upload once more.
    pub fn canvas_resized(&mut self, texture: &Value, w: f64, h: f64) {
        if let Some(name) = texture_name(texture)
            && self.canvases.contains(name)
        {
            self.sizes.insert(name.to_owned(), (w, h));
            if let Some(v) = self.versions.get_mut(name) {
                *v += 1.0;
            }
        }
    }

    /// three's `texture.version`: a canvas texture's uploads; 0 for anything else.
    pub fn version(&self, v: &Value) -> f64 {
        texture_name(v).and_then(|n| self.versions.get(n)).copied().unwrap_or(0.0)
    }

    /// three's `isRenderTargetTexture`: any texture but a canvas's (a story's stands for a render's).
    pub fn is_render_target(&self, v: &Value) -> bool {
        texture_name(v).is_some_and(|n| !self.versions.contains_key(n))
    }

    /// A texture from outside freed (a Render 3D node's draw, its node gone): its size stays
    /// readable for a while, as a target's does.
    pub fn outside_freed(&mut self, name: &str) {
        if self.outside.remove(name) {
            self.forget(name.to_owned());
        }
    }

    /// A canvas texture freed: its size stays readable for a while, as a target's does.
    pub fn canvas_freed(&mut self, texture: &Value) {
        if let Some(name) = texture_name(texture)
            && self.canvases.remove(name)
        {
            self.forget(name.to_owned());
        }
    }

    pub fn size(&self, v: &Value) -> Option<(f64, f64)> {
        self.sizes.get(texture_name(v)?).copied()
    }

    /// `getRenderTarget(id, w, h)`: the texture of the target under that id and size, if any.
    pub fn existing(&self, id: &str, w: f64, h: f64) -> Option<Value> {
        let key = format!("{id}_{}_{}", number_to_string(w), number_to_string(h));
        self.targets.get(&key).map(|name| texture(name))
    }

    /// `getOrCreateRenderTarget(id, w, h)`: the target's texture, and whether it's new.
    pub fn target(&mut self, id: &str, w: f64, h: f64) -> (Value, bool) {
        let key = format!("{id}_{}_{}", number_to_string(w), number_to_string(h));
        if let Some(name) = self.targets.get(&key) {
            return (texture(name), false);
        }
        if let Some(prev) = self.key_of.get(id)
            && *prev != key
        {
            let prev = prev.clone();
            if let Some(name) = self.targets.shift_remove(&prev) {
                self.forget(name);
            }
        }
        let n = self.made.entry(id.to_owned()).or_insert(0);
        *n += 1;
        let name = format!("{id}/{n}");
        self.sizes.insert(name.clone(), (w, h));
        self.targets.insert(key.clone(), name.clone());
        self.key_of.insert(id.to_owned(), key);
        (texture(&name), true)
    }

    /// A target freed: its size stays readable for a while (see [`FREED_SIZES`]).
    fn forget(&mut self, name: String) {
        self.freed.push_back(name);
        if self.freed.len() > FREED_SIZES
            && let Some(old) = self.freed.pop_front()
        {
            self.sizes.remove(&old);
        }
    }

    /// `deleteRenderTarget(id)`: every target whose key starts `${id}_` freed, and the render ids
    /// whose current target that was forgotten.
    pub fn delete(&mut self, id: &str) {
        let prefix = format!("{id}_");
        let gone: Vec<String> = self.targets.keys().filter(|k| k.starts_with(&prefix)).cloned().collect();
        for key in gone {
            if let Some(name) = self.targets.shift_remove(&key) {
                self.forget(name);
            }
        }
        let targets = &self.targets;
        self.key_of.retain(|_, key| targets.contains_key(key));
    }

    /// `gcRenderTargets(isOwned)`: the render ids freed, in order.
    pub fn gc(&mut self, owned: &dyn Fn(&str) -> bool) -> Vec<String> {
        let gone: Vec<(String, String)> =
            self.key_of.iter().filter(|(id, _)| !owned(id)).map(|(id, k)| (id.clone(), k.clone())).collect();
        for (id, key) in &gone {
            if let Some(name) = self.targets.shift_remove(key) {
                self.forget(name);
            }
            self.key_of.shift_remove(id);
        }
        gone.into_iter().map(|(id, _)| id).collect()
    }
}

/// The size `render` picks when a side isn't given: `u_texture`'s, if the material has one with
/// both sides (`image.width || …`, so not 0 or NaN), else 512 a side. `u_texture` is its size as the
/// material holds it before this render's own uniforms (the blank texture is 1×1).
pub fn render_size(width: Option<f64>, height: Option<f64>, u_texture: Option<(f64, f64)>) -> (f64, f64) {
    let truthy = |x: f64| x != 0.0 && !x.is_nan();
    match (width, height, u_texture) {
        (Some(w), Some(h), _) => (w, h),
        (w, h, Some((sw, sh))) if truthy(sw) && truthy(sh) => (w.unwrap_or(sw), h.unwrap_or(sh)),
        (w, h, _) => (w.unwrap_or(DEFAULT_SIZE), h.unwrap_or(DEFAULT_SIZE)),
    }
}

/// One uniform of an effect material: its declared type and the value WebGL takes for it.
#[derive(Debug, Clone, PartialEq)]
pub struct EffectUniform {
    pub name: String,
    pub ty: String,
    pub value: UniformValue,
}

/// The effect materials (`compileEffectShader`): one per key for the session, every node's, with
/// their uniforms as the last node to touch them left them. Each value is kept as WebGL will take
/// it, by the declared type: a float through `Number`, an int through ToInt32, a vector's
/// components through `Number`. A sampler keeps what was set (`Some`, which binds as the blank
/// texture unless it's a texture) or the blank texture it started with (`None`): the two differ in
/// the size a render falls back to.
#[derive(Debug, Default)]
pub struct Effects {
    keys: HashMap<String, Shader>,
    materials: HashMap<Shader, Vec<EffectUniform>>,
}

impl Effects {
    pub fn get(&self, key: &str) -> Option<Shader> {
        self.keys.get(key).copied()
    }

    /// The uniforms `compileEffectShader` makes for `code`: each `uniform <type> <name>;` (the
    /// regular expression `/uniform\s+(\w+)\s+(\w+)\s*;/g`) of a float, int, vecN or sampler2D,
    /// zeroed. A name declared again keeps its place and takes the new type.
    pub fn parse(code: &str) -> Vec<EffectUniform> {
        let word = |s: &str| s.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).unwrap_or(s.len());
        let space = |s: &str| s.len() - s.trim_start_matches(latch_value::number::is_js_space).len();
        let mut out: Vec<EffectUniform> = Vec::new();
        let mut at = 0;
        while let Some(i) = code[at..].find("uniform") {
            let start = at + i + "uniform".len();
            at += i + 1;
            let mut rest = &code[start..];
            let s1 = space(rest);
            if s1 == 0 {
                continue;
            }
            rest = &rest[s1..];
            let t = word(rest);
            let ty = &rest[..t];
            rest = &rest[t..];
            let s2 = space(rest);
            if t == 0 || s2 == 0 {
                continue;
            }
            rest = &rest[s2..];
            let n = word(rest);
            let name = &rest[..n];
            rest = &rest[n..];
            rest = &rest[space(rest)..];
            if n == 0 || !rest.starts_with(';') {
                continue;
            }
            at = code.len() - rest.len() + 1;
            let value = match ty {
                "sampler2D" => UniformValue::Texture(None),
                "float" | "int" => UniformValue::Num(0.0),
                "vec2" => UniformValue::Nums(vec![0.0; 2]),
                "vec3" => UniformValue::Nums(vec![0.0; 3]),
                "vec4" => UniformValue::Nums(vec![0.0; 4]),
                _ => continue,
            };
            let u = EffectUniform { name: name.to_owned(), ty: ty.to_owned(), value };
            match out.iter_mut().find(|x| x.name == name) {
                Some(x) => *x = u,
                None => out.push(u),
            }
        }
        out
    }

    pub fn insert(&mut self, key: &str, shader: Shader, uniforms: Vec<EffectUniform>) {
        self.keys.insert(key.to_owned(), shader);
        self.materials.insert(shader, uniforms);
    }

    /// An effect material's uniforms, in the order the source declares them; `None` for a shader
    /// that isn't one.
    pub fn uniforms(&self, shader: Shader) -> Option<&[EffectUniform]> {
        self.materials.get(&shader).map(Vec::as_slice)
    }

    /// [`Gfx::set_uniform`].
    pub fn set(&mut self, shader: Shader, name: &str, v: &[Value]) -> Result<(), String> {
        use latch_value::number::{to_int32, to_number};
        let u = self
            .materials
            .get_mut(&shader)
            .and_then(|m| m.iter_mut().find(|u| u.name == name))
            .ok_or_else(|| "Cannot set properties of undefined (setting 'value')".to_owned())?;
        u.value = match (u.ty.as_str(), v) {
            ("sampler2D", [t]) => UniformValue::Texture(Some(t.clone())),
            ("float", [x]) => UniformValue::Num(to_number(x)),
            ("int", [x]) => UniformValue::Num(f64::from(to_int32(to_number(x)))),
            (ty, xs) if ty.starts_with("vec") => {
                let n = ty[3..].parse::<usize>().unwrap_or(0);
                UniformValue::Nums((0..n).map(|i| xs.get(i).map_or(f64::NAN, to_number)).collect())
            }
            (ty, _) => return Err(format!("a {ty} uniform set with {} values", v.len())),
        };
        Ok(())
    }

    /// What `render` sets on a material that declares them: the time, `iFrame`, the size, the
    /// pointer, and every `iChannel` back to the blank texture.
    pub fn set_builtins(&mut self, shader: Shader, time: f64, frame: f64, w: f64, h: f64, mouse: [f64; 4]) {
        let Some(m) = self.materials.get_mut(&shader) else { return };
        for u in m.iter_mut() {
            u.value = match (u.name.as_str(), &u.value) {
                ("iTime" | "u_time", UniformValue::Num(_)) => UniformValue::Num(time),
                ("iFrame" | "u_frame", UniformValue::Num(_)) => UniformValue::Num(if u.ty == "int" {
                    f64::from(latch_value::number::to_int32(frame))
                } else {
                    frame
                }),
                ("iResolution" | "u_resolution", UniformValue::Nums(c)) if c.len() >= 2 => {
                    let mut c = c.clone();
                    c[0] = w;
                    c[1] = h;
                    UniformValue::Nums(c)
                }
                ("iMouse" | "u_mouse", UniformValue::Nums(c)) if c.len() == 4 => UniformValue::Nums(mouse.to_vec()),
                ("iChannel0" | "iChannel1" | "iChannel2" | "iChannel3", UniformValue::Texture(_)) => {
                    UniformValue::Texture(None)
                }
                _ => continue,
            };
        }
    }

    /// The size of the material's `u_texture`, as `render` reads it: the blank texture's 1×1, a
    /// texture's own, or none (no `u_texture`, or something other than a texture in it).
    pub fn u_texture_size(&self, shader: Shader, size: impl Fn(&Value) -> Option<(f64, f64)>) -> Option<(f64, f64)> {
        match &self.uniforms(shader)?.iter().find(|u| u.name == "u_texture")?.value {
            UniformValue::Texture(None) => Some((1.0, 1.0)),
            UniformValue::Texture(Some(t)) => size(t),
            _ => None,
        }
    }
}

/// `shaderCacheKeyOwned(key, validNodeIds)`: `key` is a live node's id, or starts with one and `_`
/// (a node's own passes, `${id}_p0`). Asked of `valid` for each prefix ending before a `_`.
pub fn render_id_owned(key: &str, valid: &dyn Fn(&str) -> bool) -> bool {
    valid(key) || key.match_indices('_').any(|(i, _)| valid(&key[..i]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_target_per_id_and_size_and_a_resize_frees_the_old_one() {
        let mut t = Targets::default();
        assert_eq!(t.target("a", 4.0, 4.0), (texture("a/1"), true));
        assert_eq!(t.target("a", 4.0, 4.0), (texture("a/1"), false));
        assert_eq!(t.target("a", 8.0, 4.0), (texture("a/2"), true));
        // Back to the first size: a third target, not the first.
        assert_eq!(t.target("a", 4.0, 4.0), (texture("a/3"), true));
        assert_eq!(t.size(&texture("a/2")), Some((8.0, 4.0)), "a freed texture keeps its size");
        t.target("a_p0", 2.0, 2.0);
        t.target("b", 1.0, 1.0);
        assert_eq!(t.gc(&|id| id == "b"), ["a", "a_p0"]);
        assert!(!t.target("b", 1.0, 1.0).1, "b kept its target");
    }

    #[test]
    fn a_delete_frees_by_prefix_at_any_size() {
        let mut t = Targets::default();
        t.target("n_r1", 4.0, 4.0);
        t.target("n_r10", 4.0, 4.0);
        t.target("n_r1_x", 2.0, 2.0);
        t.delete("n_r1");
        // `n_r1_4_4` and `n_r1_x_2_2` start `n_r1_`; `n_r10_4_4` doesn't.
        assert!(!t.holds("n_r1/1") && !t.holds("n_r1_x/1") && t.holds("n_r10/1"));
        assert_eq!(t.size(&texture("n_r1/1")), Some((4.0, 4.0)), "a freed texture keeps its size");
        // A slot made again is a new target, the count carried on.
        assert_eq!(t.target("n_r1", 4.0, 4.0), (texture("n_r1/2"), true));
    }

    #[test]
    fn freed_textures_keep_their_sizes_for_a_while() {
        let mut t = Targets::default();
        for w in 1..=FREED_SIZES + 3 {
            t.target("g", w as f64, 1.0);
        }
        assert_eq!(t.sizes.len(), FREED_SIZES + 1, "the live one and the last {FREED_SIZES} freed");
        assert_eq!(t.size(&texture("g/2")), None, "the oldest freed are forgotten");
        assert_eq!(t.size(&texture("g/3")), Some((3.0, 1.0)));
        t.gc(&|_| false);
        assert_eq!(t.size(&texture(&format!("g/{}", FREED_SIZES + 3))), Some(((FREED_SIZES + 3) as f64, 1.0)));
        assert_eq!(t.sizes.len(), FREED_SIZES);
    }

    #[test]
    fn a_canvas_texture_counts_its_uploads_and_is_no_render_target() {
        let mut t = Targets::default();
        let c = t.canvas("n1", 8.0, 4.0);
        assert_eq!(t.version(&c), 1.0);
        t.canvas_resized(&c, 16.0, 4.0);
        t.canvas_resized(&c, 16.0, 4.0);
        assert_eq!((t.version(&c), t.size(&c)), (3.0, Some((16.0, 4.0))));
        t.canvas_freed(&c);
        t.canvas_resized(&c, 1.0, 1.0);
        assert_eq!(t.version(&c), 3.0);
        assert!(!t.is_render_target(&c));
        let (r, _) = t.target("fx", 64.0, 64.0);
        assert_eq!(t.version(&r), 0.0);
        assert!(t.is_render_target(&r));
        assert!(!t.is_render_target(&Value::from("texture#fx/1")));
    }

    #[test]
    fn a_size_not_given_is_u_textures() {
        assert_eq!(render_size(Some(3.0), Some(4.0), Some((9.0, 9.0))), (3.0, 4.0));
        assert_eq!(render_size(None, Some(4.0), Some((9.0, 8.0))), (9.0, 4.0));
        assert_eq!(render_size(None, None, Some((0.0, 8.0))), (512.0, 512.0), "a side of 0 is no size");
        assert_eq!(render_size(None, None, None), (512.0, 512.0));
    }

    #[test]
    fn effect_uniforms_parse_as_the_regular_expression_reads_them() {
        let u = Effects::parse(
            "uniform sampler2D u_t;\nuniform  vec2 u_r ;\nuniform bool u_b;\nuniform float u_a[2];\nmyuniform int u_i;uniform float u_t;\nuniform\u{feff}vec3 u_c;",
        );
        let names: Vec<(&str, &str)> = u.iter().map(|u| (u.name.as_str(), u.ty.as_str())).collect();
        // A bool makes no uniform, an array doesn't match, `myuniform` does (no word boundary), a
        // second u_t keeps the first's place, and U+FEFF is whitespace to a JavaScript `\s`.
        assert_eq!(names, [("u_t", "float"), ("u_r", "vec2"), ("u_i", "int"), ("u_c", "vec3")]);
    }

    #[test]
    fn a_set_value_is_what_webgl_takes() {
        let mut e = Effects::default();
        let s = Shader(7);
        e.insert("_k", s, Effects::parse("uniform float f; uniform int i; uniform vec2 v; uniform sampler2D t;"));
        e.set(s, "f", &[Value::Str("0.5".into())]).unwrap();
        e.set(s, "i", &[Value::Num(-2.7)]).unwrap();
        e.set(s, "v", &[Value::Num(1.0), Value::Null]).unwrap();
        e.set(s, "t", &[Value::Num(3.0)]).unwrap();
        let vals: Vec<&UniformValue> = e.uniforms(s).unwrap().iter().map(|u| &u.value).collect();
        assert_eq!(
            vals,
            [
                &UniformValue::Num(0.5),
                &UniformValue::Num(-2.0),
                &UniformValue::Nums(vec![1.0, 0.0]),
                &UniformValue::Texture(Some(Value::Num(3.0)))
            ]
        );
        assert!(e.set(s, "nope", &[Value::Num(1.0)]).unwrap_err().starts_with("Cannot set properties of undefined"));
        assert_eq!(e.get("_k"), Some(s));
    }

    #[test]
    fn a_pass_belongs_to_its_node() {
        let valid = |id: &str| id == "n_1";
        assert!(render_id_owned("n_1", &valid));
        assert!(render_id_owned("n_1_p0", &valid));
        assert!(!render_id_owned("n", &valid));
        assert!(!render_id_owned("n_10_p0", &valid));
    }
}
