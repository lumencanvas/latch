//! The accessors and the geometries they make. Morph targets are read as `addMorphTargets` reads
//! them, their accessors asked once the primitive's attributes are in (a mesh with them finishes a
//! few promise steps later in three, which shows only in a unique name two meshes share).

use super::typed::{Attr, Comp, Data, Geometry, Interleaved, Typed, index_array, type_size};
use super::{Parser, def, draco, field, index, key_part, list, meshopt, nums, obj, view_buffer};
use latch_core::three::{Item, Three};
use latch_value::number::{number_to_string, to_number};
use latch_value::{Map, UNDEFINED, Value};

impl<'a> Parser<'a> {
    /// An accessor's buffer views: its own, then its sparse indices' and values'.
    pub(super) fn views_of(&self, a: usize) -> Result<Vec<usize>, String> {
        let acc = def(self.doc, "accessors", a)?;
        let mut views = Vec::new();
        if !matches!(field(acc, "bufferView"), Value::Undefined) {
            views.push(index(field(acc, "bufferView")).ok_or("an accessor's buffer view isn't one")?);
        }
        if let Some(sp) = obj(field(acc, "sparse")) {
            for k in ["indices", "values"] {
                let part = obj(field(sp, k)).ok_or("Cannot read properties of undefined (reading 'bufferView')")?;
                views.push(index(field(part, "bufferView")).ok_or("a sparse part's buffer view isn't one")?);
            }
        }
        Ok(views)
    }

    /// When accessor `a`'s attribute is set, relative to its geometry's others: one with no data
    /// at once; else after its last buffer view (the GLB's own before a `data:` one before one
    /// fetched, each in the order first asked for), on that view in the order the accessors were.
    pub(super) fn arrival(&self, a: usize) -> Result<(u8, (u8, usize), usize), String> {
        let views = self.views_of(a)?;
        if views.is_empty() {
            return Ok((0, (0, 0), 0));
        }
        let wave = |v: usize| -> u8 {
            let b = def(self.doc, "bufferViews", v).ok().and_then(view_buffer);
            let uri = b.and_then(|b| def(self.doc, "buffers", b).ok()).map_or(&UNDEFINED, |d| field(d, "uri"));
            match uri {
                Value::Undefined => 0,
                Value::Str(u) if u.get(..5).is_some_and(|h| h.eq_ignore_ascii_case("data:")) => 1,
                _ => 2,
            }
        };
        let last =
            views.iter().map(|v| (wave(*v), self.view_rank.get(v).copied().unwrap_or(0))).max().unwrap_or((0, 0));
        Ok((1, last, self.accessor_rank.get(&a).copied().unwrap_or(0)))
    }

    /// `loadBufferView(i)`: `buffer.slice(byteOffset, byteOffset + byteLength)`.
    pub(super) fn buffer_view(&self, v: usize) -> Result<Vec<u8>, String> {
        let view = def(self.doc, "bufferViews", v)?;
        let b = view_buffer(view).ok_or("a buffer view's buffer isn't one")?;
        let buffer = match self.buffers.get(&b) {
            Some(bytes) => bytes.as_slice(),
            // A GLB with no binary chunk: its body is null.
            None => return Err("Cannot read properties of null (reading 'slice')".into()),
        };
        if let Some(packed) = meshopt::packed(view) {
            return meshopt::unpack(buffer, packed);
        }
        let off = if field(view, "byteOffset").truthy() { to_number(field(view, "byteOffset")) } else { 0.0 };
        let len = to_number(field(view, "byteLength"));
        // `slice(start, end)`: relative indices clamped to the buffer.
        let clamp = |x: f64| {
            let n = buffer.len() as f64;
            let x = if x.is_nan() { 0.0 } else { x.trunc() };
            (if x < 0.0 { (n + x).max(0.0) } else { x.min(n) }) as usize
        };
        let (start, end) = (clamp(off), clamp(off + len));
        Ok(if end > start { buffer[start..end].to_vec() } else { Vec::new() })
    }

    /// `loadAccessor(i)`: its attribute, made once.
    pub(super) fn accessor(&mut self, a: usize) -> Result<usize, String> {
        if let Some(&id) = self.accessors.get(&a) {
            return Ok(id);
        }
        let acc = def(self.doc, "accessors", a)?;
        let item_size = type_size(field(acc, "type")).ok_or("3D Model: an accessor's type isn't one three knows")?;
        let comp = Comp::of(field(acc, "componentType")).ok_or("TypedArray is not a constructor")?;
        let normalized = matches!(field(acc, "normalized"), Value::Bool(true));
        let count = to_number(field(acc, "count"));
        let has_view = !matches!(field(acc, "bufferView"), Value::Undefined);
        let sparse = match field(acc, "sparse") {
            Value::Undefined => None,
            v => Some(obj(v).ok_or("Cannot read properties of undefined (reading 'componentType')")?),
        };
        let id = if !has_view && sparse.is_none() {
            let array = Typed::zeros(comp, count * item_size as f64)?;
            self.attrs.add(Attr { data: Data::Plain(array), item_size, normalized })
        } else {
            let view = match index(field(acc, "bufferView")) {
                Some(v) if has_view => Some((v, self.buffer_view(v)?)),
                _ => None,
            };
            let elem = comp.bytes();
            let item_bytes = (elem * item_size) as f64;
            let byte_offset = if field(acc, "byteOffset").truthy() { to_number(field(acc, "byteOffset")) } else { 0.0 };
            let stride = view
                .as_ref()
                .and_then(|(v, _)| def(self.doc, "bufferViews", *v).ok())
                .map(|d| field(d, "byteStride"))
                .filter(|s| s.truthy())
                .map(to_number);
            let mut attr = match (&view, stride) {
                (Some((v, bytes)), Some(stride)) if stride != item_bytes => {
                    let slice = (byte_offset / stride).floor();
                    let key = format!(
                        "InterleavedBuffer:{v}:{}:{}:{}",
                        key_part(field(acc, "componentType")),
                        number_to_string(slice),
                        key_part(field(acc, "count"))
                    );
                    let ib = match self.interleaved_cache.get(&key) {
                        Some(&ib) => ib,
                        None => {
                            let array = Typed::view(comp, bytes, slice * stride, count * stride / elem as f64)?;
                            self.attrs.interleaved.push(Interleaved { array, stride: (stride / elem as f64) as usize });
                            let ib = self.attrs.interleaved.len() - 1;
                            self.interleaved_cache.insert(key, ib);
                            ib
                        }
                    };
                    let offset = ((byte_offset % stride) / elem as f64) as usize;
                    Attr { data: Data::Inter(ib, offset), item_size, normalized }
                }
                (view, _) => {
                    let array = match view {
                        None => Typed::zeros(comp, count * item_size as f64)?,
                        Some((_, bytes)) => Typed::view(comp, bytes, byte_offset, count * item_size as f64)?,
                    };
                    Attr { data: Data::Plain(array), item_size, normalized }
                }
            };
            if let Some(sp) = sparse {
                let part =
                    |k: &str| obj(field(sp, k)).ok_or("Cannot read properties of undefined (reading 'bufferView')");
                let (ind, val) = (part("indices")?, part("values")?);
                let n = to_number(field(sp, "count"));
                let ind_comp = Comp::of(field(ind, "componentType")).ok_or("TypedArrayIndices is not a constructor")?;
                let view_of = |p: &Map| index(field(p, "bufferView")).ok_or("a sparse part's buffer view isn't one");
                let ind_bytes = self.buffer_view(view_of(ind)?)?;
                let val_bytes = self.buffer_view(view_of(val)?)?;
                let off =
                    |p: &Map| if field(p, "byteOffset").truthy() { to_number(field(p, "byteOffset")) } else { 0.0 };
                let indices = Typed::view(ind_comp, &ind_bytes, off(ind), n)?;
                let values = Typed::view(comp, &val_bytes, off(val), n * item_size as f64)?;
                if view.is_some() {
                    // `new BufferAttribute(attribute.array.slice(), …)`: an interleaved one's
                    // whole buffer, as it is.
                    let array = match &attr.data {
                        Data::Plain(t) => t.clone(),
                        Data::Inter(ib, _) => self.attrs.interleaved[*ib].array.clone(),
                    };
                    attr = Attr { data: Data::Plain(array), ..attr };
                }
                let Data::Plain(array) = &mut attr.data else { unreachable!("made plain above") };
                for i in 0..indices.values.len() {
                    // `setX(index, v)`…, with `normalized` off: the value stored as it is.
                    let at = indices.values[i];
                    for c in 0..item_size.min(4) {
                        array.set((at * item_size as f64) as usize + c, values.get(i * item_size + c));
                    }
                    if item_size >= 5 {
                        return Err("THREE.GLTFLoader: Unsupported itemSize in sparse BufferAttribute.".into());
                    }
                }
            }
            self.attrs.add(attr)
        };
        self.accessors.insert(a, id);
        Ok(id)
    }

    /// `addPrimitiveAttributes`: the primitive's geometry, made once per primitive key.
    pub(super) fn geometry(&mut self, p: &Map) -> Result<usize, String> {
        let key = primitive_key(p);
        if let Some(&g) = self.primitives.get(&key) {
            return Ok(g);
        }
        // Draco's mesh, if it's packed; then what isn't in that.
        let mut geo = match draco::packed(p) {
            Some(packed) => self.packed_geometry(p, packed)?,
            None => Geometry::default(),
        };
        let mut set = Vec::new();
        for (name, a) in obj(field(p, "attributes")).into_iter().flatten() {
            let name = three_name(name);
            if geo.attributes.iter().any(|(n, _)| *n == name) {
                continue;
            }
            let a = index(a).ok_or("an attribute's accessor isn't one")?;
            set.push((self.arrival(a)?, name, a));
        }
        // Set as each arrives (a stable sort: at once in the order asked for).
        set.sort_by_key(|(when, _, _)| *when);
        for (_, name, a) in set {
            let id = self.accessor(a)?;
            match geo.attributes.iter_mut().find(|(n, _)| *n == name) {
                Some(slot) => slot.1 = id,
                None => geo.attributes.push((name, id)),
            }
        }
        if geo.index.is_none()
            && let Some(i) = index(field(p, "indices"))
        {
            let id = self.accessor(i)?;
            geo.index = Some(self.attrs.array(id).clone());
        }
        // `addMorphTargets`: a target without a kind the others have takes the base attribute.
        let targets = list(field(p, "targets"));
        for (k, name) in [("POSITION", "position"), ("NORMAL", "normal"), ("COLOR_0", "color")] {
            if !targets.iter().filter_map(obj).any(|t| !matches!(field(t, k), Value::Undefined)) {
                continue;
            }
            let mut list = Vec::new();
            for t in targets {
                let t = obj(t).ok_or("a morph target isn't one")?;
                list.push(match index(field(t, k)) {
                    Some(a) => self.accessor(a)?,
                    None => match geo.attributes.iter().find(|(n, _)| n == name) {
                        Some(&(_, a)) => a,
                        // `undefined` in the list: `updateMorphTargets` reads its name.
                        None => return Err("Cannot read properties of undefined (reading 'name')".into()),
                    },
                });
            }
            geo.morphs.push((name.to_owned(), list));
        }
        self.geometries.push(geo);
        let g = self.geometries.len() - 1;
        self.primitives.insert(key, g);
        Ok(g)
    }

    /// `toTrianglesDrawMode(geometry, strip or fan)`: indexed (an index made on the geometry itself
    /// if it had none), cloned, the clone given its triangles' indices.
    pub(super) fn triangulate(&mut self, g: usize, fan: bool) -> usize {
        if self.geometries[g].index.is_none() {
            let Some(&(_, pos)) = self.geometries[g].attributes.iter().find(|(n, _)| n == "position") else { return g };
            let n = self.attrs.count(pos) as usize;
            self.geometries[g].index = Some(index_array((0..n).map(|i| i as f64).collect()));
        }
        let index = self.geometries[g].index.clone().unwrap_or(Typed { comp: Comp::U16, values: Vec::new() });
        let triangles = index.values.len().saturating_sub(2);
        let x = |i: usize| index.get(i);
        let mut out = Vec::with_capacity(triangles * 3);
        if fan {
            for i in 1..=triangles {
                out.extend([x(0), x(i), x(i + 1)]);
            }
        } else {
            for i in 0..triangles {
                if i % 2 == 0 {
                    out.extend([x(i), x(i + 1), x(i + 2)]);
                } else {
                    out.extend([x(i + 2), x(i + 1), x(i)]);
                }
            }
        }
        let attrs = self.geometries[g].attributes.clone();
        let attributes = attrs.into_iter().map(|(n, a)| (n, self.attrs.clone_attr(a))).collect();
        let morphs = self.geometries[g].morphs.clone();
        let morphs = morphs
            .into_iter()
            .map(|(n, list)| (n, list.into_iter().map(|a| self.attrs.clone_attr(a)).collect()))
            .collect();
        self.geometries.push(Geometry { attributes, index: Some(index_array(out)), morphs, groups: Vec::new() });
        self.geometries.len() - 1
    }

    /// The geometry's item, made once: bare until every part is in ([`Self::describe_geometries`]).
    pub(super) fn geometry_item(&mut self, three: &mut Three, g: usize) -> u32 {
        if let Some(&id) = self.geometry_items.get(&g) {
            return id;
        }
        let id =
            three.insert(Item { kind: "BufferGeometry".into(), props: Map::new(), parent: None, children: Vec::new() });
        self.geometry_items.insert(g, id);
        id
    }

    /// Every geometry's data written onto its item, once nothing changes it any more: a skin's
    /// weights are normalized by each mesh that shares them, and a VRM's meshes often share one
    /// vertex buffer they each draw a part of.
    pub(super) fn describe_geometries(&self, three: &mut Three) {
        for (&g, &id) in &self.geometry_items {
            if let Some(item) = three.get_mut(id) {
                self.describe_geometry(item, g);
            }
        }
    }

    /// `geometry.attributes.position.count`.
    pub(super) fn position_count(&self, g: usize) -> f64 {
        let position = self.geometries[g].attributes.iter().find(|(n, _)| n == "position");
        position.map_or(f64::NAN, |&(_, a)| self.attrs.count(a))
    }

    /// Geometry `g`'s attributes, index, draw range and morphs written onto its item, with the
    /// values whole (`buffers`) beside the description.
    fn describe_geometry(&self, item: &mut Item, g: usize) {
        let geo = &self.geometries[g];
        let (mut attrs, mut buffers) = (Map::new(), Map::new());
        for (name, a) in &geo.attributes {
            attrs.insert(name.clone(), self.attrs.described(*a));
            buffers.insert(name.clone(), Value::f32s(self.attrs.floats(*a)));
        }
        item.set("attributes", Value::object(attrs));
        if let Some(index) = &geo.index {
            item.set("index", index.described());
            // Kept whole for Pick (the description hashes a long one).
            buffers.insert("index".into(), Value::array(index.values.iter().map(|x| Value::Num(*x)).collect()));
        }
        if !item.props.contains_key("drawRange") {
            item.set("drawRange", Value::array(vec![Value::Num(0.0), Value::Num(f64::INFINITY)]));
        }
        if !geo.groups.is_empty() {
            item.set("groups", Value::array(geo.groups.iter().map(|g| nums(g)).collect()));
        }
        if !geo.morphs.is_empty() {
            let mut morphs = Map::new();
            let mut morph_buffers = Map::new();
            for (name, list) in &geo.morphs {
                morphs.insert(name.clone(), Value::array(list.iter().map(|a| self.attrs.described(*a)).collect()));
                morph_buffers.insert(
                    name.clone(),
                    Value::array(list.iter().map(|a| Value::f32s(self.attrs.floats(*a))).collect()),
                );
            }
            item.set("morphAttributes", Value::object(morphs));
            item.set("morphTargetsRelative", Value::Bool(true));
            buffers.insert("morph".into(), Value::object(morph_buffers));
        }
        item.set("buffers", Value::object(buffers));
    }

    /// `SkinnedMesh.normalizeSkinWeights()`: each vertex's weights scaled to sum to 1 (1, 0, 0, 0
    /// where they're all 0), written back into the attribute.
    pub(super) fn normalize_skin_weights(&mut self, g: usize) -> Result<(), String> {
        let Some(&(_, a)) = self.geometries[g].attributes.iter().find(|(n, _)| n == "skinWeight") else {
            return Err("Cannot read properties of undefined (reading 'count')".into());
        };
        for i in 0..self.attrs.count(a) as usize {
            let mut v: [f64; 4] = std::array::from_fn(|c| self.attrs.get(a, i, c));
            let scale = 1.0 / (v[0].abs() + v[1].abs() + v[2].abs() + v[3].abs());
            if scale == f64::INFINITY {
                v = [1.0, 0.0, 0.0, 0.0];
            } else {
                for x in &mut v {
                    *x *= scale;
                }
            }
            for (c, x) in v.iter().enumerate() {
                self.attrs.set(a, i, c, *x);
            }
        }
        Ok(())
    }
}

/// `ATTRIBUTES[name] || name.toLowerCase()`: a glTF attribute's name in three.
pub(super) fn three_name(name: &str) -> String {
    match name {
        "POSITION" => "position".to_owned(),
        "NORMAL" => "normal".into(),
        "TANGENT" => "tangent".into(),
        "TEXCOORD_0" => "uv".into(),
        "TEXCOORD_1" => "uv1".into(),
        "TEXCOORD_2" => "uv2".into(),
        "TEXCOORD_3" => "uv3".into(),
        "COLOR_0" => "color".into(),
        "WEIGHTS_0" => "skinWeight".into(),
        "JOINTS_0" => "skinIndex".into(),
        n => n.to_lowercase(),
    }
}

/// `createPrimitiveKey(primitive)`.
pub(super) fn primitive_key(p: &Map) -> String {
    let mut key = match draco::packed(p) {
        Some(packed) => draco::key(packed),
        None => {
            let attrs = attributes_key(field(p, "attributes"));
            format!("{}:{attrs}:{}", key_part(field(p, "indices")), key_part(field(p, "mode")))
        }
    };
    for t in list(field(p, "targets")) {
        key.push(':');
        key.push_str(&attributes_key(t));
    }
    key
}

/// `createAttributesKey(attributes)`: its keys sorted, each `key:value;`.
pub(super) fn attributes_key(v: &Value) -> String {
    let mut keys: Vec<(&String, &Value)> = obj(v).into_iter().flatten().collect();
    keys.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
    keys.iter().map(|(k, v)| format!("{k}:{};", key_part(v))).collect()
}
