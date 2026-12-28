//! OBJ, FBX and USD models for a host without a page ([`QuickJsModels`]): three.js's own loaders,
//! as the app has them, bundled into `model_files.js` and run in QuickJS, one runtime per file. The
//! model that comes out is described as the 3D store takes it (`model_files.entry.js`), so it's
//! the one the app makes; its pictures are left for the host to load, as an `<img>` does.
//!
//! The runtime gets what the loaders take from a page (`model_files.page.js`): `TextDecoder`'s
//! UTF-8 is the host's, and `Math` is as V8 computes it, so vertices and rotations are the page's
//! to the bit. Slow beside V8 on a big file: a live host reads on a thread, off the frame.
//!
//! What differs: a file so broken that its loader trips over a missing field fails with QuickJS's
//! words for it, not V8's.

use std::time::Duration;

use latch_core::model_file::{ModelFile, ModelFormat, ModelPicture, ModelReader, PictureFrom};
use latch_core::three::{describe, f32_numbers};
use latch_value::{Blob, Map, Value};
use rquickjs::{ArrayBuffer, Ctx as Js, Function, Object, TypedArray};

use crate::js::{bridge, from_js, message, runtime, to_js};
use crate::limit::Limit;
use crate::quickjs::code::math;

/// A file's heap: a scanned model's arrays are lists of numbers while its loader reads it.
const MEMORY_LIMIT: usize = 2 << 30;
/// How long a file may take, for one its loader never finishes.
const TIME_LIMIT: Duration = Duration::from_secs(600);

const BUNDLE: &str = include_str!("model_files.js");

/// The model reader a live host is given.
#[derive(Debug, Default, Clone, Copy)]
pub struct QuickJsModels;

impl ModelReader for QuickJsModels {
    fn read(&self, format: ModelFormat, file: &[u8], path: &str) -> Result<ModelFile, String> {
        let (runtime, context) = runtime(MEMORY_LIMIT).map_err(|e| e.to_string())?;
        let limit = Limit::of(&runtime);
        context.with(|js| {
            limit.within(TIME_LIMIT, || read(&js, format, file, path)).map_err(|e| match e {
                rquickjs::Error::Exception => {
                    let thrown = js.catch();
                    if limit.passed() { "the file took too long to read".into() } else { message(&thrown) }
                }
                e => e.to_string(),
            })
        })
    }
}

fn read(js: &Js<'_>, format: ModelFormat, file: &[u8], path: &str) -> rquickjs::Result<ModelFile> {
    let host = Object::new(js.clone())?;
    host.set("utf8", Function::new(js.clone(), utf8)?)?;
    js.globals().set("__latchModelHost", host)?;
    let own: Object = js.globals().get("Math")?;
    for entry in math(js)?.props::<String, rquickjs::Value>() {
        let (name, f) = entry?;
        own.set(name, f)?;
    }
    js.eval::<(), _>(BUNDLE)?;
    let bridge = bridge(js)?;
    // FileLoader hands an OBJ over as text, and the others as bytes.
    let file = match format {
        ModelFormat::Obj => rquickjs::String::from_str(js.clone(), &text(file))?.into_value(),
        ModelFormat::Fbx | ModelFormat::Usd => ArrayBuffer::new_copy(js.clone(), file)?.into_value(),
    };
    let fields = to_js(js, &bridge, &describe::fields())?;
    let files: Object = js.globals().get("__latchModelFiles")?;
    let out: Object = files.get::<_, Function>("read")?.call((format.id(), file, path, fields))?;
    Ok(ModelFile {
        scene: described(&bridge, out.get("scene")?)?,
        aims: out.get::<_, Vec<Vec<u32>>>("aims")?.iter().map(|pair| (pair[0], pair[1])).collect(),
        blobs: out.get::<_, Vec<Object>>("blobs")?.iter().map(blob).collect::<rquickjs::Result<_>>()?,
        pictures: out
            .get::<_, Vec<Object>>("pictures")?
            .iter()
            .map(|p| picture(&bridge, p))
            .collect::<rquickjs::Result<_>>()?,
        waits: out.get("waits")?,
    })
}

/// `TextDecoder.decode` and a response's `text()`: UTF-8, its byte order mark dropped.
fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)).into_owned()
}

fn utf8(bytes: TypedArray<'_, u8>) -> String {
    // SAFETY: read at once, on the thread the runtime is on, which nothing else runs in meanwhile.
    text(unsafe { bytes.as_slice() })
}

/// A picture inside the file, as the Blob its loader made of it.
fn blob(b: &Object<'_>) -> rquickjs::Result<Value> {
    let bytes: TypedArray<u8> = b.get("bytes")?;
    // SAFETY: as in `utf8`.
    let bytes = unsafe { bytes.as_slice() }.to_vec();
    Ok(Value::Blob(std::sync::Arc::new(Blob { mime: b.get("type")?, bytes })))
}

fn picture<'js>(bridge: &Object<'js>, p: &Object<'js>) -> rquickjs::Result<ModelPicture> {
    let url: String = p.get("url")?;
    let mut textures = Vec::new();
    for pair in p.get::<_, Vec<rquickjs::Array>>("textures")? {
        let id: u32 = pair.get(0)?;
        let Value::Object(props) = described(bridge, pair.get(1)?)? else { continue };
        let mut props = Map::clone(&props);
        props.insert("id".into(), Value::Num(f64::from(id)));
        textures.push((id, Value::object(props)));
    }
    Ok(ModelPicture {
        // (model_files.page.js numbers the file's own.)
        from: match url.strip_prefix("blob:").and_then(|n| n.parse().ok()) {
            Some(n) => PictureFrom::Blob(n),
            None => PictureFrom::Url(url),
        },
        cross_origin: p.get("crossOrigin")?,
        textures,
    })
}

/// How a marked array crosses (`model_files.entry.js`).
#[derive(Clone, Copy)]
enum Marked {
    /// As a description writes its numbers.
    Numbers,
    /// Whole, as floats.
    Floats,
    /// Whole, as numbers.
    List,
}

/// A description out of the runtime: data as data, the marked arrays as they're marked, and
/// anything else (what a file's `userData` holds) by its class's name.
fn described<'js>(bridge: &Object<'js>, v: rquickjs::Value<'js>) -> rquickjs::Result<Value> {
    if let Some(a) = v.as_array() {
        return Ok(Value::array(a.iter().map(|x| described(bridge, x?)).collect::<rquickjs::Result<_>>()?));
    }
    let Some(o) = v.as_object().filter(|_| !v.is_function()) else { return from_js(bridge, v) };
    let kind: String = bridge.get::<_, Function>("kind")?.call((v.clone(),))?;
    if kind != "plain" {
        return from_js(bridge, v);
    }
    for (mark, how) in [("$numbers", Marked::Numbers), ("$floats", Marked::Floats), ("$list", Marked::List)] {
        if let Some(a) = o.get::<_, Option<Object>>(mark)?
            && let Some(a) = array(&a, how)
        {
            return Ok(a);
        }
    }
    let mut out = Map::new();
    for entry in o.props::<String, rquickjs::Value>() {
        let (k, x) = entry?;
        out.insert(k, described(bridge, x)?);
    }
    Ok(Value::object(out))
}

/// A typed array, crossed as `how` says. `None` for an object that isn't one.
fn array(a: &Object<'_>, how: Marked) -> Option<Value> {
    if let Some(floats) = a.as_typed_array::<f32>() {
        // SAFETY: as in `utf8`.
        let floats = unsafe { floats.as_slice() };
        return Some(match how {
            Marked::Numbers => f32_numbers(floats),
            Marked::Floats => Value::f32s(floats.to_vec()),
            Marked::List => list(floats.iter().map(|x| f64::from(*x))),
        });
    }
    macro_rules! whole {
        ($($t:ty),*) => {$(
            if let Some(ints) = a.as_typed_array::<$t>() {
                // SAFETY: as in `utf8`.
                let (ints, bytes) = unsafe { (ints.as_slice(), ints.as_bytes()?) };
                return Some(match how {
                    Marked::Numbers => describe::whole_numbers(ints.iter().map(|x| f64::from(*x)), bytes),
                    Marked::Floats => Value::f32s(ints.iter().map(|x| *x as f32).collect()),
                    Marked::List => list(ints.iter().map(|x| f64::from(*x))),
                });
            }
        )*};
    }
    whole!(u16, u32, u8, i8, i16, i32);
    None
}

fn list(numbers: impl Iterator<Item = f64>) -> Value {
    Value::array(numbers.map(Value::Num).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_core::three::Three;
    use latch_core::three::describe::Ids;

    /// `file`'s model in a store, and its root.
    fn load(format: ModelFormat, file: &[u8]) -> (Three, u32) {
        let file = QuickJsModels.read(format, file, "./").expect("a model");
        let mut three = Three::default();
        let root = three.load(&file.scene, &mut Ids::default()).expect("its scene");
        (three, root)
    }

    #[test]
    fn an_obj_is_a_group_of_its_meshes() {
        let (three, root) = load(ModelFormat::Obj, b"\xef\xbb\xbfo Tri\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
        let root = three.get(root).unwrap();
        assert_eq!((root.kind.as_str(), root.children.len()), ("Group", 1));
        let mesh = three.get(root.children[0]).unwrap();
        assert_eq!(mesh.get("name"), &Value::Str("Tri".into()));
        assert_eq!(mesh.get("castShadow"), &Value::Bool(true));
    }

    #[test]
    fn a_file_its_loader_refuses_fails_in_its_words() {
        let e = QuickJsModels.read(ModelFormat::Fbx, b"Kaydara? no", "./").unwrap_err();
        assert_eq!(e, "THREE.FBXLoader: Unknown format.");
    }
}
