//! The page's shader renderer and 2D canvases (`host/gfx.ts`).

use super::js::{Faults, message, pair};
use super::three::{PageThree, ThreeHost};
use crate::bridge::{to_js, to_value};
use js_sys::{Array, Object, Reflect, Uint8Array};
use latch_core::canvas::{CanvasId, ImageData, Op};
use latch_core::gfx::{EffectCanvases, Gfx, Reader, Shader, ThreeDraw, ThreeEnv, Uniform, UniformDef, UniformValue};
use latch_core::net::{Camera, Picture};
use latch_value::Value;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type GfxHost;

    #[wasm_bindgen(method, js_name = setTime)]
    fn set_time(this: &GfxHost, t: f64);
    #[wasm_bindgen(method)]
    fn compile(this: &GfxHost, code: &str, vertex: Option<&str>, shadertoy: bool, defs: Array) -> JsValue;
    #[wasm_bindgen(method)]
    fn effect(this: &GfxHost, key: &str, code: &str) -> JsValue;
    #[wasm_bindgen(method, catch, js_name = setUniform)]
    fn set_uniform(this: &GfxHost, shader: f64, name: &str, v: Array) -> Result<(), JsValue>;
    #[wasm_bindgen(method, catch)]
    fn render(
        this: &GfxHost,
        shader: f64,
        uniforms: Array,
        id: &str,
        w: Option<f64>,
        h: Option<f64>,
    ) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method)]
    fn free(this: &GfxHost, shader: f64);
    #[wasm_bindgen(method, js_name = gcRenderTargets)]
    fn gc_render_targets(this: &GfxHost, owned: &dyn Fn(String) -> bool);
    #[wasm_bindgen(method, js_name = deleteRenderTarget)]
    fn delete_render_target(this: &GfxHost, id: &str);
    #[wasm_bindgen(method, js_name = renderTarget)]
    fn render_target(this: &GfxHost, id: &str, w: f64, h: f64) -> JsValue;
    #[wasm_bindgen(method)]
    fn reader(this: &GfxHost, w: u32, h: u32) -> f64;
    #[wasm_bindgen(method, js_name = readerRead)]
    fn reader_read(this: &GfxHost, reader: f64, target: &JsValue);
    #[wasm_bindgen(method, js_name = readerPoll)]
    fn reader_poll(this: &GfxHost, reader: f64) -> Option<Uint8Array>;
    #[wasm_bindgen(method, js_name = readerFree)]
    fn reader_free(this: &GfxHost, reader: f64);

    #[wasm_bindgen(method, js_name = textureSize)]
    fn texture_size(this: &GfxHost, texture: &JsValue) -> JsValue;
    #[wasm_bindgen(method, js_name = textureVideo)]
    fn texture_video(this: &GfxHost, texture: &JsValue) -> JsValue;
    #[wasm_bindgen(method, js_name = textureVersion)]
    fn texture_version(this: &GfxHost, texture: &JsValue) -> f64;
    #[wasm_bindgen(method, js_name = isRenderTarget)]
    fn is_render_target(this: &GfxHost, texture: &JsValue) -> bool;
    #[wasm_bindgen(method, catch, js_name = texturePixels)]
    fn texture_pixels(this: &GfxHost, texture: &JsValue) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = textureData)]
    fn texture_data(this: &GfxHost, texture: &JsValue, w: f64, h: f64) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = dataTexture)]
    fn data_texture(this: &GfxHost, owner: &str, w: u32, h: u32, rgba: Uint8Array) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch)]
    fn upload(this: &GfxHost, owner: &str, texture: &JsValue, source: &JsValue) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, js_name = disposeTexture)]
    fn dispose_texture(this: &GfxHost, texture: &JsValue);

    #[wasm_bindgen(method, js_name = canvasElement)]
    fn canvas_element(this: &GfxHost, canvas: f64) -> JsValue;
    #[wasm_bindgen(method, js_name = canvasReplace)]
    fn canvas_replace(this: &GfxHost, canvas: f64, element: &JsValue);
    #[wasm_bindgen(method, js_name = canvasNew)]
    fn canvas_new(this: &GfxHost, owner: &str) -> f64;
    #[wasm_bindgen(method, catch, js_name = canvasNewSized)]
    fn canvas_new_sized(this: &GfxHost, owner: &str, w: f64, h: f64) -> Result<f64, JsValue>;
    #[wasm_bindgen(method, js_name = canvasNamed)]
    fn canvas_named(this: &GfxHost, key: &str, w: Option<f64>, h: Option<f64>) -> f64;
    #[wasm_bindgen(method, catch, js_name = canvasDraw)]
    fn canvas_draw(this: &GfxHost, canvas: f64, calls: Array) -> Result<(), JsValue>;
    #[wasm_bindgen(method, js_name = canvasMeasure)]
    fn canvas_measure(this: &GfxHost, canvas: f64, text: &str) -> f64;
    #[wasm_bindgen(method, catch, js_name = canvasPublish)]
    fn canvas_publish(this: &GfxHost, canvas: f64) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = canvasRepublish)]
    fn canvas_republish(this: &GfxHost, canvas: f64) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, js_name = canvasFree)]
    fn canvas_free(this: &GfxHost, canvas: f64);
    #[wasm_bindgen(method, catch, js_name = canvasRead)]
    fn canvas_read(this: &GfxHost, canvas: f64, x: f64, y: f64, w: f64, h: f64) -> Result<JsValue, JsValue>;
    #[wasm_bindgen(method, catch, js_name = canvasUrl)]
    fn canvas_url(this: &GfxHost, canvas: f64, kind: &str, quality: Option<f64>) -> Result<Option<String>, JsValue>;
}

pub struct PageGfx {
    host: GfxHost,
    effect_canvases: EffectCanvases,
    pub three: PageThree,
    faults: Faults,
}

fn texture(js: JsValue) -> Option<Value> {
    js.is_object().then(|| to_value(&js))
}

/// A shader's number, or why it didn't compile.
fn compiled(js: &JsValue) -> Result<Shader, String> {
    match js.as_f64() {
        Some(n) => Ok(Shader(n as u64)),
        None => Err(js.as_string().unwrap_or_default()),
    }
}

/// `[name, type, value]`.
fn uniform(u: &Uniform) -> JsValue {
    let value = match &u.value {
        UniformValue::Num(n) => JsValue::from_f64(*n),
        UniformValue::Bool(b) => JsValue::from_bool(*b),
        UniformValue::Nums(v) => v.iter().map(|n| JsValue::from_f64(*n)).collect::<Array>().into(),
        UniformValue::Texture(t) => t.as_ref().map_or(JsValue::NULL, to_js),
    };
    Array::of3(&JsValue::from_str(&u.name), &JsValue::from_str(u.ty), &value).into()
}

/// A drawing call as the page makes it: `[name, ...args]`.
fn call(op: &Op) -> JsValue {
    if let Op::PutImageData(image, x, y) = op {
        // Its pixels, where the log form ([`Op::to_value`]) has only their hash.
        let pixels = Object::new();
        for (k, v) in [
            ("width", JsValue::from(image.width)),
            ("height", JsValue::from(image.height)),
            ("rgba", Uint8Array::from(&*image.rgba).into()),
        ] {
            let _ = Reflect::set(&pixels, &JsValue::from_str(k), &v);
        }
        return Array::of4(&"putImageData".into(), &pixels, &JsValue::from_f64(*x), &JsValue::from_f64(*y)).into();
    }
    // Made here, not through the bridge: a call is given once, and nothing refers to it again.
    match op.to_value() {
        Value::Array(a) => a.iter().map(to_js).collect::<Array>().into(),
        v => to_js(&v),
    }
}

impl PageGfx {
    /// The canvas itself; null once it's freed.
    pub fn replace(&self, canvas: CanvasId, element: &JsValue) {
        self.host.canvas_replace(canvas.0 as f64, element);
    }

    pub fn element(&self, canvas: CanvasId) -> JsValue {
        self.host.canvas_element(canvas.0 as f64)
    }

    pub fn new(host: GfxHost, three: ThreeHost) -> PageGfx {
        PageGfx {
            host,
            effect_canvases: EffectCanvases::new(),
            three: PageThree::new(three),
            faults: Faults::default(),
        }
    }

    pub fn fault(&mut self) -> Option<String> {
        self.faults.take().or_else(|| self.three.faults.take())
    }

    /// The texture a call answered with.
    fn shown(&mut self, made: Result<JsValue, JsValue>) -> Option<Value> {
        self.faults.answer(made).and_then(texture)
    }

    /// The `ImageData` a call answered with.
    fn pixels(&mut self, read: Result<JsValue, JsValue>) -> Option<ImageData> {
        self.faults.answer(read).filter(JsValue::is_object).map(|image| super::image_data(&image))
    }
}

impl Gfx for PageGfx {
    fn set_time(&mut self, t: f64) {
        self.host.set_time(t);
    }

    fn compile_shader(
        &mut self,
        code: &str,
        vertex: Option<&str>,
        shadertoy: bool,
        defs: &[UniformDef],
    ) -> Result<Shader, String> {
        let defs = defs
            .iter()
            .map(|d| {
                let count = d.count.map_or(JsValue::UNDEFINED, JsValue::from_f64);
                Array::of4(&JsValue::from_str(&d.name), &JsValue::from_str(&d.ty), &to_js(&d.default), &count)
            })
            .collect();
        compiled(&self.host.compile(code, vertex, shadertoy, defs))
    }

    fn render(
        &mut self,
        shader: Shader,
        uniforms: &[Uniform],
        id: &str,
        width: Option<f64>,
        height: Option<f64>,
    ) -> Option<Value> {
        let drawn = self.host.render(shader.0 as f64, uniforms.iter().map(uniform).collect(), id, width, height);
        self.shown(drawn)
    }

    fn texture_size(&self, v: &Value) -> Option<(f64, f64)> {
        pair(&self.host.texture_size(&to_js(v)))
    }

    fn texture_video(&self, v: &Value) -> Option<Value> {
        texture(self.host.texture_video(&to_js(v)))
    }

    fn effect_canvases(&mut self) -> Option<&mut EffectCanvases> {
        Some(&mut self.effect_canvases)
    }

    fn gc_render_targets(&mut self, owned: &dyn Fn(&str) -> bool) {
        self.host.gc_render_targets(&|id: String| owned(&id));
    }

    fn delete_render_target(&mut self, id: &str) {
        self.host.delete_render_target(id);
    }

    fn render_target(&self, id: &str, width: f64, height: f64) -> Option<Value> {
        texture(self.host.render_target(id, width, height))
    }

    fn reader(&mut self, width: u32, height: u32) -> Reader {
        Reader(self.host.reader(width, height) as u64)
    }

    fn reader_read(&mut self, reader: Reader, target: &Value) {
        self.host.reader_read(reader.0 as f64, &to_js(target));
    }

    fn reader_poll(&mut self, reader: Reader) -> Option<Vec<u8>> {
        self.host.reader_poll(reader.0 as f64).map(|b| b.to_vec())
    }

    fn reader_free(&mut self, reader: Reader) {
        self.host.reader_free(reader.0 as f64);
    }

    fn free(&mut self, shader: Shader) {
        self.host.free(shader.0 as f64);
    }

    fn effect(&mut self, key: &str, code: &str) -> Result<Shader, String> {
        compiled(&self.host.effect(key, code))
    }

    fn set_uniform(&mut self, shader: Shader, name: &str, v: &[Value]) -> Result<(), String> {
        self.host.set_uniform(shader.0 as f64, name, v.iter().map(to_js).collect()).map_err(|e| message(&e))
    }

    fn canvas_new(&mut self, owner: &str) -> Option<CanvasId> {
        Some(CanvasId(self.host.canvas_new(owner) as u64))
    }

    fn canvas_new_sized(&mut self, owner: &str, width: f64, height: f64) -> Option<CanvasId> {
        let made = self.host.canvas_new_sized(owner, width, height);
        self.faults.answer(made).map(|n| CanvasId(n as u64))
    }

    fn canvas_module(&mut self, key: &str, width: f64, height: f64) -> Option<CanvasId> {
        Some(CanvasId(self.host.canvas_named(key, Some(width), Some(height)) as u64))
    }

    fn canvas_shared(&mut self, key: &str) -> Option<CanvasId> {
        Some(CanvasId(self.host.canvas_named(key, None, None) as u64))
    }

    fn canvas_draw(&mut self, canvas: CanvasId, ops: &[Op]) {
        let drawn = self.host.canvas_draw(canvas.0 as f64, ops.iter().map(call).collect());
        self.faults.answer(drawn);
    }

    fn canvas_measure(&mut self, canvas: CanvasId, text: &str) -> f64 {
        self.host.canvas_measure(canvas.0 as f64, text)
    }

    fn canvas_publish(&mut self, canvas: CanvasId, _width: u32, _height: u32) -> Option<Value> {
        let shown = self.host.canvas_publish(canvas.0 as f64);
        self.shown(shown)
    }

    fn canvas_republish(&mut self, canvas: CanvasId, _width: u32, _height: u32) -> Option<Value> {
        let shown = self.host.canvas_republish(canvas.0 as f64);
        self.shown(shown)
    }

    fn canvas_free(&mut self, canvas: CanvasId) {
        self.host.canvas_free(canvas.0 as f64);
    }

    fn data_texture(&mut self, owner: &str, width: u32, height: u32, rgba: &[u8]) -> Option<Value> {
        let made = self.host.data_texture(owner, width, height, Uint8Array::from(rgba));
        self.shown(made)
    }

    fn data_texture_free(&mut self, texture: &Value) {
        self.host.dispose_texture(&to_js(texture));
    }

    fn video_texture(&mut self, owner: &str, was: Option<&Value>, camera: &Camera) -> Option<Value> {
        let was = was.map_or(JsValue::NULL, to_js);
        let made = self.host.upload(owner, &was, &to_js(&camera.video()));
        self.shown(made)
    }

    fn video_texture_free(&mut self, texture: &Value) {
        self.host.dispose_texture(&to_js(texture));
    }

    fn image_texture(&mut self, owner: &str, picture: &Picture) -> Option<Value> {
        let image = Value::Opaque(format!("handle:image#{}", picture.n));
        let made = self.host.upload(owner, &JsValue::NULL, &to_js(&image));
        self.shown(made)
    }

    fn image_texture_free(&mut self, texture: &Value) {
        self.host.dispose_texture(&to_js(texture));
    }

    /// A refused read has nothing to ask the page for: the node has the message already.
    fn canvas_read(&mut self, canvas: CanvasId, rect: Result<[i64; 4], &str>) -> Option<ImageData> {
        let [x, y, w, h] = rect.ok()?.map(|n| n as f64);
        let image = self.host.canvas_read(canvas.0 as f64, x, y, w, h);
        self.pixels(image)
    }

    fn image_data(&mut self, id: u64) -> Option<ImageData> {
        let image = to_js(&Value::Opaque(format!("handle:image-data#{id}")));
        image.is_object().then(|| super::image_data(&image))
    }

    fn texture_pixels(&mut self, texture: &Value, _w: u32, _h: u32) -> Option<ImageData> {
        let image = self.host.texture_pixels(&to_js(texture));
        self.pixels(image)
    }

    fn texture_data(&mut self, texture: &Value, width: f64, height: f64) -> Option<Value> {
        let image = self.host.texture_data(&to_js(texture), width, height);
        self.faults.answer(image).map(|image| to_value(&image))
    }

    fn canvas_data_url(&mut self, canvas: CanvasId, _width: u32, _height: u32) -> Option<String> {
        let url = self.host.canvas_url(canvas.0 as f64, "image/png", None);
        self.faults.answer(url).flatten()
    }

    fn canvas_jpeg_url(&mut self, canvas: CanvasId, _width: u32, _height: u32, quality: f64) -> Option<String> {
        let url = self.host.canvas_url(canvas.0 as f64, "image/jpeg", Some(quality));
        self.faults.answer(url).flatten()
    }

    fn texture_version(&self, v: &Value) -> f64 {
        self.host.texture_version(&to_js(v))
    }

    fn is_render_target(&self, v: &Value) -> bool {
        self.host.is_render_target(&to_js(v))
    }

    fn three_render(&mut self, draw: &ThreeDraw<'_>) -> Option<(Value, Option<Value>)> {
        self.three.render(draw)
    }

    fn three_end(&mut self, owner: &str) {
        self.three.end(owner);
    }

    fn three_xr(&mut self, owner: &str) -> String {
        self.three.xr(owner)
    }

    fn three_environment(&mut self, env: &ThreeEnv) -> u64 {
        self.three.environment(env)
    }

    fn three_environment_free(&mut self, env: u64) {
        self.three.environment_free(env);
    }

    fn three_hdr_load(&mut self, url: &str) -> u64 {
        self.three.picture_load(url)
    }

    fn three_hdr_loaded(&mut self, load: u64) -> Option<Result<[f64; 2], String>> {
        self.three.picture_loaded(load)
    }

    fn three_hdr_free(&mut self, load: u64) {
        self.three.picture_free(load);
    }

    fn three_hdr_forget(&mut self, load: u64) {
        self.three.picture_free(load);
    }
}
