//! The 3D nodes (`registry/3d`): three.js objects built in the flow's [`Three`], drawn by the host's
//! 3D renderer ([`Gfx::three_render`]; three.c on the shader renderer's device, N9). What a node
//! builds is compared with what three.js built as threeDescribe.ts writes both.
//!
//! As in TypeScript, values reach three as the node has them: a control that isn't a number is
//! stored as it is (`position.set('2', …)`) and converted only where three computes with it.

use latch_core::gfx::ThreeDraw;
use latch_core::registry::{Parity, Ported};
use latch_core::three::{self, GroupNode, SceneNode, Three, color, handle, id_of};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::math::{cos, sin};
use latch_value::number::{js_max, js_min};
use latch_value::number::{js_round, number_to_string, to_js_string, to_number};
use latch_value::{Map, Value, js_add, strict_eq};

/// `userData` keys an Environment 3D node sets on a scene it lights or backs.
use latch_core::three::environment::{ENV_BACKGROUND, ENV_LIGHT};

/// `(ctx.inputs.get(id) as T) ?? (ctx.controls.get(id) as T) ?? fallback`: the raw value.
fn input_or_control(ctx: &Ctx<'_>, id: &str, fallback: Value) -> Value {
    match ctx.input(id) {
        v if !v.is_nullish() => v.clone(),
        _ => ctx.control_or(id, fallback),
    }
}

/// `(ctx.inputs.get(id) as T) ?? fallback`.
fn input_or(ctx: &Ctx<'_>, id: &str, fallback: Value) -> Value {
    match ctx.input(id) {
        v if !v.is_nullish() => v.clone(),
        _ => fallback,
    }
}

pub(crate) fn num(n: f64) -> Value {
    Value::Num(n)
}

// ── Scene 3D ───────────────────────────────────────────────────────────────────────────────────

/// `renderer.getOrCreateScene(nodeId).scene`: a scene with a black background, made once.
fn scene_of(three: &mut Three, node: &str) -> u32 {
    if let Some(s) = three.scenes.get(node) {
        return *s;
    }
    let s = three.make("Scene");
    if let Some(scene) = three.get_mut(s) {
        scene.set("background", color::object(color::from_hex(0.0)));
    }
    three.scenes.insert(node.to_owned(), s);
    s
}

/// `scene-3d` (registry/3d/scene-3d): the scene, holding what's wired in, a grid if asked, and two
/// lights of its own while nothing wired in lights it.
#[derive(Default)]
pub struct Scene3d;

impl Node for Scene3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let objects = ctx.input("objects").clone();
        let background = ctx.control_or("backgroundColor", Value::Str("#000000".into()));
        let show_grid = ctx.control_or("showGrid", Value::Bool(false));
        let three = ctx.shared::<Three>();
        let scene = scene_of(three, &id);

        // The background, in place; an Environment 3D node may own it instead.
        if let Some(s) = three.get_mut(scene)
            && !s.user_data().get(ENV_BACKGROUND).is_some_and(Value::truthy)
        {
            let bg = s.get("background");
            let rgb = match bg {
                Value::Object(m) if m.get("kind").is_some_and(|k| k.is_str("Color")) => {
                    color::set(color::of(m.get("rgb").unwrap_or(&Value::Undefined)), &background)
                }
                _ => color::new(&background),
            };
            s.set("background", color::object(rgb));
        }

        if !three.scene_nodes.contains_key(&id) {
            let ambient = three.make("AmbientLight");
            if let Some(a) = three.get_mut(ambient) {
                a.set("intensity", num(0.6));
            }
            let directional = three.make("DirectionalLight");
            if let Some(d) = three.get_mut(directional) {
                d.set("intensity", num(0.8));
                d.set_nums("position", &[5.0, 10.0, 7.0]);
            }
            three.scene_nodes.insert(id.clone(), SceneNode { grid: None, ambient, directional, current: Vec::new() });
        }
        let mut st = three.scene_nodes.get(&id).cloned().unwrap_or_else(|| unreachable!());

        if show_grid.truthy() && st.grid.is_none() {
            st.grid = Some(three.grid_helper(10.0, 10.0, f64::from(0x44_4444), f64::from(0x22_2222)));
        }
        if let Some(grid) = st.grid {
            if three.parent(grid) != Some(scene) {
                three.add(scene, grid);
            }
            if let Some(g) = three.get_mut(grid) {
                g.set("visible", show_grid.clone());
            }
        }

        let mut next: Vec<u32> = Vec::new();
        let mut has_light = false;
        if objects.truthy() {
            let list = match &objects {
                Value::Array(xs) => xs.to_vec(),
                v => vec![v.clone()],
            };
            for obj in &list {
                if let Some(o) = three.object(obj)
                    && !next.contains(&o)
                {
                    next.push(o);
                    if three.parent(o) != Some(scene) {
                        three.add(scene, o);
                    }
                    if three.get(o).is_some_and(three::Item::is_light) {
                        has_light = true;
                    }
                }
            }
        }
        // Detach what's no longer wired (still its own node's).
        for obj in std::mem::take(&mut st.current) {
            if !next.contains(&obj) && three.parent(obj) == Some(scene) {
                three.remove(scene, obj);
            }
        }
        st.current = next;

        let lit =
            has_light || three.get(scene).is_some_and(|s| s.user_data().get(ENV_LIGHT).is_some_and(Value::truthy));
        for light in [st.ambient, st.directional] {
            if three.parent(light) != Some(scene) {
                three.add(scene, light);
            }
            if let Some(l) = three.get_mut(light) {
                l.set("visible", Value::Bool(!lit));
            }
        }
        three.scene_nodes.insert(id, st);
        Ok(latch_core::outputs([("scene", handle(scene))]))
    }
}

// ── Primitives ─────────────────────────────────────────────────────────────────────────────────

/// A geometry parameter as three keeps it and the description writes it: as given, but an object
/// is its class name.
fn param(v: &Value) -> Value {
    let kind = match v {
        Value::Object(_) => "Object",
        Value::Bytes(_) => "Uint8Array",
        Value::F32(_) => "Float32Array",
        _ => return v.clone(),
    };
    let mut m = Map::new();
    m.insert("kind".into(), Value::Str(kind.into()));
    Value::object(m)
}

/// A parametric geometry of `kind`, its parameters in three's order (missing ones three's
/// defaults, from `defaults.json`).
fn geometry(three: &mut Three, kind: &str, given: &[Value]) -> u32 {
    let g = three.make(kind);
    if let Some(item) = three.get_mut(g)
        && let Value::Object(defaults) = item.get("parameters").clone()
    {
        let mut p = Map::new();
        for (i, (k, d)) in defaults.iter().enumerate() {
            p.insert(k.clone(), given.get(i).map_or_else(|| d.clone(), param));
        }
        item.set("parameters", Value::object(p));
    }
    g
}

/// `updatePrimitiveMesh` (registry/3d/shared.ts) with a parametric geometry of `kind`.
pub(crate) fn primitive(
    ctx: &mut Ctx<'_>,
    key: String,
    kind: &str,
    params: &[Value],
    double_sided: bool,
) -> Result<Outputs, NodeError> {
    primitive_with(ctx, key, double_sided, |three| Ok(geometry(three, kind, params)))
}

/// `updatePrimitiveMesh` (registry/3d/shared.ts): the node's mesh, its geometry made (`make`) only
/// when `key` (its parameters) changes, its material the wired one or its own default (whose
/// colour follows the control), moved to the wired position. A `make` that fails leaves the
/// material made and the mesh as it was, as a `makeGeometry` that throws does.
pub(crate) fn primitive_with(
    ctx: &mut Ctx<'_>,
    key: String,
    double_sided: bool,
    make: impl FnOnce(&mut Three) -> Result<u32, NodeError>,
) -> Result<Outputs, NodeError> {
    let id = ctx.node_id.to_owned();
    let hex = ctx.control_or("color", Value::Str("#808080".into()));
    let wired = ctx.input("material").clone();
    let pos: Vec<Value> = ["posX", "posY", "posZ"].iter().map(|p| input_or(ctx, p, num(0.0))).collect();
    let three = ctx.shared::<Three>();

    let default = match three.primitive_materials.get(&id) {
        Some(m) => {
            let m = *m;
            if let Some(mat) = three.get_mut(m)
                && !strict_eq(mat.user_data().get("colorHex").unwrap_or(&Value::Undefined), &hex)
            {
                let c = color::set(color::of(mat.get("color")), &hex);
                mat.set("color", color::value(c));
                mat.set_user_data("colorHex", hex.clone());
            }
            m
        }
        None => {
            // `parseInt(colorHex.replace('#', ''), 16)`.
            let Value::Str(s) = &hex else { return Err(NodeError::new("colorHex.replace is not a function")) };
            let hex_num = latch_value::number::parse_int(&s.replacen('#', "", 1), 16.0);
            let m = three.make("MeshStandardMaterial");
            if let Some(mat) = three.get_mut(m) {
                mat.set("color", color::value(color::from_hex(hex_num)));
                mat.set("roughness", num(0.5));
                mat.set("metalness", num(0.0));
                mat.set("side", num(if double_sided { 2.0 } else { 0.0 }));
                mat.set_user_data("colorHex", hex.clone());
            }
            three.primitive_materials.insert(id.clone(), m);
            m
        }
    };
    let material = three.material(&wired).unwrap_or(default);

    let mesh = match three.node_objects.get(&id).copied().filter(|m| three.get(*m).is_some_and(|i| i.kind == "Mesh")) {
        None => {
            let g = make(three)?;
            let mesh = three.make("Mesh");
            if let Some(m) = three.get_mut(mesh) {
                m.set("geometry", handle(g));
                m.set("material", handle(material));
                m.set("castShadow", Value::Bool(true));
                m.set("receiveShadow", Value::Bool(true));
            }
            three.node_objects.insert(id.clone(), mesh);
            three.geo_keys.insert(id, key);
            mesh
        }
        Some(mesh) => {
            if three.geo_keys.get(&id) != Some(&key) {
                let old = three.get(mesh).and_then(|m| id_of(m.get("geometry")));
                let g = make(three)?;
                if let Some(m) = three.get_mut(mesh) {
                    m.set("geometry", handle(g));
                }
                if let Some(old) = old {
                    three.free(old);
                }
                three.geo_keys.insert(id, key);
            }
            if let Some(m) = three.get_mut(mesh)
                && id_of(m.get("material")) != Some(material)
            {
                m.set("material", handle(material));
            }
            mesh
        }
    };
    if let Some(m) = three.get_mut(mesh) {
        m.set_vec("position", &pos);
    }
    Ok(latch_core::outputs([("object", handle(mesh))]))
}

/// The parameters' key (`${a}|${b}|…`).
fn key(vs: &[Value]) -> String {
    vs.iter().map(to_js_string).collect::<Vec<_>>().join("|")
}

#[derive(Default)]
pub struct Box3d;

impl Node for Box3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let p: Vec<Value> = [("width", 1.0), ("height", 1.0), ("depth", 1.0)]
            .iter()
            .map(|(k, d)| input_or_control(ctx, k, num(*d)))
            .collect();
        primitive(ctx, key(&p), "BoxGeometry", &p, false)
    }
}

#[derive(Default)]
pub struct Sphere3d;

impl Node for Sphere3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let p = vec![
            input_or_control(ctx, "radius", num(0.5)),
            ctx.control_or("widthSegments", num(32.0)),
            ctx.control_or("heightSegments", num(16.0)),
        ];
        primitive(ctx, key(&p), "SphereGeometry", &p, false)
    }
}

#[derive(Default)]
pub struct Plane3d;

impl Node for Plane3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let p = vec![input_or_control(ctx, "width", num(1.0)), input_or_control(ctx, "height", num(1.0))];
        primitive(ctx, key(&p), "PlaneGeometry", &p, true)
    }
}

#[derive(Default)]
pub struct Cylinder3d;

impl Node for Cylinder3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let p = vec![
            input_or_control(ctx, "radiusTop", num(0.5)),
            input_or_control(ctx, "radiusBottom", num(0.5)),
            input_or_control(ctx, "height", num(1.0)),
            ctx.control_or("radialSegments", num(32.0)),
        ];
        primitive(ctx, key(&p), "CylinderGeometry", &p, false)
    }
}

#[derive(Default)]
pub struct Torus3d;

impl Node for Torus3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let p = vec![
            input_or_control(ctx, "radius", num(0.5)),
            input_or_control(ctx, "tube", num(0.2)),
            ctx.control_or("radialSegments", num(16.0)),
            ctx.control_or("tubularSegments", num(100.0)),
        ];
        primitive(ctx, key(&p), "TorusGeometry", &p, false)
    }
}

// ── Transform 3D ───────────────────────────────────────────────────────────────────────────────

/// `transform-3d`: moves, turns (degrees, XYZ) and scales the object it's given, in place, and
/// hands it on with the numbers it used.
#[derive(Default)]
pub struct Transform3d;

impl Node for Transform3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let object = ctx.input("object").clone();
        if !object.truthy() {
            return Ok(latch_core::outputs([("object", Value::Null), ("transform", Value::Null)]));
        }
        let read = |ks: [&str; 3], d: f64| ks.map(|k| input_or_control(ctx, k, num(d)));
        let pos = read(["posX", "posY", "posZ"], 0.0);
        let rot = read(["rotX", "rotY", "rotZ"], 0.0);
        let scale = read(["scaleX", "scaleY", "scaleZ"], 1.0);
        let three = ctx.shared::<Three>();
        // `object.position.set(…)` on anything but an object: its `position` is undefined.
        let Some(o) = three.object(&object) else {
            return Err(NodeError::new("Cannot read properties of undefined (reading 'set')"));
        };
        if let Some(item) = three.get_mut(o) {
            item.set_vec("position", &pos);
            // `rotation.set(degToRad(x), …)`, which sets the quaternion from the Euler angles.
            item.set_rotation(rot.each_ref().map(|r| num(to_number(r) * (std::f64::consts::PI / 180.0))));
            item.set_vec("scale", &scale);
        }
        let xyz = |v: &[Value; 3]| {
            let mut m = Map::new();
            for (k, x) in ["x", "y", "z"].iter().zip(v) {
                m.insert((*k).into(), x.clone());
            }
            Value::object(m)
        };
        let mut t = Map::new();
        t.insert("position".into(), xyz(&pos));
        t.insert("rotation".into(), xyz(&rot));
        t.insert("scale".into(), xyz(&scale));
        Ok(latch_core::outputs([("object", object), ("transform", Value::object(t))]))
    }
}

// ── Render 3D ──────────────────────────────────────────────────────────────────────────────────

/// A canvas side as a browser takes `canvas.width = v` (WebIDL's unsigned long, then the
/// reflection's default past 2^31 - 1), after the renderer's `Math.floor(v * pixelRatio)`.
fn canvas_side(v: &Value, default: f64) -> f64 {
    let n = to_number(v).floor();
    let u = if n.is_finite() { ((n % 4_294_967_296.0) + 4_294_967_296.0) % 4_294_967_296.0 } else { 0.0 };
    if u > 2_147_483_647.0 { default } else { u }
}

/// `ThreeRenderer.applyAspect`: the camera's projection matched to the output's shape.
fn apply_aspect(three: &mut Three, camera: u32, width: &Value, height: &Value) {
    let (w, h) = (to_number(width), to_number(height));
    // `!(width > 0) || !(height > 0)`.
    if w.is_nan() || w <= 0.0 || h.is_nan() || h <= 0.0 {
        return;
    }
    let aspect = w / h;
    let Some(c) = three.get_mut(camera) else { return };
    match c.kind.as_str() {
        // Set only if it differs, which leaves the same aspect either way.
        "PerspectiveCamera" => c.set("aspect", num(aspect)),
        "OrthographicCamera" => {
            let ud = c.user_data();
            if !strict_eq(ud.get("aspect").unwrap_or(&Value::Undefined), &num(aspect)) {
                c.set_user_data("aspect", num(aspect));
                let size = match ud.get("orthoSize") {
                    Some(s) if !s.is_nullish() => s.clone(),
                    _ => c.get("top").clone(),
                };
                let s = to_number(&size);
                c.set("left", num(-s * aspect));
                c.set("right", num(s * aspect));
                c.set("top", size);
                c.set("bottom", num(-s));
            }
        }
        _ => {}
    }
}

/// three's tone mapping constants, by Render 3D's names (`TONE_MAPPINGS`).
fn tone_mapping(mode: &Value) -> (&'static str, f64) {
    // `String(get('toneMapping') ?? 'none')`, then `mode in TONE_MAPPINGS` (an object's inherited
    // names count there, and give a value no recording can hold: those are taken as none).
    let mode = if mode.is_nullish() { "none".to_owned() } else { to_js_string(mode) };
    match mode.as_str() {
        "aces" => ("aces", 4.0),
        "agx" => ("agx", 6.0),
        "neutral" => ("neutral", 7.0),
        _ => ("none", 0.0),
    }
}

/// `readPostFx` (services/visual/postfx.ts): the effects on, each with its settings as `PostFx`
/// gives them to three (`None` with none on: tone mapping alone is the renderer's).
fn post_effects(ctx: &Ctx<'_>, width: &Value, height: &Value) -> Option<latch_core::gfx::PostEffects> {
    // `Number(get(id))`, or the default where that isn't finite.
    let num = |k: &str, d: f64| {
        let v = to_number(ctx.control(k));
        if v.is_finite() { v } else { d }
    };
    let on = matches!(ctx.control("effects"), Value::Bool(true));
    let is = |k: &str| on && matches!(ctx.control(k), Value::Bool(true));
    let (ao, dof, bloom, vignette) = (is("ao"), is("dof"), is("bloom"), is("vignette"));
    if !(ao || dof || bloom || vignette) {
        return None;
    }
    Some(latch_core::gfx::PostEffects {
        size: [width.clone(), height.clone()],
        ao: ao.then(|| [js_max(0.01, num("aoRadius", 0.5)), js_min(1.0, js_max(0.0, num("aoIntensity", 1.0)))]),
        dof: dof.then(|| {
            [
                js_max(0.01, num("focus", 5.0)),
                js_max(0.0, num("aperture", 0.5)) / 1000.0,
                js_max(0.0, num("maxBlur", 0.01)),
                to_number(width) / to_number(height),
            ]
        }),
        bloom: bloom.then(|| [num("bloomStrength", 0.8), num("bloomRadius", 0.4), num("bloomThreshold", 0.8)]),
        vignette: vignette.then(|| js_max(0.0, num("vignetteAmount", 1.0))),
    })
}

fn xr_status(ctx: &mut Ctx<'_>, node: &str) -> Value {
    let said = ctx.net().and_then(|n| n.gfx()).map(|g| g.three_xr(node));
    Value::Str(said.unwrap_or_else(|| latch_core::gfx::NO_XR.to_owned()))
}

/// `render-3d`: the scene through the camera, into the node's texture (or a render target that
/// keeps depth, for Include Depth).
#[derive(Default)]
pub struct Render3d {
    /// Its id once it has run: what the host keeps its draws by.
    owner: String,
}

impl Node for Render3d {
    fn dispose(&mut self, net: &mut dyn latch_core::net::Net) {
        if let Some(gfx) = net.gfx() {
            gfx.three_end(&self.owner);
        }
    }

    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        self.owner.clone_from(&id);
        let scene = ctx.input("scene").clone();
        let camera = ctx.input("camera").clone();
        // Asked after the draw: a headset's session starts from what is drawn.
        let nothing = |ctx: &mut Ctx<'_>| {
            if let Some(gfx) = ctx.net().and_then(|n| n.gfx()) {
                gfx.three_end(&id);
            }
            let xr = xr_status(ctx, &id);
            Ok(latch_core::outputs([("texture", Value::Null), ("depth", Value::Null), ("xr", xr)]))
        };
        if !scene.truthy() || !camera.truthy() {
            return nothing(ctx);
        }
        let width = ctx.control_or("width", num(512.0));
        let height = ctx.control_or("height", num(512.0));
        let include_depth = ctx.control_or("includeDepth", Value::Bool(false)).truthy();
        // `readPostFx`: the tone mapping, its exposure, and the effects (Effects on, and one of them).
        let (mode, tone) = tone_mapping(ctx.control("toneMapping"));
        let exposure = {
            let v = to_number(ctx.control("exposure"));
            latch_value::number::js_max(0.0, if v.is_finite() { v } else { 1.0 })
        };
        let fx = post_effects(ctx, &width, &height);
        let effects = fx.is_some();
        // Characters apply this frame's pose and face now, not after the draw.
        ctx.shared::<Three>().update_avatars();

        let (three, net, _) = ctx.shared_net::<Three>();
        let gfx = net.and_then(|n| n.gfx());
        let (Some(s), Some(c)) = (three.object(&scene), three.object(&camera)) else {
            // three draws nothing for what isn't a scene and a camera.
            return nothing(ctx);
        };
        let Some(gfx) = gfx else { return nothing(ctx) };

        three.draw_updates_matrices(s, c);
        // `ThreeRenderer.render`: into the node's render target, which keeps depth.
        let target_draw = |three: &mut Three, gfx: &mut dyn latch_core::gfx::Gfx| {
            let key = format!("{id}_{}_{}_true", to_js_string(&width), to_js_string(&height));
            let name = three.render_target(&id, &key);
            apply_aspect(three, c, &width, &height);
            let draw = ThreeDraw {
                three,
                owner: &id,
                scene: s,
                camera: c,
                target: Some((name, width.clone(), height.clone(), true)),
                size: [width.clone(), height.clone()],
                asked: [width.clone(), height.clone()],
                tone_mapping: 0.0,
                exposure: 1.0,
                effects: None,
            };
            gfx.three_render(&draw)
        };

        let mut out: Vec<(&str, Value)> = Vec::new();
        if include_depth && (effects || mode != "none") {
            let drawn = target_draw(three, gfx);
            out.push(("depth", drawn.and_then(|(_, d)| d).unwrap_or(Value::Null)));
        }
        if include_depth && !effects && mode == "none" {
            let drawn = target_draw(three, gfx);
            out.push(("texture", drawn.as_ref().map_or(Value::Null, |(t, _)| t.clone())));
            out.push(("depth", drawn.and_then(|(_, d)| d).unwrap_or(Value::Null)));
        } else {
            // `renderToCanvas`: the shared canvas sized to the output; the draw copied into the
            // node's own canvas, which is the draw's texture here; through the effects if any are on.
            let size = [num(canvas_side(&width, 300.0)), num(canvas_side(&height, 150.0))];
            apply_aspect(three, c, &width, &height);
            let draw = ThreeDraw {
                three,
                owner: &id,
                scene: s,
                camera: c,
                target: None,
                size,
                asked: [width, height],
                tone_mapping: tone,
                exposure,
                effects: fx,
            };
            let drawn = gfx.three_render(&draw);
            out.push(("texture", drawn.map_or(Value::Null, |(t, _)| t)));
            if !include_depth {
                out.push(("depth", Value::Null));
            }
        }
        out.push(("xr", xr_status(ctx, &id)));
        Ok(out.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
    }
}

// ── Camera 3D ──────────────────────────────────────────────────────────────────────────────────

/// What `@hackbuild/cameras` (0.1.3) needs of `Math`: V8's are fdlibm's, these musl's (a few ulps).
use latch_value::math::{atan2, exp};

/// `damp(from, to, rate, dt)`: frame-rate independent easing.
fn damp(from: f64, to: f64, rate: f64, dt: f64) -> f64 {
    to + (from - to) * exp(-rate * dt)
}

/// The camera-like object a rig writes (`recorder()` in camera-3d): a position and the point it
/// looks at, values as the rig computed them (strings where JavaScript concatenated).
#[derive(Debug, Clone)]
struct Rec {
    position: [Value; 3],
    target: [Value; 3],
}

impl Default for Rec {
    fn default() -> Self {
        Rec { position: [num(0.0), num(0.0), num(0.0)], target: [num(0.0), num(0.0), num(0.0)] }
    }
}

/// `orbitPosition(target, yaw, pitch, dist)`: `[x, y, z]`, `y` by `+` (a string target
/// concatenates).
fn orbit_position(target: &[Value; 3], yaw: f64, pitch: f64, dist: f64) -> [Value; 3] {
    let cp = cos(pitch);
    [
        num(to_number(&target[0]) - sin(yaw) * cp * dist),
        js_add(&target[1], &num(sin(pitch) * dist)),
        num(to_number(&target[2]) - cos(yaw) * cp * dist),
    ]
}

/// `Shake`: seeded value noise on three axes, its amplitude dying away.
#[derive(Debug, Clone)]
struct Shake {
    seed: f64,
    amp: f64,
    t: f64,
    a: Option<[f64; 3]>,
    b: [f64; 3],
}

impl Shake {
    const FREQUENCY: f64 = 18.0;
    const DECAY: f64 = 6.0;

    /// The node's stream: `1 + (hash(nodeId) >>> 0) % 2147483646`, then Park–Miller.
    fn new(node: &str) -> Shake {
        let mut h: i32 = 7;
        for c in node.chars() {
            // `c.charCodeAt(0)` of each code point: its first UTF-16 unit.
            let mut units = [0u16; 2];
            let unit = c.encode_utf16(&mut units)[0];
            h = h.wrapping_mul(31).wrapping_add(i32::from(unit));
        }
        let seed = 1.0 + f64::from(h as u32) % 2_147_483_646.0;
        Shake { seed, amp: 0.0, t: 0.0, a: None, b: [0.0; 3] }
    }

    fn rng(&mut self) -> f64 {
        self.seed = (self.seed * 16807.0) % 2_147_483_647.0;
        self.seed / 2_147_483_647.0
    }

    fn knot(&mut self) -> [f64; 3] {
        let x = self.rng() * 2.0 - 1.0;
        let y = self.rng() * 2.0 - 1.0;
        let z = self.rng() * 2.0 - 1.0;
        [x, y, z]
    }

    fn kick(&mut self, amplitude: f64, max: f64) {
        self.amp = latch_value::number::js_min(max, self.amp + amplitude);
    }

    fn step(&mut self, dt: f64) -> [f64; 3] {
        if self.amp == 0.0 {
            return [0.0; 3];
        }
        if self.a.is_none() {
            self.a = Some(self.knot());
            self.b = self.knot();
            self.t = 0.0;
        }
        self.t += dt * Self::FREQUENCY;
        while self.t >= 1.0 {
            self.a = Some(self.b);
            self.b = self.knot();
            self.t -= 1.0;
        }
        let (a, b, f) = (self.a.unwrap_or_default(), self.b, self.t);
        let s = f * f * (3.0 - 2.0 * f);
        let out = [0, 1, 2].map(|k| (a[k] + (b[k] - a[k]) * s) * self.amp);
        self.amp *= exp(-Self::DECAY * dt);
        if self.amp < 1e-4 {
            self.amp = 0.0;
            self.a = None;
        }
        out
    }
}

/// `Follow` (its options as camera-3d leaves them): trails a target, turning with it.
#[derive(Debug, Clone)]
struct Follow {
    distance: f64,
    target: Option<[f64; 3]>,
    yaw: f64,
    dist: f64,
}

impl Follow {
    const PITCH: f64 = 0.35;
    const LOOK_HEIGHT: f64 = 1.2;
    const SMOOTHING: f64 = 8.0;
    const YAW_SMOOTHING: f64 = 4.0;

    fn update(&mut self, rec: &mut Rec, p: [f64; 3], heading: f64, dt: f64, snap: bool) {
        let look = [p[0], p[1] + Self::LOOK_HEIGHT, p[2]];
        match &mut self.target {
            Some(t) if !snap => {
                for i in 0..3 {
                    t[i] = damp(t[i], look[i], Self::SMOOTHING, dt);
                }
                let d = atan2(sin(heading - self.yaw), cos(heading - self.yaw));
                self.yaw += d * (1.0 - exp(-Self::YAW_SMOOTHING * dt));
            }
            _ => {
                self.target = Some(look);
                self.yaw = heading;
            }
        }
        let want = self.distance;
        self.dist = if want < self.dist || snap { want } else { damp(self.dist, want, 2.0, dt) };
        let t = self.target.unwrap_or(look);
        rec.position = orbit_position(&t.map(num), self.yaw, Self::PITCH, self.dist);
        rec.target = t.map(num);
    }
}

/// A camera's rig (`Rig` in camera-3d): its mode, rigs made as first used, and its shake.
#[derive(Debug, Clone)]
struct Rig {
    mode: String,
    rec: Rec,
    follow: Option<Follow>,
    spin: f64,
    snapped: bool,
    shake: Shake,
}

const DEG: f64 = std::f64::consts::PI / 180.0;

/// `camera-3d`: a perspective or orthographic camera, placed by its mode (fixed, orbit, follow,
/// first person) and shaken on a trigger. The audio listener (3D Panner) isn't native yet.
#[derive(Default)]
pub struct Camera3d {
    rig: Option<Rig>,
}

impl Camera3d {
    /// `applyMode`: where the mode puts the camera this frame, position and target.
    fn apply_mode(&mut self, ctx: &mut Ctx<'_>, pos: [Value; 3], target: [Value; 3]) -> ([Value; 3], [Value; 3]) {
        let mode = ctx.str("mode", "fixed");
        let dt = latch_value::number::js_max(0.0, latch_value::number::js_min(0.1, ctx.delta_time));
        let rig = self.rig.get_or_insert_with(|| Rig {
            mode: String::new(),
            rec: Rec::default(),
            follow: None,
            spin: 0.0,
            snapped: false,
            shake: Shake::new(ctx.node_id),
        });
        if rig.mode != mode {
            rig.mode.clone_from(&mode);
            rig.snapped = false;
        }
        let yaw = (ctx.num("yaw", 0.0) + 180.0) * DEG;
        let pitch = ctx.num("pitch", 20.0) * DEG;
        let distance = latch_value::number::js_max(0.1, ctx.num("distance", 6.0));
        let (mut pos3, mut tgt3) = (pos.clone(), target.clone());
        match mode.as_str() {
            "orbit" => {
                rig.spin = (rig.spin + ctx.num("autoRotate", 0.0) * DEG * dt) % (std::f64::consts::PI * 2.0);
                let o_yaw = yaw + rig.spin;
                let o_pitch = latch_value::number::js_max(-1.5, latch_value::number::js_min(1.5, pitch));
                // `Orbit.apply()`, its limits set wide open.
                rig.rec.position = orbit_position(&target, o_yaw, o_pitch, distance);
                rig.rec.target = target.clone();
                pos3 = rig.rec.position.clone();
                tgt3 = rig.rec.target.clone();
            }
            "follow" => {
                let follow = ctx.input("follow").clone();
                let three = ctx.shared::<Three>();
                if let Some(o) = three.object(&follow) {
                    let (p, q) = three.world_pose(o);
                    let heading = three::math::euler_yxz_from_quat(q)[1];
                    let snap = !rig.snapped;
                    let f = rig.follow.get_or_insert(Follow { distance: 4.0, target: None, yaw: 0.0, dist: 4.0 });
                    f.distance = distance;
                    f.update(&mut rig.rec, p, heading, dt, snap);
                    rig.snapped = true;
                    pos3 = rig.rec.position.clone();
                    tgt3 = rig.rec.target.clone();
                }
            }
            "first-person" => {
                // `FirstPerson.place`, with no head offset: the eye is at Position.
                let d = [sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch)];
                let p = [
                    js_add(&pos[0], &num(d[0] * 0.0)),
                    js_add(&js_add(&pos[1], &num(0.0)), &num(d[1] * 0.0)),
                    js_add(&pos[2], &num(d[2] * 0.0)),
                ];
                rig.rec.target = [js_add(&p[0], &num(d[0])), js_add(&p[1], &num(d[1])), js_add(&p[2], &num(d[2]))];
                rig.rec.position = p;
                pos3 = rig.rec.position.clone();
                tgt3 = rig.rec.target.clone();
            }
            _ => {}
        }
        // Shake moves the eye, not where it looks.
        let kick = ctx.trig("shake");
        let rig = self.rig.as_mut().unwrap_or_else(|| unreachable!());
        if kick {
            let amount =
                latch_value::number::js_min(5.0, latch_value::number::js_max(0.0, ctx.num("shakeAmount", 0.3)));
            rig.shake.kick(amount, 5.0);
        }
        let jolt = rig.shake.step(dt);
        ([0, 1, 2].map(|i| js_add(&pos3[i], &num(jolt[i]))), tgt3)
    }
}

impl Node for Camera3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let ty = ctx.control_or("type", Value::Str("perspective".into()));
        let fov = ctx.control_or("fov", num(50.0));
        let near = ctx.control_or("near", num(0.1));
        let far = ctx.control_or("far", num(1000.0));
        let ortho_size = ctx.control_or("orthoSize", num(5.0));
        let pick = |ks: [(&str, f64); 3]| ks.map(|(k, d)| input_or_control(ctx, k, num(d)));
        let pos = pick([("posX", 0.0), ("posY", 2.0), ("posZ", 5.0)]);
        let target = pick([("targetX", 0.0), ("targetY", 0.0), ("targetZ", 0.0)]);
        let (pos, target) = self.apply_mode(ctx, pos, target);
        let target_n = target.each_ref().map(to_number);
        let three = ctx.shared::<Three>();

        let existing = three.cameras.get(&id).cloned();
        let camera = match existing {
            Some((c, made)) if strict_eq(&made, &ty) => {
                // `updateCamera`.
                if let Some(cam) = three.get_mut(c) {
                    if ty.is_str("perspective") && cam.kind == "PerspectiveCamera" {
                        cam.set("fov", fov);
                        cam.set("near", near);
                        cam.set("far", far);
                    } else if ty.is_str("orthographic") && cam.kind == "OrthographicCamera" {
                        let aspect = match cam.user_data().get("aspect") {
                            Some(a) if !a.is_nullish() => a.clone(),
                            _ => num(1.0),
                        };
                        cam.set_user_data("orthoSize", ortho_size.clone());
                        let (s, a) = (to_number(&ortho_size), to_number(&aspect));
                        cam.set("left", num(-s * a));
                        cam.set("right", num(s * a));
                        cam.set("top", ortho_size);
                        cam.set("bottom", num(-s));
                        cam.set("near", near);
                        cam.set("far", far);
                    }
                    cam.set_vec("position", &pos);
                }
                c
            }
            old => {
                if let Some((old, _)) = old {
                    three.free(old);
                }
                let c = if ty.is_str("perspective") {
                    let c = three.make("PerspectiveCamera");
                    if let Some(cam) = three.get_mut(c) {
                        cam.set("fov", fov);
                        cam.set("aspect", num(1.0));
                        cam.set("near", near);
                        cam.set("far", far);
                    }
                    c
                } else {
                    let c = three.make("OrthographicCamera");
                    let s = to_number(&ortho_size);
                    if let Some(cam) = three.get_mut(c) {
                        cam.set("left", num(-s));
                        cam.set("right", num(s));
                        cam.set("top", ortho_size.clone());
                        cam.set("bottom", num(-s));
                        cam.set("near", near);
                        cam.set("far", far);
                        cam.set_user_data("orthoSize", ortho_size);
                    }
                    c
                };
                if let Some(cam) = three.get_mut(c) {
                    cam.set_vec("position", &pos);
                }
                three.cameras.insert(id, (c, ty));
                c
            }
        };
        three.look_at(camera, target_n);
        Ok(latch_core::outputs([("camera", handle(camera))]))
    }

    fn dispose(&mut self, _net: &mut dyn latch_core::net::Net) {
        self.rig = None;
    }
}

// ── Material 3D ────────────────────────────────────────────────────────────────────────────────

/// `wiredColorHex` (registry/3d/shared.ts): a wired colour as `#rrggbb` ("#abc", "ABCDEF", an
/// `[r, g, b]` array or `{ r, g, b }`, 0–1 or whole 0–255), or `None`.
pub fn wired_color_hex(v: &Value) -> Option<String> {
    let rgb: Vec<Value> = match v {
        Value::Str(s) => {
            // `/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i` on the trimmed string.
            let t = latch_value::number::js_trim(s);
            let h = t.strip_prefix('#').unwrap_or(t);
            if !(h.len() == 3 || h.len() == 6) || !h.bytes().all(|b| b.is_ascii_hexdigit()) {
                return None;
            }
            let h: String = if h.len() == 3 { h.chars().flat_map(|c| [c, c]).collect() } else { h.to_owned() };
            return Some(format!("#{}", h.to_ascii_lowercase()));
        }
        Value::Array(a) if a.len() >= 3 => a[..3].to_vec(),
        Value::Object(o) => match (o.get("r"), o.get("g"), o.get("b")) {
            (Some(r), Some(g), Some(b)) => vec![r.clone(), g.clone(), b.clone()],
            _ => return None,
        },
        _ => return None,
    };
    let n: Vec<f64> = rgb.iter().map(to_number).collect();
    if n.iter().any(|x| !x.is_finite()) {
        return None;
    }
    let whole = n.iter().any(|x| *x > 1.0) && n.iter().all(|x| x.fract() == 0.0);
    let scale = if whole { 1.0 } else { 255.0 };
    let hex = |x: f64| {
        let c = latch_value::number::js_round(0f64.max(255f64.min(x * scale)));
        format!("{:02x}", c as u32)
    };
    Some(format!("#{}", n.iter().map(|x| hex(*x)).collect::<String>()))
}

/// `parseInt(hex.replace('#', ''), 16)`, or the error a value with no `replace` throws.
fn hex_number(v: &Value, name: &str) -> Result<f64, NodeError> {
    match v {
        Value::Str(s) => Ok(latch_value::number::parse_int(&s.replacen('#', "", 1), 16.0)),
        _ => Err(NodeError::new(format!("{name}.replace is not a function"))),
    }
}

/// `THREE.FrontSide`, `BackSide` or `DoubleSide` from Material 3D's Side.
fn side_of(v: &Value) -> f64 {
    if v.is_str("back") {
        1.0
    } else if v.is_str("double") {
        2.0
    } else {
        0.0
    }
}

/// The map slots, in the order Material 3D reads them.
const MAP_SLOTS: [(&str, &str); 4] = [
    ("colorMap", "map"),
    ("normalMap", "normalMap"),
    ("roughnessMap", "roughnessMap"),
    ("metalnessMap", "metalnessMap"),
];

/// `convertToThreeTexture(input, `${nodeId}_${slot}`, nodeId)` for a texture on a wire. A camera's
/// texture (`video`, the `<video>` it holds) is the slot's `VideoTexture` of the video, made once
/// (linear filters, RGBA, sRGB) and flagged for upload only when its video changes. Any other
/// texture (a render's output) is read back into the slot's canvas, and the slot's
/// `CanvasTexture` shows it (made once per slot, flagged for upload each call). Anything else
/// falsy or not a texture is no map.
///
/// A drawn canvas, data or image texture (the app's own `CanvasTexture` or the texture itself)
/// is taken as a render's here: no shipped flow wires one into a material, and the grid has only
/// renders, so nothing checks them yet.
pub(crate) fn map_texture(
    three: &mut Three,
    node: &str,
    slot: &'static str,
    v: &Value,
    video: Option<&Value>,
) -> Option<u32> {
    if !v.truthy() || latch_core::gfx::texture_name(v).is_none() {
        return None;
    }
    let kind = if video.is_some() { "VideoTexture" } else { "CanvasTexture" };
    let existing = three
        .node_textures
        .get(node)
        .and_then(|ts| ts.iter().find(|(s, t)| *s == slot && three.get(*t).is_some_and(|t| t.kind == kind)))
        .map(|(_, t)| *t);
    if let Some(video) = video {
        let t = existing.unwrap_or_else(|| {
            let t = three.make("VideoTexture");
            if let Some(tex) = three.get_mut(t) {
                tex.set("image", video.clone());
                tex.set("colorSpace", Value::Str("srgb".into()));
            }
            three.node_textures.entry(node.to_owned()).or_default().push((slot, t));
            t
        });
        if let Some(tex) = three.get_mut(t) {
            if !latch_value::strict_eq(tex.get("image"), video) {
                tex.set("image", video.clone());
                let version = to_number(tex.get("version")) + 1.0;
                tex.set("version", num(version));
            }
            // Not three's: which renderer texture the video shows natively (a camera's frames
            // are uploaded into its texture), for the GPU host to sample. Never described.
            tex.set("cameraTexture", v.clone());
        }
        return Some(t);
    }
    let t = existing.unwrap_or_else(|| {
        let t = three.make("CanvasTexture");
        three.node_textures.entry(node.to_owned()).or_default().push((slot, t));
        t
    });
    if let Some(tex) = three.get_mut(t) {
        tex.set("image", v.clone());
        // `needsUpdate = true`: `version++`.
        let version = to_number(tex.get("version")) + 1.0;
        tex.set("version", num(version));
    }
    Some(t)
}

/// What Material 3D gives its material, as the app's `MaterialParams`.
struct MaterialParams {
    color: f64,
    metalness: Value,
    roughness: Value,
    opacity: Value,
    wireframe: Value,
    side: f64,
    emissive: f64,
    emissive_intensity: Value,
    maps: [Option<u32>; 4],
}

impl MaterialParams {
    /// `opacity < 1` (a number compared with a number, so the value through `ToNumber`).
    fn transparent(&self) -> Value {
        Value::Bool(to_number(&self.opacity) < 1.0)
    }
}

/// The `<video>` a camera's texture `v` holds (its `image`), as the renderer knows it.
pub(crate) fn texture_video(ctx: &mut Ctx<'_>, v: &Value) -> Option<Value> {
    ctx.net()?.gfx()?.texture_video(v)
}

fn map_value(t: Option<u32>) -> Value {
    t.map_or(Value::Null, handle)
}

/// `ThreeRenderer.createMaterial`: a new material of the type, given what each type takes
/// (`setValues`: a colour is set, anything else assigned as it is; an absent map is skipped).
fn create_material(three: &mut Three, ty: &Value, p: &MaterialParams) -> u32 {
    let kind = if ty.is_str("basic") {
        "MeshBasicMaterial"
    } else if ty.is_str("phong") {
        "MeshPhongMaterial"
    } else if ty.is_str("physical") {
        "MeshPhysicalMaterial"
    } else {
        "MeshStandardMaterial"
    };
    let m = three.make(kind);
    let transparent = p.transparent();
    let Some(mat) = three.get_mut(m) else { return m };
    mat.set("color", color::value(color::from_hex(p.color)));
    let pbr = kind == "MeshStandardMaterial" || kind == "MeshPhysicalMaterial";
    if pbr {
        mat.set("metalness", p.metalness.clone());
        mat.set("roughness", p.roughness.clone());
    }
    mat.set("opacity", p.opacity.clone());
    mat.set("transparent", transparent);
    mat.set("wireframe", p.wireframe.clone());
    mat.set("side", num(p.side));
    // Basic takes the colour map; Phong the normal map too; Standard and Physical all four.
    let slots = if pbr {
        4
    } else if kind == "MeshPhongMaterial" {
        2
    } else {
        1
    };
    for (i, (_, key)) in MAP_SLOTS.iter().enumerate().take(slots) {
        if let Some(t) = p.maps[i] {
            mat.set(key, handle(t));
        }
    }
    if pbr {
        mat.set("emissive", color::value(color::from_hex(p.emissive)));
        mat.set("emissiveIntensity", p.emissive_intensity.clone());
    }
    m
}

/// `updateMaterialInPlace`: what `createMaterial` sets for the material's type, set again.
fn update_material(three: &mut Three, m: u32, p: &MaterialParams) {
    let transparent = p.transparent();
    let Some(mat) = three.get_mut(m) else { return };
    let has = |mat: &three::Item, k: &str| !matches!(mat.get(k), Value::Undefined);
    mat.set("color", color::value(color::from_hex(p.color)));
    if has(mat, "metalness") {
        mat.set("metalness", p.metalness.clone());
    }
    if has(mat, "roughness") {
        mat.set("roughness", p.roughness.clone());
    }
    // `instanceof MeshStandardMaterial`, which a physical one is too.
    let pbr = mat.kind == "MeshStandardMaterial" || mat.kind == "MeshPhysicalMaterial";
    if pbr {
        mat.set("emissive", color::value(color::from_hex(p.emissive)));
        mat.set("emissiveIntensity", p.emissive_intensity.clone());
    }
    mat.set("opacity", p.opacity.clone());
    mat.set("transparent", transparent);
    if has(mat, "wireframe") {
        mat.set("wireframe", p.wireframe.clone());
    }
    mat.set("side", num(p.side));
    // Every type has a colour map, all but Basic a normal map, the PBR two the other two.
    let basic = mat.kind == "MeshBasicMaterial";
    for (i, (_, key)) in MAP_SLOTS.iter().enumerate() {
        if (i == 1 && basic) || (i >= 2 && !pbr) {
            continue;
        }
        mat.set(key, map_value(p.maps[i]));
    }
}

/// `material-3d`: a material made once per type and updated in place each frame.
#[derive(Default)]
pub struct Material3d;

impl Node for Material3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let ty = ctx.control_or("type", Value::Str("standard".into()));
        let wired_hex = |ctx: &Ctx<'_>, k: &str, d: &str| match wired_color_hex(ctx.input(k)) {
            Some(h) => Value::Str(h),
            None => ctx.control_or(k, Value::Str(d.into())),
        };
        let color_hex = wired_hex(ctx, "color", "#808080");
        let metalness = input_or_control(ctx, "metalness", num(0.0));
        let roughness = input_or_control(ctx, "roughness", num(0.5));
        let opacity = input_or_control(ctx, "opacity", num(1.0));
        let wireframe = ctx.control_or("wireframe", Value::Bool(false));
        let side = side_of(&ctx.control_or("side", Value::Str("front".into())));
        let emissive_hex = wired_hex(ctx, "emissive", "#000000");
        let emissive_intensity = match ctx.input("emissiveIntensity") {
            v @ Value::Num(_) => v.clone(),
            _ => ctx.control_or("emissiveIntensity", num(0.0)),
        };
        let inputs = MAP_SLOTS.map(|(slot, _)| ctx.input(slot).clone());
        let videos = inputs.clone().map(|v| texture_video(ctx, &v));

        let three = ctx.shared::<Three>();
        let mut maps = [None; 4];
        for (i, (slot, _)) in MAP_SLOTS.iter().enumerate() {
            maps[i] = map_texture(three, &id, slot, &inputs[i], videos[i].as_ref());
        }
        let color = hex_number(&color_hex, "colorHex")?;
        let emissive = hex_number(&emissive_hex, "emissiveHex")?;
        let p = MaterialParams {
            color,
            metalness,
            roughness,
            opacity,
            wireframe,
            side,
            emissive,
            emissive_intensity,
            maps,
        };

        let material = match three.node_materials.get(&id).cloned() {
            Some((m, made)) if strict_eq(&made, &ty) => {
                update_material(three, m, &p);
                m
            }
            old => {
                if let Some((m, _)) = old {
                    three.retired_materials.entry(id.clone()).or_default().push(m);
                }
                let m = create_material(three, &ty, &p);
                three.node_materials.insert(id, (m, ty));
                m
            }
        };
        Ok(latch_core::outputs([("material", handle(material))]))
    }
}

// ── Lights ─────────────────────────────────────────────────────────────────────────────────────

/// `getOrCreateLight`: the node's light of this kind, or a new one from `create` (a light of
/// another kind the node had is disposed).
fn light_of(three: &mut Three, node: &str, kind: &str, create: impl FnOnce(&mut Three) -> u32) -> u32 {
    match three.node_objects.get(node).copied() {
        Some(l) if three.get(l).is_some_and(|i| i.kind == kind) => l,
        old => {
            if let Some(o) = old {
                three.free(o);
            }
            let l = create(three);
            three.node_objects.insert(node.to_owned(), l);
            l
        }
    }
}

/// `updateLight`: the colour set when its string changed (as `userData.colorHex`), the intensity
/// assigned as it is.
fn update_light(three: &mut Three, light: u32, color_hex: &Value, intensity: Value) {
    let Some(l) = three.get_mut(light) else { return };
    if !strict_eq(l.user_data().get("colorHex").unwrap_or(&Value::Undefined), color_hex) {
        let c = color::set(color::of(l.get("color")), color_hex);
        l.set("color", color::value(c));
        l.set_user_data("colorHex", color_hex.clone());
    }
    l.set("intensity", intensity);
}

/// A light's colour: wired (`wiredColorHex`) or its control, white by default.
fn light_color(ctx: &Ctx<'_>) -> Value {
    match wired_color_hex(ctx.input("color")) {
        Some(h) => Value::Str(h),
        None => ctx.control_or("color", Value::Str("#ffffff".into())),
    }
}

/// `light.shadow`, with these of its map size and camera numbers set.
fn set_shadow(l: &mut three::Item, map_size: f64, camera: &[(&str, f64)]) {
    let Value::Object(s) = l.get("shadow") else { return };
    let mut s = (**s).clone();
    s.insert("mapSize".into(), Value::array(vec![num(map_size), num(map_size)]));
    if let Some(Value::Object(c)) = s.get("camera") {
        let mut c = (**c).clone();
        for (k, v) in camera {
            c.insert((*k).into(), num(*v));
        }
        s.insert("camera".into(), Value::object(c));
    }
    l.set("shadow", Value::object(s));
}

/// `ambient-light-3d`.
#[derive(Default)]
pub struct AmbientLight3d;

impl Node for AmbientLight3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let color_hex = light_color(ctx);
        let intensity = input_or_control(ctx, "intensity", num(0.5));
        let three = ctx.shared::<Three>();
        // `createAmbientLight()`: white at 0.5.
        let light = light_of(three, &id, "AmbientLight", |three| {
            let l = three.make("AmbientLight");
            if let Some(it) = three.get_mut(l) {
                it.set("intensity", num(0.5));
            }
            l
        });
        update_light(three, light, &color_hex, intensity);
        Ok(latch_core::outputs([("light", handle(light)), ("object", handle(light))]))
    }
}

/// `directional-light-3d`.
#[derive(Default)]
pub struct DirectionalLight3d;

impl Node for DirectionalLight3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let color_hex = light_color(ctx);
        let intensity = input_or_control(ctx, "intensity", num(1.0));
        let cast_shadow = ctx.control_or("castShadow", Value::Bool(true));
        let pos = [("posX", 5.0), ("posY", 5.0), ("posZ", 5.0)].map(|(k, d)| input_or_control(ctx, k, num(d)));
        let three = ctx.shared::<Three>();
        // `createDirectionalLight(0xffffff, 1, pos, true)`: a 1024² shadow map, its camera ±10.
        let light = light_of(three, &id, "DirectionalLight", |three| {
            let l = three.make("DirectionalLight");
            if let Some(it) = three.get_mut(l) {
                it.set_vec("position", &pos);
                it.set("castShadow", Value::Bool(true));
                let cam =
                    [("near", 0.5), ("far", 50.0), ("left", -10.0), ("right", 10.0), ("top", 10.0), ("bottom", -10.0)];
                set_shadow(it, 1024.0, &cam);
            }
            l
        });
        update_light(three, light, &color_hex, intensity);
        if let Some(it) = three.get_mut(light) {
            it.set_vec("position", &pos);
            it.set("castShadow", cast_shadow);
        }
        Ok(latch_core::outputs([("light", handle(light)), ("object", handle(light))]))
    }
}

/// `point-light-3d`.
#[derive(Default)]
pub struct PointLight3d;

impl Node for PointLight3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let color_hex = light_color(ctx);
        let intensity = input_or_control(ctx, "intensity", num(1.0));
        let distance = ctx.control_or("distance", num(0.0));
        let decay = ctx.control_or("decay", num(2.0));
        let cast_shadow = ctx.control_or("castShadow", Value::Bool(false));
        let pos = [("posX", 0.0), ("posY", 2.0), ("posZ", 0.0)].map(|(k, d)| input_or_control(ctx, k, num(d)));
        let three = ctx.shared::<Three>();
        // `createPointLight(0xffffff, 1, distance, decay, pos, true)`: a 512² shadow map.
        let light = light_of(three, &id, "PointLight", |three| {
            let l = three.make("PointLight");
            if let Some(it) = three.get_mut(l) {
                it.set("distance", distance.clone());
                it.set("decay", decay.clone());
                it.set_vec("position", &pos);
                it.set("castShadow", Value::Bool(true));
                set_shadow(it, 512.0, &[]);
            }
            l
        });
        update_light(three, light, &color_hex, intensity);
        if let Some(it) = three.get_mut(light) {
            it.set("distance", distance);
            it.set("decay", decay);
            it.set_vec("position", &pos);
            it.set("castShadow", cast_shadow);
        }
        Ok(latch_core::outputs([("light", handle(light)), ("object", handle(light))]))
    }
}

/// `spot-light-3d`.
#[derive(Default)]
pub struct SpotLight3d;

impl Node for SpotLight3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let color_hex = light_color(ctx);
        let intensity = input_or_control(ctx, "intensity", num(1.0));
        let distance = ctx.control_or("distance", num(0.0));
        let angle = ctx.control_or("angle", num(30.0));
        let penumbra = ctx.control_or("penumbra", num(0.1));
        let decay = ctx.control_or("decay", num(2.0));
        let cast_shadow = ctx.control_or("castShadow", Value::Bool(true));
        let pos = [("posX", 0.0), ("posY", 5.0), ("posZ", 0.0)].map(|(k, d)| input_or_control(ctx, k, num(d)));
        let target = [("targetX", 0.0), ("targetY", 0.0), ("targetZ", 0.0)].map(|(k, d)| ctx.control_or(k, num(d)));
        // `THREE.MathUtils.degToRad(angle)`: `angle * DEG2RAD`, the control coerced.
        let angle = num(to_number(&angle) * (std::f64::consts::PI / 180.0));
        let three = ctx.shared::<Three>();
        // `createSpotLight(0xffffff, 1, distance, angle, penumbra, decay, pos, target, true)`: a
        // 1024² shadow map, its camera three's own.
        let light = light_of(three, &id, "SpotLight", |three| {
            let l = three.make("SpotLight");
            if let Some(it) = three.get_mut(l) {
                it.set("distance", distance.clone());
                it.set("angle", angle.clone());
                it.set("penumbra", penumbra.clone());
                it.set("decay", decay.clone());
                it.set_vec("position", &pos);
                it.set_vec("target", &target);
                it.set("castShadow", Value::Bool(true));
                set_shadow(it, 1024.0, &[]);
            }
            l
        });
        update_light(three, light, &color_hex, intensity);
        if let Some(it) = three.get_mut(light) {
            it.set("distance", distance);
            it.set("angle", angle);
            it.set("penumbra", penumbra);
            it.set("decay", decay);
            it.set_vec("position", &pos);
            it.set("castShadow", cast_shadow);
            // The target is never in a scene, so the node sets its place itself.
            it.set_vec("target", &target);
        }
        Ok(latch_core::outputs([("light", handle(light)), ("object", handle(light))]))
    }
}

// ── Group 3D ──────────────────────────────────────────────────────────────────────────────────────

/// `instanceof THREE.Mesh` (an `InstancedMesh` is one).
pub(crate) fn is_mesh(item: &three::Item) -> bool {
    item.kind == "Mesh" || item.kind == "InstancedMesh"
}

/// `group-3d`: a copy of each object given (`clone()`), made again when what's given changes (by
/// object, in order) and kept in step with its source each frame. A live object (a splat's group:
/// its contents change after it's output) is held as it is, since a copy would keep its first
/// contents, or none.
#[derive(Default)]
pub struct Group3d;

impl Node for Group3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let given = ctx.input("objects").clone();
        let pos = [("posX", 0.0), ("posY", 0.0), ("posZ", 0.0)].map(|(k, d)| input_or_control(ctx, k, num(d)));
        let three = ctx.shared::<Three>();
        let group = match three.node_objects.get(&id).copied() {
            Some(g) => g,
            None => {
                let g = three.make("Group");
                three.node_objects.insert(id.clone(), g);
                g
            }
        };
        // An array, or one; whatever isn't an Object3D dropped.
        let inputs: Vec<u32> = if given.truthy() {
            match &given {
                Value::Array(xs) => xs.iter().filter_map(|v| three.object(v)).collect(),
                v => three.object(v).into_iter().collect(),
            }
        } else {
            Vec::new()
        };
        let mut st: GroupNode = three.groups.remove(&id).unwrap_or_default();
        if st.inputs != inputs {
            for c in std::mem::take(&mut st.clones) {
                three.remove(group, c);
                // The object itself, not a copy: its node owns it.
                if !three.live.contains(&c) {
                    three.free_tree(c);
                }
            }
            for &o in &inputs {
                let copy = if three.live.contains(&o) { Some(o) } else { three.clone_object(o) };
                if let Some(c) = copy {
                    three.add(group, c);
                    st.clones.push(c);
                }
            }
            st.inputs.clone_from(&inputs);
        }
        // Each copy kept in step with its source: its transform and visibility, a mesh's geometry
        // and material, a light's colour, intensity and shadow switch.
        for (&src, &copy) in inputs.iter().zip(&st.clones) {
            if src == copy {
                continue;
            }
            let (Some(s), Some(c)) = (three.get(src), three.get(copy)) else { continue };
            let mut keys = vec!["position", "quaternion", "scale", "visible"];
            if is_mesh(s) && is_mesh(c) {
                keys.extend(["geometry", "material"]);
            } else if s.is_light() && c.is_light() {
                keys.extend(["color", "intensity", "castShadow"]);
            }
            let values: Vec<(&str, Value)> = keys.into_iter().map(|k| (k, s.get(k).clone())).collect();
            if let Some(c) = three.get_mut(copy) {
                for (k, v) in values {
                    c.set(k, v);
                }
            }
        }
        three.groups.insert(id, st);
        if let Some(g) = three.get_mut(group) {
            g.set_vec("position", &pos);
        }
        Ok(latch_core::outputs([("object", handle(group))]))
    }
}

// ── Positions (Instances 3D, Point Stream 3D, Collide 3D) ─────────────────────────────────────────

/// A copy's place, and its own size when it has one.
#[derive(Debug, Clone, Copy)]
struct Pos {
    x: f64,
    y: f64,
    z: f64,
    s: Option<f64>,
}

/// `+v || 0`: a number, with NaN and either zero as 0.
fn or0(x: f64) -> f64 {
    if x.is_nan() || x == 0.0 { 0.0 } else { x }
}

/// `readPositions`: `[{x, y, z, s?}]` or `[[x, y, z, s?]]`, anything else dropped; not a list, `None`.
fn read_positions(v: &Value) -> Option<Vec<Pos>> {
    let Value::Array(items) = v else { return None };
    let mut out = Vec::new();
    for p in items.iter() {
        match p {
            Value::Array(a) if a.len() >= 2 => {
                let z = match a.get(2) {
                    None | Some(Value::Undefined | Value::Null) => 0.0,
                    Some(v) => to_number(v),
                };
                let s = match a.get(3) {
                    None | Some(Value::Undefined) => None,
                    Some(v) => Some(to_number(v)),
                };
                out.push(Pos { x: or0(to_number(&a[0])), y: or0(to_number(&a[1])), z: or0(z), s });
            }
            Value::Object(o) => {
                let Some(Value::Num(x)) = o.get("x") else { continue };
                let f = |k: &str| o.get(k).map_or(0.0, |v| or0(to_number(v)));
                let s = match o.get("s") {
                    Some(Value::Num(s)) => Some(*s),
                    _ => None,
                };
                out.push(Pos { x: *x, y: f("y"), z: f("z"), s });
            }
            _ => {}
        }
    }
    Some(out)
}

/// The nodes' seeded xorshift: `(seed * 2654435761) >>> 0 || 1`, then `s / 2^32` per draw.
struct XorShift(u32);

impl XorShift {
    fn new(seed: f64) -> XorShift {
        let s = latch_value::number::to_int32(seed * 2_654_435_761.0) as u32;
        XorShift(if s == 0 { 1 } else { s })
    }

    fn next(&mut self) -> f64 {
        let mut s = self.0;
        s ^= s << 13;
        s ^= s >> 17;
        s ^= s << 5;
        self.0 = s;
        f64::from(s) / 4_294_967_296.0
    }
}

/// `nearestContact`: the nearest target to the player, and whether any overlaps it.
fn nearest_contact(p: [f64; 3], targets: &[Pos], radius: f64, target_size: f64) -> (f64, f64, bool) {
    let (mut best, mut idx, mut touching) = (f64::INFINITY, -1.0, false);
    for (i, t) in targets.iter().enumerate() {
        let reach = radius + (target_size * t.s.unwrap_or(1.0)) / 2.0;
        let gap = latch_value::number::js_hypot(&[t.x - p[0], t.y - p[1], t.z - p[2]]) - reach;
        if gap < best {
            best = gap;
            idx = i as f64;
        }
        if gap <= 0.0 {
            touching = true;
        }
    }
    (js_max(0.0, best), idx, touching)
}

// ── Instances 3D ───────────────────────────────────────────────────────────────────────────────

/// `layoutPositions`: n copies on a grid, ring, sunflower spiral, line or a seeded cloud.
fn layout_positions(layout: &str, n: f64, spacing: f64, seed: f64) -> Vec<Pos> {
    let count = n as usize;
    let at = |x: f64, y: f64, z: f64| Pos { x, y, z, s: None };
    let pi = std::f64::consts::PI;
    match layout {
        "ring" => {
            let r = js_max(spacing, (spacing * n) / (2.0 * pi));
            (0..count)
                .map(|i| {
                    let a = (i as f64 / n) * pi * 2.0;
                    at(cos(a) * r, 0.0, sin(a) * r)
                })
                .collect()
        }
        "spiral" => {
            let golden = pi * (3.0 - 5f64.sqrt());
            (0..count)
                .map(|i| {
                    let r = spacing * 0.5 * (i as f64 + 0.5).sqrt();
                    let a = i as f64 * golden;
                    at(cos(a) * r, 0.0, sin(a) * r)
                })
                .collect()
        }
        "line" => (0..count).map(|i| at((i as f64 - (n - 1.0) / 2.0) * spacing, 0.0, 0.0)).collect(),
        "random" => {
            let mut r = XorShift::new(seed);
            let half = (spacing * latch_value::math::cbrt(n)) / 2.0;
            (0..count)
                .map(|_| {
                    let x = (r.next() * 2.0 - 1.0) * half;
                    let y = (r.next() * 2.0 - 1.0) * half;
                    let z = (r.next() * 2.0 - 1.0) * half;
                    at(x, y, z)
                })
                .collect()
        }
        _ => {
            let cols = n.sqrt().ceil();
            let rows = (n / cols).ceil();
            (0..count)
                .map(|i| {
                    let i = i as f64;
                    at(
                        ((i % cols) - (cols - 1.0) / 2.0) * spacing,
                        0.0,
                        ((i / cols).floor() - (rows - 1.0) / 2.0) * spacing,
                    )
                })
                .collect()
        }
    }
}

/// `makeGeometry(shape)`.
fn shape_geometry(three: &mut Three, shape: &str) -> u32 {
    let (kind, given): (&str, &[f64]) = match shape {
        "sphere" => ("SphereGeometry", &[0.5, 16.0, 12.0]),
        "cone" => ("ConeGeometry", &[0.5, 1.0, 16.0]),
        "cylinder" => ("CylinderGeometry", &[0.5, 0.5, 1.0, 16.0]),
        "octahedron" => ("OctahedronGeometry", &[0.6]),
        "tetrahedron" => ("TetrahedronGeometry", &[0.65]),
        "torus" => ("TorusGeometry", &[0.4, 0.15, 10.0, 24.0]),
        _ => ("BoxGeometry", &[1.0, 1.0, 1.0]),
    };
    let given: Vec<Value> = given.iter().map(|x| num(*x)).collect();
    geometry(three, kind, &given)
}

/// `blendHue`: two colours blended by hue the short way round (in three's working space, linear).
fn blend_hue(a: color::Rgb, b: color::Rgb, t: f64) -> color::Rgb {
    let (ha, hb) = (color::get_hsl(a), color::get_hsl(b));
    let mut dh = hb[0] - ha[0];
    if dh > 0.5 {
        dh -= 1.0;
    } else if dh < -0.5 {
        dh += 1.0;
    }
    let h = (((ha[0] + dh * t) % 1.0) + 1.0) % 1.0;
    color::set_hsl(h, ha[1] + (hb[1] - ha[1]) * t, ha[2] + (hb[2] - ha[2]) * t)
}

/// `instances-3d`: one shape drawn many times (an `InstancedMesh`), placed by a layout or a
/// Positions list, its copies sized and coloured by Values.
#[derive(Default)]
pub struct Instances3d;

impl Node for Instances3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let shape = ctx.str("shape", "box");
        let positions_in = read_positions(ctx.input("positions"));
        let values: Option<Vec<f64>> = match ctx.input("values") {
            Value::Array(a) => Some(
                a.iter()
                    .map(|v| match v {
                        Value::Num(n) if n.is_finite() => *n,
                        _ => 0.0,
                    })
                    .collect(),
            ),
            _ => None,
        };
        let spacing = ctx.num("spacing", 1.2);
        let given = match (&positions_in, &values) {
            (Some(p), _) => p.len() as f64,
            (None, Some(v)) => v.len() as f64,
            (None, None) => ctx.num("count", 64.0),
        };
        let n = js_max(0.0, js_min(5000.0, latch_value::number::js_round(given)));
        let positions = match positions_in {
            Some(p) => p,
            None => layout_positions(&ctx.str("layout", "grid"), n, spacing, ctx.num("seed", 1.0)),
        };
        let wired = ctx.input("material").clone();
        let size = ctx.num("size", 0.8);
        let mode = ctx.str("valueMode", "height");
        let v_scale = ctx.num("valueScale", 4.0);
        let spin = ctx.num("spin", 0.0);
        let style_a = Value::Str(ctx.str("color", "#3a7bff"));
        let style_b = Value::Str(ctx.str("color2", "#ff3df0"));
        let glow = ctx.num("emissive", 0.25);
        let three = ctx.shared::<Three>();

        // The default material, recoloured in place: `createMaterial({ color: 0xffffff })`, its
        // glow taking each copy's colour (`instanceGlow`, the app's `onBeforeCompile`).
        let mat = match three.primitive_materials.get(&id) {
            Some(m) => *m,
            None => {
                let m = three.make("MeshStandardMaterial");
                if let Some(it) = three.get_mut(m) {
                    it.set("color", color::value(color::from_hex(f64::from(0xff_ffff))));
                    it.set("roughness", num(0.5));
                    it.set("instanceGlow", Value::Bool(true));
                }
                three.primitive_materials.insert(id.clone(), m);
                m
            }
        };
        let material = three.material(&wired).unwrap_or(mat);

        // (Re)made when the shape changes or the copies outgrow it (capacity in steps of 64).
        let old = three.node_objects.get(&id).copied();
        let instanced = old.filter(|m| three.get(*m).is_some_and(|i| i.kind == "InstancedMesh"));
        let capacity_of = |three: &Three, m: u32| match three.get(m).map(|i| i.get("instanceMatrix")) {
            Some(Value::F32(a)) => (a.len() / 16) as f64,
            _ => 0.0,
        };
        let same_shape = three.geo_keys.get(&id).is_some_and(|k| *k == shape);
        let mesh = match instanced {
            Some(m) if capacity_of(three, m) >= n && same_shape => m,
            _ => {
                let capacity = js_max(16.0, (js_max(n, 1.0) / 64.0).ceil() * 64.0);
                let kept =
                    instanced.filter(|_| same_shape).and_then(|m| three.get(m).and_then(|i| id_of(i.get("geometry"))));
                let geometry = match kept {
                    Some(g) => g,
                    None => shape_geometry(three, &shape),
                };
                let parent = old.and_then(|m| three.parent(m));
                if let Some(m) = old {
                    if let Some(p) = parent {
                        three.remove(p, m);
                    }
                    let old_geometry = three.get(m).and_then(|i| id_of(i.get("geometry")));
                    if let Some(g) = old_geometry.filter(|g| *g != geometry) {
                        three.free(g);
                    }
                    three.free(m);
                }
                let mesh = three.make("InstancedMesh");
                let cap = capacity as usize;
                // Every copy starts at the identity.
                let mut matrix = vec![0f32; cap * 16];
                for m in matrix.chunks_mut(16) {
                    m[0] = 1.0;
                    m[5] = 1.0;
                    m[10] = 1.0;
                    m[15] = 1.0;
                }
                if let Some(it) = three.get_mut(mesh) {
                    it.set("geometry", handle(geometry));
                    it.set("material", handle(material));
                    it.set("count", num(capacity));
                    it.set("instanceMatrix", Value::f32s(matrix));
                    it.set("castShadow", Value::Bool(true));
                    it.set("receiveShadow", Value::Bool(true));
                }
                three.node_objects.insert(id.clone(), mesh);
                three.geo_keys.insert(id.clone(), shape.clone());
                if let Some(p) = parent {
                    three.add(p, mesh);
                }
                mesh
            }
        };

        // `colA` and `colB` are the module's, shared by every Instances 3D: a colour three can't
        // read keeps the last one set.
        let [a, b] = three.instance_colors.unwrap_or([[1.0; 3]; 2]);
        let (a, b) = (color::set(a, &style_a), color::set(b, &style_b));
        three.instance_colors = Some([a, b]);
        if let Some(it) = three.get_mut(mat) {
            it.set("emissive", color::value(color::from_hex(f64::from(0xff_ffff))));
            it.set("emissiveIntensity", num(glow * 0.5));
        }

        let Some(it) = three.get_mut(mesh) else { return Ok(latch_core::outputs([("object", Value::Null)])) };
        it.set("material", handle(material));
        let mut matrix = match it.get("instanceMatrix") {
            Value::F32(a) => (**a).clone(),
            _ => Vec::new(),
        };
        let mut colors = match it.get("instanceColor") {
            Value::F32(a) => Some((**a).clone()),
            _ => None,
        };
        let last = positions.len().saturating_sub(1) as f64;
        for i in 0..n as usize {
            let p = positions.get(i).copied().unwrap_or(Pos { x: 0.0, y: 0.0, z: 0.0, s: None });
            let v = values.as_ref().map_or(0.0, |vs| js_max(0.0, vs.get(i).copied().unwrap_or(0.0)));
            let s = size * p.s.unwrap_or(1.0);
            let fi = i as f64;
            let rot = if spin != 0.0 { [spin * 0.7 + fi, spin + fi * 0.37, 0.0] } else { [0.0; 3] };
            let mut pos = [p.x, p.y, p.z];
            let scale = if values.is_some() && mode == "height" {
                let h = s * (0.05 + v * v_scale);
                pos[1] = p.y + h / 2.0;
                [s, h, s]
            } else if values.is_some() && mode == "scale" {
                [s * (0.2 + v * v_scale * 0.25); 3]
            } else {
                [s; 3]
            };
            let m = three::math::compose(pos, three::math::quat_from_euler_xyz(rot[0], rot[1], rot[2]), scale);
            for (k, e) in m.iter().enumerate() {
                matrix[i * 16 + k] = *e as f32;
            }
            let t = if values.is_some() {
                js_min(1.0, v)
            } else if positions.len() > 1 {
                fi / last
            } else {
                0.0
            };
            let c = blend_hue(a, b, t);
            let colors = colors.get_or_insert_with(|| vec![1.0; matrix.len() / 16 * 3]);
            for k in 0..3 {
                colors[i * 3 + k] = c[k] as f32;
            }
        }
        it.set("count", num(n));
        it.set("instanceMatrix", Value::f32s(matrix));
        if let Some(c) = colors {
            it.set("instanceColor", Value::f32s(c));
        }
        Ok(latch_core::outputs([("object", handle(mesh)), ("count", num(n))]))
    }
}

// ── Point Stream 3D, Collide 3D ──────────────────────────────────────────────────────────────────

/// Point Stream 3D's shape of stream.
struct StreamCfg {
    dir: String,
    spread_x: f64,
    spread_y: f64,
    length: f64,
    end: f64,
    s_min: f64,
    s_max: f64,
}

/// `place`: a point somewhere along the stream (`along` 0 at the far start, 1 at the end).
fn place(p: &mut [f64; 4], c: &StreamCfg, rnd: &mut XorShift, along: f64) {
    let a = (rnd.next() * 2.0 - 1.0) * (c.spread_x / 2.0);
    let b = (rnd.next() * 2.0 - 1.0) * (c.spread_y / 2.0);
    let t = c.end - c.length * (1.0 - along);
    p[3] = c.s_min + rnd.next() * js_max(0.0, c.s_max - c.s_min);
    match c.dir.as_str() {
        "down" => (p[0], p[2], p[1]) = (a, b, -t),
        "up" => (p[0], p[2], p[1]) = (a, b, t),
        "away" => (p[0], p[1], p[2]) = (a, b, -t),
        _ => (p[0], p[1], p[2]) = (a, b, t),
    }
}

/// `axisOf`: how far along its stream a point is.
fn axis_of(p: &[f64; 4], dir: &str) -> f64 {
    match dir {
        "down" => -p[1],
        "up" => p[1],
        "away" => -p[2],
        _ => p[2],
    }
}

fn advance(p: &mut [f64; 4], dir: &str, d: f64) {
    match dir {
        "down" => p[1] -= d,
        "up" => p[1] += d,
        "away" => p[2] -= d,
        _ => p[2] += d,
    }
}

struct Stream {
    pts: Vec<[f64; 4]>,
    rnd: XorShift,
    last: f64,
    passed: f64,
    key: String,
    boost: f64,
    last_hit: f64,
    hits: f64,
    touching: bool,
}

/// `point-stream-3d`: points flowing past the camera (asteroids, rain, stars), each respawning at
/// the far end, with an optional player that they can hit.
#[derive(Default)]
pub struct PointStream3d {
    st: Option<Stream>,
}

impl Node for PointStream3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let c = StreamCfg {
            dir: ctx.str("direction", "toward"),
            spread_x: ctx.num("spreadX", 6.0),
            spread_y: ctx.num("spreadY", 0.0),
            length: js_max(1.0, ctx.num("length", 60.0)),
            end: ctx.num("end", 6.0),
            s_min: ctx.num("sizeMin", 0.6),
            s_max: ctx.num("sizeMax", 1.4),
        };
        let n = js_max(1.0, js_min(3000.0, latch_value::number::js_round(ctx.num("count", 40.0))));
        let seed = ctx.num("seed", 7.0);
        let now = ctx.performance_now() / 1000.0;
        let s = |x: f64| latch_value::number::number_to_string(x);
        let key = format!(
            "{}|{}|{}|{}|{}|{}|{}|{}|{}",
            s(n),
            s(seed),
            c.dir,
            s(c.spread_x),
            s(c.spread_y),
            s(c.length),
            s(c.end),
            s(c.s_min),
            s(c.s_max)
        );
        let reset = ctx.trig("reset");
        if self.st.as_ref().is_none_or(|st| st.key != key) || reset {
            let mut rnd = XorShift::new(seed);
            let mut pts = Vec::new();
            // The first points across the far 85% of the stream, so the player gets a moment.
            for _ in 0..n as usize {
                let mut p = [0.0, 0.0, 0.0, 1.0];
                let along = rnd.next() * 0.85;
                place(&mut p, &c, &mut rnd, along);
                pts.push(p);
            }
            let old = self.st.take();
            let keep = |f: fn(&Stream) -> f64| old.as_ref().filter(|_| !reset).map_or(0.0, f);
            self.st = Some(Stream {
                pts,
                rnd,
                last: now,
                passed: keep(|s| s.passed),
                key,
                boost: keep(|s| s.boost),
                last_hit: old.as_ref().map_or(-1e9, |s| s.last_hit),
                hits: keep(|s| s.hits),
                touching: false,
            });
        }
        let paused = ctx.bool("paused", false);
        let max_speed = ctx.num("maxSpeed", 60.0);
        let speed_base = ctx.num("speed", 10.0);
        let accel = js_max(0.0, ctx.num("accel", 0.0));
        let cooldown = js_max(0.05, ctx.num("hitCooldown", 1.0));
        let player = ["playerX", "playerY", "playerZ"].map(|k| ctx.input(k).clone());
        let radius = ctx.num("playerRadius", 0.45);
        let point_size = ctx.num("pointSize", 1.0);
        let Some(st) = self.st.as_mut() else { return Ok(Outputs::new()) };

        let dt = js_min(0.1, js_max(0.0, now - st.last));
        st.last = now;
        let speed = js_min(max_speed, speed_base + st.boost);
        let mut passed_now = 0.0;
        if !paused && dt > 0.0 {
            let d = speed * dt;
            for p in &mut st.pts {
                advance(p, &c.dir, d);
                if axis_of(p, &c.dir) >= c.end {
                    place(p, &c, &mut st.rnd, 0.0);
                    passed_now += 1.0;
                }
            }
        }
        st.passed += passed_now;
        st.boost += passed_now * accel;

        // A wired player touching any point is a hit (that point goes back, the speed-up restarts).
        let mut hit = 0.0;
        if player.iter().any(|v| matches!(v, Value::Num(_))) {
            let at = player.each_ref().map(|v| if v.is_nullish() { 0.0 } else { or0(to_number(v)) });
            let targets: Vec<Pos> = st.pts.iter().map(|p| Pos { x: p[0], y: p[1], z: p[2], s: Some(p[3]) }).collect();
            let (_, idx, touching) = nearest_contact(at, &targets, radius, point_size);
            if touching && !st.touching && now - st.last_hit >= cooldown {
                hit = 1.0;
                st.last_hit = now;
                st.hits += 1.0;
                st.boost = 0.0;
                if idx >= 0.0 {
                    place(&mut st.pts[idx as usize], &c, &mut st.rnd, 0.0);
                }
            }
            st.touching = touching;
        }
        let positions = st
            .pts
            .iter()
            .map(|p| {
                let mut m = Map::new();
                for (k, v) in ["x", "y", "z", "s"].iter().zip(p) {
                    m.insert((*k).into(), num(*v));
                }
                Value::object(m)
            })
            .collect();
        Ok(latch_core::outputs([
            ("currentSpeed", num(speed)),
            ("hit", num(hit)),
            ("impact", num(js_max(0.0, 1.0 - (now - st.last_hit) / cooldown))),
            ("hits", num(st.hits)),
            ("positions", Value::array(positions)),
            ("passed", num(if passed_now > 0.0 { 1.0 } else { 0.0 })),
            ("passedCount", num(st.passed)),
        ]))
    }

    fn dispose(&mut self, _net: &mut dyn latch_core::net::Net) {
        self.st = None;
    }
}

/// `collide-3d`: whether a player at X, Y, Z touches any of a Positions list.
#[derive(Default)]
pub struct Collide3d {
    /// `touching`, `lastHit`, `hits`.
    st: Option<(bool, f64, f64)>,
}

impl Node for Collide3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let targets = read_positions(ctx.input("positions")).unwrap_or_default();
        let at = [ctx.num("x", 0.0), ctx.num("y", 0.0), ctx.num("z", 0.0)];
        let (gap, idx, touching) = nearest_contact(at, &targets, ctx.num("radius", 0.5), ctx.num("targetSize", 0.8));
        let now = ctx.performance_now() / 1000.0;
        let cooldown = ctx.num("cooldown", 0.8);
        let (was, last_hit, hits) = self.st.get_or_insert((false, -1e9, 0.0));
        let mut hit = 0.0;
        if touching && !*was && now - *last_hit >= cooldown {
            hit = 1.0;
            *last_hit = now;
            *hits += 1.0;
        }
        *was = touching;
        let cd = js_max(0.05, cooldown);
        let impact = js_max(0.0, 1.0 - (now - *last_hit) / cd);
        Ok(latch_core::outputs([
            ("hit", num(hit)),
            ("touching", Value::Bool(touching)),
            ("impact", num(impact)),
            ("hits", num(*hits)),
            ("nearest", num(if gap.is_finite() { gap } else { 999.0 })),
            ("nearestIndex", num(idx)),
        ]))
    }

    fn dispose(&mut self, _net: &mut dyn latch_core::net::Net) {
        self.st = None;
    }
}

// ── Heightfield 3D ─────────────────────────────────────────────────────────────────────────────

/// `x || fallback` for a number.
fn or_else(x: f64, fallback: f64) -> f64 {
    if x == 0.0 || x.is_nan() { fallback } else { x }
}

/// `heightfield-3d`: a flat grid lying on the ground, lifted on the GPU by a texture's brightness
/// (its own material's displacement map, and its bump map for the shading), painted by Color Map.
#[derive(Default)]
pub struct Heightfield3d;

impl Node for Heightfield3d {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let id = ctx.node_id.to_owned();
        let width = js_max(0.01, or_else(ctx.num("width", 4.0), 4.0));
        let depth = js_max(0.01, or_else(ctx.num("depth", 4.0), 4.0));
        let resolution = js_round(js_min(512.0, js_max(2.0, or_else(ctx.num("resolution", 128.0), 2.0))));
        let key = [width, depth, resolution].map(number_to_string).join("|");
        let height = ctx.num("height", 1.0);
        let wireframe = ctx.bool("wireframe", false);
        let roughness = js_min(1.0, js_max(0.0, ctx.num("roughness", 0.9)));
        let colour = ctx.str("color", "#8fb37a");
        let pos = ["posX", "posY", "posZ"].map(|p| num(ctx.num(p, 0.0)));
        let (height_map, colour_map) = (ctx.input("heightMap").clone(), ctx.input("colorMap").clone());
        let videos = [texture_video(ctx, &height_map), texture_video(ctx, &colour_map)];
        let three = ctx.shared::<Three>();

        // Its own material, `createMaterial({ side: 'double' })`, kept while it is a standard one.
        let material = match three.node_materials.get(&id).map(|(m, _)| *m) {
            Some(m) if three.get(m).is_some_and(|i| i.kind == "MeshStandardMaterial") => m,
            _ => {
                let params = MaterialParams {
                    color: f64::from(0x80_80_80),
                    metalness: num(0.0),
                    roughness: num(0.5),
                    opacity: num(1.0),
                    wireframe: Value::Bool(false),
                    side: 2.0,
                    emissive: 0.0,
                    emissive_intensity: num(1.0),
                    maps: [None; 4],
                };
                let m = create_material(three, &Value::Undefined, &params);
                three.node_materials.insert(id.clone(), (m, Value::Undefined));
                m
            }
        };
        let mesh =
            match three.node_objects.get(&id).copied().filter(|m| three.get(*m).is_some_and(|i| i.kind == "Mesh")) {
                Some(m) => m,
                None => {
                    let m = three.make("Mesh");
                    if let Some(it) = three.get_mut(m) {
                        it.set("material", handle(material));
                        it.set("castShadow", Value::Bool(true));
                        it.set("receiveShadow", Value::Bool(true));
                    }
                    three.node_objects.insert(id.clone(), m);
                    m
                }
            };
        if three.geo_keys.get(&id) != Some(&key) {
            let old = three.get(mesh).and_then(|m| id_of(m.get("geometry")));
            // Lying flat: built in X/Y, then `rotateX(-π/2)` so +Z, the displacement's way, is up.
            let g = geometry(three, "PlaneGeometry", &[num(width), num(depth), num(resolution), num(resolution)]);
            let angle = -std::f64::consts::FRAC_PI_2;
            let (c, s) = (cos(angle), sin(angle));
            let rotation = [1.0, 0.0, 0.0, 0.0, 0.0, c, s, 0.0, 0.0, -s, c, 0.0, 0.0, 0.0, 0.0, 1.0];
            if let Some(it) = three.get_mut(g) {
                it.set("applied", Value::array(rotation.iter().map(|x| num(*x)).collect()));
            }
            if let Some(it) = three.get_mut(mesh) {
                it.set("geometry", handle(g));
            }
            if let Some(old) = old {
                three.free(old);
            }
            three.geo_keys.insert(id.clone(), key);
        }

        let height_map = map_texture(three, &id, "heightMap", &height_map, videos[0].as_ref());
        let colour_map = map_texture(three, &id, "colorMap", &colour_map, videos[1].as_ref());
        if let Some(m) = three.get_mut(material) {
            m.set("displacementMap", map_value(height_map));
            m.set("bumpMap", map_value(height_map));
            m.set("map", map_value(colour_map));
            m.set("wireframe", Value::Bool(wireframe));
            m.set("displacementScale", num(height));
            m.set("bumpScale", num(height * 0.5));
            m.set("roughness", num(roughness));
            let style = if colour_map.is_some() { "#ffffff".to_owned() } else { colour };
            let c = color::set(color::of(m.get("color")), &Value::Str(style));
            m.set("color", color::value(c));
        }
        if let Some(m) = three.get_mut(mesh) {
            m.set_vec("position", &pos);
        }
        Ok(latch_core::outputs([("object", handle(mesh))]))
    }
}

pub const NODES: &[Ported] = &[
    Ported::new::<AmbientLight3d>("ambient-light-3d").parity(Parity::Ulps(4)),
    Ported::new::<DirectionalLight3d>("directional-light-3d").parity(Parity::Ulps(4)),
    Ported::new::<PointLight3d>("point-light-3d").parity(Parity::Ulps(4)),
    Ported::new::<SpotLight3d>("spot-light-3d").parity(Parity::Ulps(4)),
    Ported::new::<Group3d>("group-3d").parity(Parity::Ulps(4)),
    Ported::new::<Instances3d>("instances-3d").parity(Parity::Ulps(4)),
    Ported::new::<PointStream3d>("point-stream-3d"),
    Ported::new::<Collide3d>("collide-3d"),
    Ported::new::<Material3d>("material-3d").parity(Parity::Ulps(4)),
    Ported::new::<Camera3d>("camera-3d").parity(Parity::Ulps(4)),
    Ported::new::<Scene3d>("scene-3d").parity(Parity::Ulps(4)),
    Ported::new::<Box3d>("box-3d").parity(Parity::Ulps(4)),
    Ported::new::<Sphere3d>("sphere-3d").parity(Parity::Ulps(4)),
    Ported::new::<Plane3d>("plane-3d").parity(Parity::Ulps(4)),
    Ported::new::<Cylinder3d>("cylinder-3d").parity(Parity::Ulps(4)),
    Ported::new::<Torus3d>("torus-3d").parity(Parity::Ulps(4)),
    Ported::new::<Transform3d>("transform-3d").parity(Parity::Ulps(4)),
    Ported::new::<Render3d>("render-3d").parity(Parity::Ulps(4)),
    Ported::new::<Heightfield3d>("heightfield-3d").parity(Parity::Ulps(4)),
];
