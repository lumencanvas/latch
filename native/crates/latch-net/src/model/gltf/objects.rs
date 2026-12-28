//! The meshes, cameras and nodes. A skin's `Skeleton` is made once and bound to each skinned mesh of
//! each node that names it.

use super::{
    Parser, add_unknown, def, extras, field, index, key_part, list, nums, obj, quat, subtree, text, unknown_extensions,
    vec3,
};
use latch_core::three::{Three, handle, math};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, Value};
use std::f64::consts::PI;

impl<'a> Parser<'a> {
    /// `loadMesh(i)`: a mesh (a line, points) per primitive, named; one alone, or a group of them.
    pub(super) fn mesh(&mut self, three: &mut Three, m: usize) -> Result<u32, String> {
        if let Some(&id) = self.mesh_objects.get(&m) {
            return Ok(id);
        }
        let md = def(self.doc, "meshes", m)?;
        let prims = list(field(md, "primitives"));
        let mut materials = Vec::new();
        for p in prims {
            let p = obj(p).ok_or("a primitive isn't one")?;
            materials.push(match field(p, "material") {
                Value::Undefined => self.default_material(three),
                v => self.material(three, index(v).ok_or("a primitive's material isn't one")?)?,
            });
        }
        let mut geometries = Vec::new();
        for p in prims {
            geometries.push(self.geometry(obj(p).ok_or("a primitive isn't one")?)?);
        }
        let mesh_name = match text(field(md, "name")).filter(|s| !s.is_empty()) {
            Some(s) => s.to_owned(),
            None => format!("mesh_{m}"),
        };
        let skinned = self.skinned_meshes.contains(&m);
        let mut meshes = Vec::new();
        for (i, p) in prims.iter().enumerate() {
            let p = obj(p).ok_or("a primitive isn't one")?;
            let mut g = geometries[i];
            let mode = field(p, "mode");
            let kind = match mode {
                Value::Undefined => "Mesh",
                v => match v.as_num() {
                    Some(4.0 | 5.0 | 6.0) => "Mesh",
                    Some(1.0) => "LineSegments",
                    Some(3.0) => "Line",
                    Some(2.0) => "LineLoop",
                    Some(0.0) => "Points",
                    _ => return Err(format!("THREE.GLTFLoader: Primitive mode unsupported: {}", key_part(mode))),
                },
            };
            let kind = if kind == "Mesh" && skinned { "SkinnedMesh" } else { kind };
            if kind == "SkinnedMesh" {
                self.normalize_skin_weights(g)?;
            }
            match mode.as_num() {
                Some(5.0) => g = self.triangulate(g, false),
                Some(6.0) => g = self.triangulate(g, true),
                _ => {}
            }
            let name = self.unique_name(&mesh_name);
            let mut ud = Map::new();
            extras(&mut ud, md);
            unknown_extensions(&self.doc.known, &mut ud, p);
            let material = self.final_material(three, kind, materials[i], g);
            let geometry = self.geometry_item(three, g);
            let id = three.make(kind);
            if let Some(item) = three.get_mut(id) {
                item.set("name", Value::Str(name));
                if !ud.is_empty() {
                    item.set("userData", Value::object(ud));
                }
                item.set("geometry", handle(geometry));
                item.set("material", handle(material));
            }
            // `updateMorphTargets(mesh, meshDef)`, on a mesh (three's `isMesh`) with morph targets.
            if matches!(kind, "Mesh" | "SkinnedMesh")
                && let Some((_, first)) = self.geometries[g].morphs.first()
            {
                let mut influences: Vec<Value> = vec![Value::Num(0.0); first.len()];
                let mut dict = Map::new();
                for i in 0..first.len() {
                    dict.insert(i.to_string(), Value::Num(i as f64));
                }
                for (i, w) in list(field(md, "weights")).iter().enumerate() {
                    match influences.get_mut(i) {
                        Some(slot) => *slot = w.clone(),
                        None => influences.push(w.clone()),
                    }
                }
                if let Value::Object(e) = field(md, "extras")
                    && let Some(Value::Array(names)) = e.get("targetNames")
                    && names.len() == influences.len()
                {
                    dict = Map::new();
                    for (i, n) in names.iter().enumerate() {
                        // An object's keys are strings: `dict[name] = i`.
                        dict.insert(to_js_string(n), Value::Num(i as f64));
                    }
                }
                if let Some(item) = three.get_mut(id) {
                    item.set("morphTargetInfluences", Value::array(influences));
                    item.set("morphTargetDictionary", Value::object(dict));
                }
            }
            if let Some(md) = index(field(p, "material")).map(|m| def(self.doc, "materials", m)).transpose()? {
                self.setup_mtoon(three, id, md, g);
            }
            meshes.push(id);
        }
        let out = if meshes.len() == 1 {
            meshes[0]
        } else {
            let group = three.make("Group");
            for c in &meshes {
                three.add(group, *c);
            }
            group
        };
        add_unknown(three, &self.doc.known, out, md);
        self.mesh_objects.insert(m, out);
        Ok(out)
    }

    /// `loadCamera(i)`: `None` for one with no parameters of its type.
    pub(super) fn camera(&mut self, three: &mut Three, c: usize) -> Result<Option<u32>, String> {
        if let Some(&id) = self.camera_objects.get(&c) {
            return Ok(id);
        }
        let cd = def(self.doc, "cameras", c)?;
        let kind = field(cd, "type");
        let Some(p) = text(kind).and_then(|k| obj(field(cd, k))) else {
            self.camera_objects.insert(c, None);
            return Ok(None);
        };
        let raw = |k: &str| field(p, k).clone();
        let or = |k: &str, d: f64| match field(p, k) {
            v if v.truthy() => v.clone(),
            _ => Value::Num(d),
        };
        let props: Vec<(&str, Value)> = if kind.is_str("perspective") {
            vec![
                ("fov", Value::Num(to_number(&raw("yfov")) * (180.0 / PI))),
                ("aspect", or("aspectRatio", 1.0)),
                ("near", or("znear", 1.0)),
                ("far", or("zfar", 2e6)),
            ]
        } else if kind.is_str("orthographic") {
            // `new OrthographicCamera(-xmag, xmag, ymag, -ymag, znear, zfar)`: a parameter not
            // given takes the constructor's default (a negated one is NaN).
            let neg = |k: &str| Value::Num(-to_number(&raw(k)));
            let given = |v: Value, d: f64| if matches!(v, Value::Undefined) { Value::Num(d) } else { v };
            vec![
                ("left", neg("xmag")),
                ("right", given(raw("xmag"), 1.0)),
                ("top", given(raw("ymag"), 1.0)),
                ("bottom", neg("ymag")),
                ("near", given(raw("znear"), 0.1)),
                ("far", given(raw("zfar"), 2000.0)),
            ]
        } else {
            return Err("Cannot set properties of undefined (setting 'name')".into());
        };
        let id = three.make(if kind.is_str("perspective") { "PerspectiveCamera" } else { "OrthographicCamera" });
        let name = self.camera_names.get(&c).cloned().unwrap_or_default();
        let mut ud = Map::new();
        extras(&mut ud, cd);
        if let Some(item) = three.get_mut(id) {
            for (k, v) in props {
                item.set(k, v);
            }
            if !name.is_empty() {
                item.set("name", Value::Str(name));
            }
            if !ud.is_empty() {
                item.set("userData", Value::object(ud));
            }
        }
        self.camera_objects.insert(c, Some(id));
        Ok(Some(id))
    }

    /// `_getNodeRef(cache, i, object)`: the object itself if one node has it, else a clone named
    /// for its use.
    pub(super) fn node_ref(three: &mut Three, refs: u32, uses: &mut u32, object: u32) -> u32 {
        if refs <= 1 {
            return object;
        }
        let Some(copy) = three.clone_object(object) else { return object };
        let name = three.get(copy).and_then(|c| text(c.get("name")).map(str::to_owned)).unwrap_or_default();
        if let Some(item) = three.get_mut(copy) {
            item.set("name", Value::Str(format!("{name}_instance_{uses}")));
        }
        *uses += 1;
        copy
    }

    /// `_loadNodeShallow(i)` once its parts have arrived: the node's object.
    pub(super) fn node_object(&mut self, three: &mut Three, n: usize) -> Result<u32, String> {
        if let Some(&id) = self.nodes.get(&n) {
            return Ok(id);
        }
        let nd = def(self.doc, "nodes", n)?;
        let (name, mesh, camera, light) = {
            let s = self.shallow.get(&n).ok_or("a node the walk didn't meet")?;
            (s.name.clone(), s.mesh, s.camera, s.light)
        };
        let mut objects = Vec::new();
        if let Some(m) = mesh {
            let object = self.mesh(three, m)?;
            let refs = self.mesh_refs.get(&m).copied().unwrap_or(0);
            let uses = self.mesh_uses.entry(m).or_default();
            let object = Self::node_ref(three, refs, uses, object);
            let weights = list(field(nd, "weights"));
            if !matches!(field(nd, "weights"), Value::Undefined) {
                // The node's weights over each mesh's (`o.morphTargetInfluences[i] = w`).
                for o in subtree(three, object) {
                    let Some(item) = three.get_mut(o) else { continue };
                    if !matches!(item.kind.as_str(), "Mesh" | "SkinnedMesh" | "InstancedMesh") {
                        continue;
                    }
                    let mut influences = match item.get("morphTargetInfluences") {
                        Value::Array(xs) => xs.to_vec(),
                        _ if weights.is_empty() => continue,
                        _ => return Err("Cannot set properties of undefined (setting '0')".into()),
                    };
                    for (i, w) in weights.iter().enumerate() {
                        match influences.get_mut(i) {
                            Some(slot) => *slot = w.clone(),
                            None => influences.push(w.clone()),
                        }
                    }
                    item.set("morphTargetInfluences", Value::array(influences));
                }
            }
            objects.push(match self.instancing(nd)? {
                Some(attributes) => self.instanced(three, attributes, object)?,
                None => object,
            });
        }
        if let Some(c) = camera {
            match self.camera(three, c)? {
                Some(object) => {
                    let refs = self.camera_refs.get(&c).copied().unwrap_or(0);
                    let uses = self.camera_uses.entry(c).or_default();
                    objects.push(Self::node_ref(three, refs, uses, object));
                }
                // `getDependency('camera')` gave undefined: `.then` of it.
                None => return Err("Cannot read properties of undefined (reading 'then')".into()),
            }
        }
        if let Some(l) = light {
            let object = self.light(three, l)?;
            let refs = self.light_refs.get(&l).copied().unwrap_or(0);
            let uses = self.light_uses.entry(l).or_default();
            objects.push(Self::node_ref(three, refs, uses, object));
        }
        let node = if self.bones.contains(&n) {
            three.make("Bone")
        } else if objects.len() > 1 {
            three.make("Group")
        } else if objects.len() == 1 {
            objects[0]
        } else {
            three.make("Object3D")
        };
        if objects.first() != Some(&node) {
            for o in &objects {
                three.add(node, *o);
            }
        }
        let mut ud = match three.get(node).map(|i| i.get("userData").clone()) {
            Some(Value::Object(m)) => (*m).clone(),
            _ => Map::new(),
        };
        let named = text(field(nd, "name")).filter(|s| !s.is_empty());
        if let Some(raw) = named {
            ud.insert("name".into(), Value::Str(raw.to_owned()));
        }
        extras(&mut ud, nd);
        unknown_extensions(&self.doc.known, &mut ud, nd);
        if let Some(item) = three.get_mut(node) {
            if named.is_some() {
                item.set("name", Value::Str(name));
            }
            if !ud.is_empty() {
                item.set("userData", Value::object(ud));
            }
            if !matches!(field(nd, "matrix"), Value::Undefined) {
                // `node.applyMatrix4(matrix)`: its own transform, then the node's, decomposed.
                let m = list(field(nd, "matrix"));
                let te: math::M4 = std::array::from_fn(|i| m.get(i).map_or(f64::NAN, to_number));
                let own =
                    math::compose(vec3(item.get("position")), quat(item.get("quaternion")), vec3(item.get("scale")));
                let (p, q, s) = math::decompose(&math::multiply(&te, &own));
                item.set("position", nums(&p));
                item.set("quaternion", nums(&q));
                item.set("scale", nums(&s));
            } else {
                // `fromArray`: the numbers as they are.
                for (k, prop, n) in
                    [("translation", "position", 3), ("rotation", "quaternion", 4), ("scale", "scale", 3)]
                {
                    if let Value::Array(a) = field(nd, k) {
                        item.set(
                            prop,
                            Value::array((0..n).map(|i| a.get(i).cloned().unwrap_or(Value::Undefined)).collect()),
                        );
                    }
                }
            }
        }
        self.nodes.insert(n, node);
        Ok(node)
    }

    /// `loadNode(i)` once its parts have arrived: the node, its children added.
    pub(super) fn node(&mut self, three: &mut Three, n: usize) -> Result<u32, String> {
        let node = self.node_object(three, n)?;
        if !self.nodes_done.insert(n) {
            return Ok(node);
        }
        let nd = def(self.doc, "nodes", n)?;
        let mut children = Vec::new();
        for c in list(field(nd, "children")) {
            children.push(self.node(three, index(c).ok_or("a node's child isn't one")?)?);
        }
        // Its skin: each skinned mesh in it (its children not added yet) bound to the skeleton,
        // with the identity as its bind matrix (the default already).
        if let Some(s) = index(field(nd, "skin")) {
            let skeleton = self.skeleton(three, s)?;
            for o in subtree(three, node) {
                if let Some(item) = three.get_mut(o)
                    && item.kind == "SkinnedMesh"
                {
                    item.set("skeleton", skeleton.clone());
                }
            }
        }
        for c in children {
            if let Some(p) = three.parent(c) {
                three.remove(p, c);
            }
            three.add(node, c);
        }
        Ok(node)
    }

    /// `loadSkin(i)`: its joints' objects as bones, each with its inverse bind matrix (the
    /// identity without any).
    pub(super) fn skeleton(&mut self, three: &mut Three, s: usize) -> Result<Value, String> {
        if let Some(v) = self.skeletons.get(&s) {
            return Ok(v.clone());
        }
        let sd = def(self.doc, "skins", s)?;
        let inverses = match index(field(sd, "inverseBindMatrices")) {
            Some(a) => Some(self.accessor(a)?),
            None => None,
        };
        let mut bones = Vec::new();
        let mut boneinv = Vec::new();
        for (i, j) in list(field(sd, "joints")).iter().enumerate() {
            let joint = self.node_object(three, index(j).ok_or("a joint isn't one")?)?;
            bones.push(handle(joint));
            let m: Vec<Value> = match inverses {
                // `mat.fromArray(array, i * 16)`.
                Some(a) => {
                    let t = self.attrs.array(a);
                    (0..16)
                        .map(|k| {
                            let at = i * 16 + k;
                            if at < t.values.len() { Value::Num(t.get(at)) } else { Value::Undefined }
                        })
                        .collect()
                }
                None => math::IDENTITY.iter().map(|x| Value::Num(*x)).collect(),
            };
            boneinv.push(Value::array(m));
        }
        let mut m = Map::new();
        m.insert("bones".into(), Value::array(bones));
        m.insert("boneInverses".into(), Value::array(boneinv));
        let v = Value::object(m);
        self.skeletons.insert(s, v.clone());
        Ok(v)
    }
}
