//! The walk: what the parser asks for before anything arrives, in its order (each `getDependency`'s
//! synchronous part).

use super::geometry::primitive_key;
use super::textures::{MapSlot, PictureAsk, PictureFrom, Srgb};
use super::{Parser, Shallow, def, draco, field, index, json_list, list, obj, text, view_buffer};
use latch_value::number::to_js_string;
use latch_value::{Map, Value};

impl<'a> Parser<'a> {
    pub(super) fn walk(&mut self) -> Result<(), String> {
        let doc = self.doc;
        for s in 0..json_list(doc, "scenes").len() {
            let scene = def(doc, "scenes", s)?;
            if let Some(name) = text(field(scene, "name")).filter(|n| !n.is_empty()) {
                let name = self.unique_name(name);
                self.scene_names.insert(s, name);
            }
            for n in list(field(scene, "nodes")) {
                self.walk_node(index(n).ok_or("a scene's node isn't one")?)?;
            }
        }
        for a in 0..json_list(doc, "animations").len() {
            let anim = def(doc, "animations", a)?;
            let samplers = list(field(anim, "samplers"));
            for ch in list(field(anim, "channels")) {
                let ch = obj(ch).ok_or("a channel isn't one")?;
                let sampler = index(field(ch, "sampler")).and_then(|s| samplers.get(s)).and_then(obj);
                let sampler = sampler.ok_or("Cannot read properties of undefined (reading 'input')")?;
                let target = obj(field(ch, "target")).ok_or("Cannot read properties of undefined (reading 'node')")?;
                if matches!(field(target, "node"), Value::Undefined) {
                    continue;
                }
                self.walk_node(index(field(target, "node")).ok_or("a channel's node isn't one")?)?;
                for k in ["input", "output"] {
                    self.walk_accessor(index(field(sampler, k)).ok_or("a sampler's accessor isn't one")?)?;
                }
            }
        }
        for c in 0..json_list(doc, "cameras").len() {
            self.walk_camera(c)?;
        }
        for m in std::mem::take(&mut self.material_order) {
            self.walk_mtoon(m)?;
        }
        for a in std::mem::take(&mut self.late_accessors) {
            self.walk_accessor(a)?;
        }
        Ok(())
    }

    /// `loadCamera(i)`'s name, taken as it's asked for.
    pub(super) fn walk_camera(&mut self, c: usize) -> Result<(), String> {
        if self.camera_names.contains_key(&c) {
            return Ok(());
        }
        let cam = def(self.doc, "cameras", c)?;
        let name = match text(field(cam, "name")).filter(|n| !n.is_empty()) {
            Some(s) => self.unique_name(s),
            None => String::new(),
        };
        self.camera_names.insert(c, name);
        Ok(())
    }

    /// `loadNode(i)`: the node's own part, its children, its skin.
    pub(super) fn walk_node(&mut self, n: usize) -> Result<(), String> {
        if !self.loaded.insert(n) {
            return Ok(());
        }
        self.walk_shallow(n)?;
        let node = def(self.doc, "nodes", n)?;
        for c in list(field(node, "children")) {
            self.walk_node(index(c).ok_or("a node's child isn't one")?)?;
        }
        if let Some(s) = index(field(node, "skin"))
            && self.skins.insert(s)
        {
            let skin = def(self.doc, "skins", s)?;
            for j in list(field(skin, "joints")) {
                self.walk_shallow(index(j).ok_or("a joint isn't one")?)?;
            }
            if let Some(a) = index(field(skin, "inverseBindMatrices")) {
                self.walk_accessor(a)?;
            }
        }
        Ok(())
    }

    /// `_loadNodeShallow(i)`: its name taken, its mesh and camera asked for.
    pub(super) fn walk_shallow(&mut self, n: usize) -> Result<(), String> {
        if self.shallow.contains_key(&n) {
            return Ok(());
        }
        let node = def(self.doc, "nodes", n)?;
        self.refuse(node)?;
        let name = match text(field(node, "name")).filter(|s| !s.is_empty()) {
            Some(s) => self.unique_name(s),
            None => String::new(),
        };
        for (_, a) in self.instancing(node)?.into_iter().flatten() {
            self.walk_accessor(index(a).ok_or("a copy's accessor isn't one")?)?;
        }
        let mesh = index(field(node, "mesh"));
        if let Some(m) = mesh
            && !self.mesh_order.contains(&m)
        {
            self.mesh_order.push(m);
            self.walk_mesh(m)?;
        }
        let camera = index(field(node, "camera"));
        if let Some(c) = camera {
            self.walk_camera(c)?;
        }
        let light = super::lights::of_node(node);
        if let Some(l) = light {
            self.walk_light(l)?;
        }
        self.shallow.insert(n, Shallow { name, mesh, camera, light });
        self.shallow_order.push(n);
        Ok(())
    }

    /// `loadMesh(i)`'s requests: each primitive's material, then each geometry's accessors.
    pub(super) fn walk_mesh(&mut self, m: usize) -> Result<(), String> {
        let mesh = def(self.doc, "meshes", m)?;
        self.refuse(mesh)?;
        let prims = list(field(mesh, "primitives"));
        for p in prims {
            let p = obj(p).ok_or("a primitive isn't one")?;
            if let Some(mat) = index(field(p, "material")) {
                let md = def(self.doc, "materials", mat)?;
                self.refuse(md)?;
                self.walk_material(mat)?;
            }
        }
        for p in prims {
            let p = obj(p).ok_or("a primitive isn't one")?;
            self.refuse(p)?;
            if !self.walked_primitives.insert(primitive_key(p)) {
                continue;
            }
            let packed = draco::packed(p);
            if let Some(d) = packed {
                if !self.doc.known.contains(draco::NAME) {
                    return Err("Cannot read properties of undefined (reading 'decodePrimitive')".into());
                }
                self.walk_view(draco::view(d)?)?;
            }
            let has =
                |name: &str| packed.and_then(|d| obj(field(d, "attributes"))).is_some_and(|m| m.contains_key(name));
            for (_, a) in obj(field(p, "attributes")).into_iter().flatten().filter(|(n, _)| !has(n)) {
                let a = index(a).ok_or("an attribute's accessor isn't one")?;
                // (What isn't in a packed mesh is asked for once that's unpacked.)
                if packed.is_some() { self.late_accessors.push(a) } else { self.walk_accessor(a)? }
            }
            if packed.is_none()
                && let Some(i) = index(field(p, "indices"))
            {
                self.walk_accessor(i)?;
            }
            // `addMorphTargets`, once the attributes are in: each target's, kind by kind.
            let targets = list(field(p, "targets"));
            let has = |k: &str| targets.iter().filter_map(obj).any(|t| !matches!(field(t, k), Value::Undefined));
            let kinds: Vec<&str> = ["POSITION", "NORMAL", "COLOR_0"].into_iter().filter(|k| has(k)).collect();
            for t in targets {
                let t = obj(t).ok_or("a morph target isn't one")?;
                for k in &kinds {
                    if let Some(a) = index(field(t, k)) {
                        self.late_accessors.push(a);
                    }
                }
            }
        }
        Ok(())
    }

    /// `loadAccessor(i)`'s requests: its buffer views, and theirs, their buffers.
    pub(super) fn walk_accessor(&mut self, a: usize) -> Result<(), String> {
        if self.accessor_rank.contains_key(&a) {
            return Ok(());
        }
        let rank = self.accessor_rank.len();
        self.accessor_rank.insert(a, rank);
        for v in self.views_of(a)? {
            self.walk_view(v)?;
        }
        Ok(())
    }

    /// `loadBufferView(i)`'s request: its buffer.
    pub(super) fn walk_view(&mut self, v: usize) -> Result<(), String> {
        if self.view_rank.contains_key(&v) {
            return Ok(());
        }
        let rank = self.view_rank.len();
        self.view_rank.insert(v, rank);
        let view = def(self.doc, "bufferViews", v)?;
        self.refuse(view)?;
        let b = view_buffer(view).ok_or("a buffer view's buffer isn't one")?;
        if !self.buffer_asks.contains(&b) {
            let buffer = def(self.doc, "buffers", b)?;
            if let Some(t) = text(field(buffer, "type")).filter(|t| !t.is_empty() && *t != "arraybuffer") {
                return Err(format!("THREE.GLTFLoader: {t} buffer type is not supported."));
            }
            if matches!(field(buffer, "uri"), Value::Undefined) && b == 0 && !self.doc.glb {
                return Err("Cannot read properties of undefined (reading 'body')".into());
            }
            self.buffer_asks.push(b);
        }
        Ok(())
    }

    /// `loadMaterial(i)`'s textures, once a material: its slots in the order three assigns them
    /// (`assignTexture`), each texture asked for as it's met.
    pub(super) fn walk_material(&mut self, m: usize) -> Result<(), String> {
        if self.material_order.contains(&m) {
            return Ok(());
        }
        self.material_order.push(m);
        let md = def(self.doc, "materials", m)?;
        let unlit = obj(field(md, "extensions")).is_some_and(|e| field(e, "KHR_materials_unlit").truthy());
        if unlit && !self.doc.known.contains("KHR_materials_unlit") {
            // Thrown by `loadMaterial` before it asks for anything.
            return Err("Cannot read properties of undefined (reading 'getMaterialType')".into());
        }
        let pbr = obj(field(md, "pbrMetallicRoughness"));
        fn at<'m>(d: Option<&'m Map>, k: &str) -> Option<&'m Value> {
            d.map(|d| field(d, k)).filter(|v| !matches!(v, Value::Undefined))
        }
        let mut slots: Vec<(&'static str, &Value, Srgb)> = Vec::new();
        if let Some(t) = at(pbr, "baseColorTexture") {
            slots.push(("map", t, Srgb::Now));
        }
        if !unlit {
            if let Some(t) = at(pbr, "metallicRoughnessTexture") {
                slots.push(("metalnessMap", t, Srgb::No));
                slots.push(("roughnessMap", t, Srgb::No));
            }
            slots.extend(super::physical::slots(md));
            for (k, name, srgb) in [
                ("normalTexture", "normalMap", Srgb::No),
                ("occlusionTexture", "aoMap", Srgb::No),
                ("emissiveTexture", "emissiveMap", Srgb::Now),
            ] {
                if let Some(t) = at(Some(md), k) {
                    slots.push((name, t, srgb));
                }
            }
        }
        for (name, info, srgb) in slots {
            self.walk_slot(m, name, info, srgb)?;
        }
        Ok(())
    }

    /// `assignTexture(params, name, info)`: its texture asked for, and what to do with it after.
    pub(super) fn walk_slot(&mut self, m: usize, name: &'static str, info: &Value, srgb: Srgb) -> Result<(), String> {
        let info = obj(info).ok_or("Cannot read properties of undefined (reading 'index')")?;
        let texture = index(field(info, "index")).ok_or("Cannot read properties of undefined (reading 'source')")?;
        let keyed = self.walk_texture(texture)?;
        self.slots.push(MapSlot {
            material: m,
            name,
            keyed,
            tex_coord: field(info, "texCoord").clone(),
            transform: obj(field(info, "extensions"))
                .and_then(|e| obj(field(e, "KHR_texture_transform")))
                .filter(|_| self.doc.known.contains("KHR_texture_transform"))
                .cloned(),
            srgb,
        });
        Ok(())
    }

    /// `loadTexture(i)` (cached by index): `loadTextureImage`'s texture, one per picture and
    /// sampler (`(uri || bufferView) + ':' + sampler`).
    pub(super) fn walk_texture(&mut self, t: usize) -> Result<usize, String> {
        if let Some(&k) = self.texture_keys.get(&t) {
            return Ok(k);
        }
        let td = json_list(self.doc, "textures")
            .get(t)
            .and_then(obj)
            .ok_or("Cannot read properties of undefined (reading 'source')")?;
        self.refuse(td)?;
        let extension = |k: &str| obj(field(td, "extensions")).and_then(|e| obj(field(e, k)));
        if extension("KHR_texture_basisu").is_some()
            && list(field(&self.doc.json, "extensionsRequired")).iter().any(|e| e.is_str("KHR_texture_basisu"))
        {
            // LATCH's loader has no KTX2Loader; one that isn't required has a plain picture beside it.
            return Err("THREE.GLTFLoader: setKTX2Loader must be called before loading KTX2 textures".into());
        }
        // A WebP is asked for in place of the plain picture.
        let source = index(field(extension("EXT_texture_webp").unwrap_or(td), "source"));
        let sd = source
            .and_then(|s| json_list(self.doc, "images").get(s))
            .and_then(obj)
            .ok_or("Cannot read properties of undefined (reading 'uri')")?;
        let source = source.expect("found above");
        let uri = field(sd, "uri");
        let picture = if uri.truthy() { uri } else { field(sd, "bufferView") };
        let key = format!("{}:{}", to_js_string(picture), to_js_string(field(td, "sampler")));
        let k = match self.key_index.get(&key) {
            Some(&k) => k,
            None => {
                self.walk_source(source)?;
                self.keyed.push((t, source));
                self.key_index.insert(key, self.keyed.len() - 1);
                self.keyed.len() - 1
            }
        };
        self.texture_keys.insert(t, k);
        Ok(k)
    }

    /// `loadImageSource(i)`, once a picture: from its buffer view, else its URI.
    pub(super) fn walk_source(&mut self, s: usize) -> Result<(), String> {
        if self.pictures_asked.iter().any(|p| p.source == s) {
            return Ok(());
        }
        let sd = def(self.doc, "images", s)?;
        let how = match index(field(sd, "bufferView")) {
            Some(v) => {
                self.walk_view(v)?;
                let view = def(self.doc, "bufferViews", v)?;
                let buffer = view_buffer(view).ok_or("a buffer view's buffer isn't one")?;
                PictureFrom::View { view: v, buffer, mime: field(sd, "mimeType").clone() }
            }
            None if matches!(field(sd, "bufferView"), Value::Undefined)
                && matches!(field(sd, "uri"), Value::Undefined) =>
            {
                return Err(format!("THREE.GLTFLoader: Image {s} is missing URI and bufferView"));
            }
            None if !matches!(field(sd, "bufferView"), Value::Undefined) => {
                return Err("3D Model: a picture's buffer view isn't one".into());
            }
            None => PictureFrom::Uri(field(sd, "uri").clone()),
        };
        self.pictures_asked.push(PictureAsk { source: s, from: how });
        Ok(())
    }
}
