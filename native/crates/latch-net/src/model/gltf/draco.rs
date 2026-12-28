//! `GLTFDracoMeshCompressionExtension`: meshes packed with Draco (`KHR_draco_mesh_compression`),
//! unpacked by the decoder the app's loader runs ([`latch_draco`]).
//!
//! Unpacking takes time, so a load has it done off the frame once its buffers are here
//! ([`Doc::packed`], [`Packed::unpack`], [`Doc::unpacked`]). What wasn't is unpacked as it's met.

use super::geometry::{attributes_key, three_name};
use super::typed::{Attr, Comp, Data, Geometry, Interleaved, Typed};
use super::{Doc, Parser, def, field, index, key_part, list, obj};
use latch_draco::{Failure, Kind, Mesh};
use latch_value::{Map, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

pub(super) const NAME: &str = "KHR_draco_mesh_compression";

/// How a primitive is packed, where it is.
pub(super) fn packed(p: &Map) -> Option<&Map> {
    obj(field(obj(field(p, "extensions"))?, NAME))
}

/// `createPrimitiveKey`'s part for a packed primitive.
pub(super) fn key(packed: &Map) -> String {
    let attributes = attributes_key(field(packed, "attributes"));
    format!("draco:{}:{}:{attributes}", key_part(field(packed, "bufferView")), key_part(field(packed, "indices")))
}

/// The buffer view a packed mesh is in.
pub(super) fn view(packed: &Map) -> Result<usize, String> {
    index(field(packed, "bufferView")).ok_or_else(|| "a packed mesh's buffer view isn't one".into())
}

/// One mesh to unpack: where it is, and its attributes, by their ids.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Ask {
    view: usize,
    wanted: Vec<(u32, u8)>,
}

type Done = HashMap<Ask, Result<Mesh, String>>;

/// The packed meshes of a file, with their bytes.
pub struct Packed(Vec<(Ask, Vec<u8>)>);

/// The same, unpacked.
#[derive(Default)]
pub struct Unpacked(Done);

impl Packed {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Each of them, as many at once as there are processors.
    pub fn unpack(self) -> Unpacked {
        let threads = std::thread::available_parallelism().map_or(1, usize::from).min(self.0.len());
        let (next, done) = (AtomicUsize::new(0), Mutex::new(Done::new()));
        let work = || {
            while let Some((ask, bytes)) = self.0.get(next.fetch_add(1, Ordering::Relaxed)) {
                let mesh = unpack(ask, bytes);
                done.lock().unwrap_or_else(|e| e.into_inner()).insert(ask.clone(), mesh);
            }
        };
        std::thread::scope(|s| {
            for _ in 1..threads {
                s.spawn(work);
            }
            work();
        });
        Unpacked(done.into_inner().unwrap_or_else(|e| e.into_inner()))
    }
}

fn unpack(ask: &Ask, bytes: &[u8]) -> Result<Mesh, String> {
    let wanted: Vec<(u32, Kind)> = ask.wanted.iter().map(|&(id, k)| (id, KINDS[usize::from(k)].1)).collect();
    latch_draco::decode(bytes, &wanted).map_err(|e| match e {
        Failure::Kind => "THREE.DRACOLoader: Unexpected geometry type.".into(),
        Failure::Decoding(m) | Failure::Stopped(m) => format!("THREE.DRACOLoader: Decoding failed: {m}"),
    })
}

/// `getDracoDataType` for each of glTF's typed arrays.
const KINDS: [(Comp, Kind); 6] = [
    (Comp::I8, Kind::I8),
    (Comp::U8, Kind::U8),
    (Comp::I16, Kind::I16),
    (Comp::U16, Kind::U16),
    (Comp::U32, Kind::U32),
    (Comp::F32, Kind::F32),
];

impl Doc {
    /// The packed meshes the file's scenes show, once its buffers are here. What's wrong with one is
    /// said when it's built.
    pub fn packed(&self, buffers: &HashMap<usize, Vec<u8>>) -> Packed {
        if !self.known.contains(NAME) {
            return Packed(Vec::new());
        }
        let (mut all, none) = (buffers.clone(), HashMap::new());
        if let Some(b) = &self.body {
            all.entry(0).or_insert_with(|| b.clone());
        }
        let mut p = Parser::new(self, &all, &none);
        let mut out: Vec<(Ask, Vec<u8>)> = Vec::new();
        if p.walk().is_ok() {
            let meshes = p.mesh_order.iter().filter_map(|&m| def(self, "meshes", m).ok());
            for primitive in meshes.flat_map(|m| list(field(m, "primitives"))).filter_map(obj) {
                let Some(ask) = packed(primitive).and_then(|d| attributes(self, primitive, d).ok()?.0) else {
                    continue;
                };
                if !out.iter().any(|(a, _)| *a == ask)
                    && let Ok(bytes) = p.buffer_view(ask.view)
                {
                    out.push((ask, bytes));
                }
            }
        }
        Packed(out)
    }

    /// The meshes unpacked, for the build.
    pub fn unpacked(&mut self, meshes: Unpacked) {
        self.unpacked = meshes;
    }
}

/// A packed attribute as three has it: its name, its typed array, and whether it's normalized.
struct Named {
    name: String,
    comp: Comp,
    normalized: bool,
}

/// What of a packed mesh is asked for: its attributes in the extension's order, each as the array
/// the primitive's accessor says. An attribute the primitive doesn't name has none, which three stops
/// at once the mesh is unpacked (`None` for the ask).
fn attributes(doc: &Doc, primitive: &Map, packed: &Map) -> Result<(Option<Ask>, Vec<Named>), String> {
    let accessors = obj(field(primitive, "attributes"));
    let (mut wanted, mut named, mut whole) = (Vec::new(), Vec::new(), true);
    for (name, id) in obj(field(packed, "attributes")).into_iter().flatten() {
        let Some(a) = accessors.map(|m| field(m, name)).filter(|a| !matches!(a, Value::Undefined)) else {
            whole = false;
            continue;
        };
        let accessor = def(doc, "accessors", index(a).ok_or("an attribute's accessor isn't one")?)?;
        let comp =
            Comp::of(field(accessor, "componentType")).ok_or("Cannot read properties of undefined (reading 'name')")?;
        let id = index(id).and_then(|i| u32::try_from(i).ok()).ok_or("a packed attribute's id isn't one")?;
        let kind = KINDS.iter().position(|k| k.0 == comp).unwrap_or_default() as u8;
        wanted.push((id, kind));
        let normalized = matches!(field(accessor, "normalized"), Value::Bool(true));
        named.push(Named { name: three_name(name), comp, normalized });
    }
    let ask = Ask { view: view(packed)?, wanted };
    Ok((whole.then_some(ask), named))
}

impl Parser<'_> {
    /// `decodePrimitive(primitive, parser)`: the geometry a packed mesh makes.
    pub(super) fn packed_geometry(&mut self, primitive: &Map, packed: &Map) -> Result<Geometry, String> {
        let (ask, named) = attributes(self.doc, primitive, packed)?;
        let Some(ask) = ask else {
            return Err("Cannot read properties of undefined (reading 'BYTES_PER_ELEMENT')".into());
        };
        let here;
        let mesh = match self.doc.unpacked.0.get(&ask) {
            Some(mesh) => mesh,
            None => {
                here = unpack(&ask, &self.buffer_view(ask.view)?);
                &here
            }
        };
        let mesh = mesh.as_ref().map_err(Clone::clone)?;
        let mut geo = Geometry::default();
        for (Named { name, comp, normalized }, from) in named.into_iter().zip(&mesh.attributes) {
            let (size, width) = (from.size, comp.bytes());
            let values = from.bytes.chunks_exact(width).map(|b| comp.decode(b));
            // `decodeAttribute`: a row that isn't a multiple of four bytes is made one.
            let stride = (size * width).div_ceil(4) * 4 / width;
            let data = if stride == size {
                Data::Plain(Typed { comp, values: values.collect() })
            } else {
                let mut rows = vec![0.0; mesh.points * stride];
                for (i, v) in values.enumerate() {
                    rows[i / size * stride + i % size] = v;
                }
                self.attrs.interleaved.push(Interleaved { array: Typed { comp, values: rows }, stride });
                Data::Inter(self.attrs.interleaved.len() - 1, 0)
            };
            let id = self.attrs.add(Attr { data, item_size: size, normalized });
            geo.attributes.push((name, id));
        }
        geo.index = Some(Typed { comp: Comp::U32, values: mesh.indices.iter().map(|i| f64::from(*i)).collect() });
        Ok(geo)
    }
}
