//! Physics World and Physics Body (`registry/3d/physics.ts`, `physics-world`, `physics-body`):
//! Rapier worlds a World node steps each frame and its Body nodes join.
//!
//! The app runs `@dimforge/rapier3d-compat` 0.21.0, which is rapier3d 0.36.0 (rapier.js's commit
//! b716d37) built to wasm32. Linked here, the same crate gives the wasm build's numbers bit for bit
//! when its math is the wasm build's (glam scalar and on libm, simba on libm: see Cargo.toml), so
//! the nodes call it as rapier.js's binding does (`bindings/typescript/src` at that commit), and a
//! value crosses as it crosses the binding (a JavaScript number rounded to f32, an f32 read back).
//!
//! A world on a wire is a handle, `handle:physics#<n>`, into the flow's [`Physics`], numbered from
//! 1 as the worlds are made (the recorder numbers them as it first meets them, which is the frame
//! each is made). Natively Rapier is linked, so it is there from the first frame: the app's "Loading
//! physics…" never shows (the recorders load it first, as `prepare`).

use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::shared::Shared;
use latch_core::three::math::{self, apply_m4, invert};
use latch_core::three::pick;
use latch_core::three::{Item, Three, handle, id_of};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::number::{js_hypot, js_max, js_min, number_to_string, to_js_string, to_number};
use latch_value::{Value, strict_eq};
use rapier3d::prelude::*;
use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex};

/// One step's length (s) at Speed 1.
const STEP: f64 = 1.0 / 60.0;
/// Steps one frame may take.
const MAX_STEPS: u32 = 4;
/// The floor slab's half width and depth.
const FLOOR_HALF: f32 = 1000.0;

/// A JavaScript number as the binding takes an `f32`.
fn f(x: f64) -> f32 {
    x as f32
}

/// A collider's handle as rapier.js gives it: its index and generation in one f64's bits.
fn flat(h: ColliderHandle) -> u64 {
    let (i, g) = h.0.into_raw_parts();
    u64::from(i) | (u64::from(g) << 32)
}

/// `unpack_interaction_groups`: the binding's packed groups (a ColliderDesc's 0xffff_ffff).
const fn groups(m: u32) -> InteractionGroups {
    InteractionGroups::new(
        Group::from_bits_retain(m >> 16),
        Group::from_bits_retain(m & 0xffff),
        InteractionTestMode::And,
    )
}

/// What one body's collider touched, gathered by the world's steps for its node (`Contacts`).
#[derive(Default)]
struct Contacts {
    started: f64,
    with: HashSet<u64>,
    force: f64,
    pending: Option<HashSet<u64>>,
}

type SharedContacts = Arc<Mutex<Contacts>>;

fn lock(c: &SharedContacts) -> std::sync::MutexGuard<'_, Contacts> {
    c.lock().unwrap_or_else(|e| e.into_inner())
}

/// A Rapier world with what rapier.js's `World` holds, its event queue, and the node's `PhysicsWorld`.
pub struct World {
    /// The World node that made it (freed with it).
    owner: String,
    /// `world.gravity`, as JavaScript numbers.
    gravity: [f64; 3],
    params: IntegrationParameters,
    islands: IslandManager,
    broad_phase: BroadPhaseBvh,
    narrow_phase: NarrowPhase,
    bodies: RigidBodySet,
    colliders: ColliderSet,
    soft_bodies: SoftBodySet,
    impulse_joints: ImpulseJointSet,
    multibody_joints: MultibodyJointSet,
    ccd: CCDSolver,
    pipeline: PhysicsPipeline,
    events: ChannelEventCollector,
    collisions: Receiver<CollisionEvent>,
    forces: Receiver<ContactForceEvent>,
    /// Collider handle → its body's contacts.
    contacts: HashMap<u64, SharedContacts>,
    /// Simulated time not yet stepped (s).
    acc: f64,
}

impl World {
    /// `new R.World({ x: 0, y: -9.81, z: 0 })` and `new R.EventQueue(true)`.
    fn new(owner: &str) -> Self {
        let mut pipeline = PhysicsPipeline::new();
        pipeline.counters.disable();
        let (collision_tx, collisions) = channel();
        let (force_tx, forces) = channel();
        let (tear_tx, _) = channel();
        World {
            owner: owner.to_owned(),
            gravity: [0.0, -9.81, 0.0],
            params: IntegrationParameters::default(),
            islands: IslandManager::new(),
            broad_phase: BroadPhaseBvh::new(),
            narrow_phase: NarrowPhase::new(),
            bodies: RigidBodySet::new(),
            colliders: ColliderSet::new(),
            soft_bodies: SoftBodySet::new(),
            impulse_joints: ImpulseJointSet::new(),
            multibody_joints: MultibodyJointSet::new(),
            ccd: CCDSolver::new(),
            pipeline,
            events: ChannelEventCollector::new(collision_tx, force_tx, tear_tx),
            collisions,
            forces,
            contacts: HashMap::new(),
            acc: 0.0,
        }
    }

    /// `world.step(queue)`: the queue drains itself first (`autoDrain`).
    fn step(&mut self) {
        while self.collisions.try_recv().is_ok() {}
        while self.forces.try_recv().is_ok() {}
        let g = Vector::new(f(self.gravity[0]), f(self.gravity[1]), f(self.gravity[2]));
        self.pipeline.step(
            g,
            &self.params,
            &mut self.islands,
            &mut self.broad_phase,
            &mut self.narrow_phase,
            &mut self.bodies,
            &mut self.colliders,
            &mut self.impulse_joints,
            &mut self.multibody_joints,
            &mut self.soft_bodies,
            &mut self.ccd,
            &(),
            &self.events,
        );
    }

    /// `world.bodies.forEach((b) => b.wakeUp())`, in the handles' order.
    fn wake_all(&mut self) {
        let handles: Vec<RigidBodyHandle> = self.bodies.iter().map(|(h, _)| h).collect();
        for h in handles {
            if let Some(b) = self.bodies.get_mut(h) {
                b.wake_up(true);
            }
        }
    }

    /// `world.createCollider(desc, parent)`.
    fn create_collider(&mut self, c: Collider, parent: Option<RigidBodyHandle>) -> ColliderHandle {
        match parent {
            Some(b) => self.colliders.insert_with_parent(c, b, &mut self.bodies),
            None => self.colliders.insert(c),
        }
    }

    /// `world.removeCollider(collider, wakeUp)`.
    fn remove_collider(&mut self, h: ColliderHandle, wake_up: bool) {
        self.colliders.remove(h, &mut self.islands, &mut self.bodies, &mut self.soft_bodies, wake_up);
    }

    /// `world.removeRigidBody(body)`.
    fn remove_body(&mut self, h: RigidBodyHandle) {
        self.bodies.remove(
            h,
            &mut self.islands,
            &mut self.colliders,
            &mut self.impulse_joints,
            &mut self.multibody_joints,
            &mut self.soft_bodies,
            true,
        );
    }

    fn body(&mut self, h: RigidBodyHandle) -> Option<&mut RigidBody> {
        self.bodies.get_mut(h)
    }

    fn body_ref(&self, h: RigidBodyHandle) -> Option<&RigidBody> {
        self.bodies.get(h)
    }

    /// `touch(pw, self, other, started)`.
    fn touch(&self, me: u64, other: u64, started: bool) {
        let Some(c) = self.contacts.get(&me) else { return };
        let mut c = lock(c);
        if started {
            if !c.pending.as_mut().is_some_and(|p| p.remove(&other)) {
                c.started += 1.0;
            }
            c.with.insert(other);
        } else {
            c.with.remove(&other);
        }
    }

    /// `stepWorld`: a frame of `dt` seconds at `speed`. Returns the steps taken.
    // `!(x > 0)`, as the JS reads: NaN steps nothing.
    #[allow(clippy::neg_cmp_op_on_partial_ord)]
    fn step_frame(&mut self, dt: f64, speed: f64) -> u32 {
        for c in self.contacts.values() {
            let mut c = lock(c);
            c.started = 0.0;
            c.force = 0.0;
        }
        if !(speed > 0.0) || !(dt > 0.0) {
            return 0;
        }
        let h = STEP * js_min(1.0, speed);
        self.params.dt = f(h);
        self.acc = js_min(self.acc + dt * speed, h * f64::from(MAX_STEPS));
        let mut n = 0;
        while self.acc >= h * (1.0 - 1e-6) && n < MAX_STEPS {
            self.step();
            self.acc -= h;
            n += 1;
            while let Ok(e) = self.collisions.try_recv() {
                let (a, b, started) = match e {
                    CollisionEvent::Started(a, b, _) => (flat(a), flat(b), true),
                    CollisionEvent::Stopped(a, b, _) => (flat(a), flat(b), false),
                };
                self.touch(a, b, started);
                self.touch(b, a, started);
            }
            while let Ok(e) = self.forces.try_recv() {
                let force = f64::from(e.total_force_magnitude);
                for h in [flat(e.collider1), flat(e.collider2)] {
                    if let Some(c) = self.contacts.get(&h) {
                        let mut c = lock(c);
                        if force > c.force {
                            c.force = force;
                        }
                    }
                }
            }
        }
        // A carried-over contact the step didn't start again has ended.
        if n > 0 {
            for c in self.contacts.values() {
                let mut c = lock(c);
                if let Some(pending) = c.pending.take() {
                    for h in pending {
                        c.with.remove(&h);
                    }
                }
            }
        }
        n
    }

    /// `swapCollider`: what the old collider touched, and what touched it, carry over to the new.
    fn swap_collider(&mut self, old: u64, new: u64, own: &SharedContacts) {
        self.contacts.remove(&old);
        {
            let mut o = lock(own);
            o.pending = Some(o.with.clone());
        }
        self.contacts.insert(new, own.clone());
        for c in self.contacts.values() {
            if Arc::ptr_eq(c, own) {
                continue;
            }
            let mut c = lock(c);
            if !c.with.remove(&old) {
                continue;
            }
            c.with.insert(new);
            c.pending.get_or_insert_with(HashSet::new).insert(new);
        }
    }

    /// `forgetCollider`.
    fn forget_collider(&mut self, h: u64) {
        self.contacts.remove(&h);
        for c in self.contacts.values() {
            lock(c).with.remove(&h);
        }
    }
}

/// A flow's physics worlds (shared state, as the app's `PhysicsWorld` objects are the World nodes').
#[derive(Default)]
pub struct Physics {
    /// The last world's number.
    made: u32,
    worlds: HashMap<u32, World>,
    /// Each Body node's body, for its removal when the node goes in an edit (its dispose has no
    /// way to the world).
    owned: HashMap<String, (u32, RigidBodyHandle, Option<ColliderHandle>)>,
}

impl Physics {
    fn world(&mut self, id: Option<u32>) -> Option<&mut World> {
        id.and_then(|id| self.worlds.get_mut(&id))
    }

    /// The world a value on a wire names, if it is still alive (`world.alive`).
    fn alive(&self, v: &Value) -> Option<u32> {
        let Value::Opaque(s) = v else { return None };
        let id = s.strip_prefix("handle:physics#")?.parse().ok()?;
        self.worlds.contains_key(&id).then_some(id)
    }
}

impl Shared for Physics {
    fn gc(&mut self, valid: &dyn Fn(&str) -> bool, _net: &mut dyn Net) {
        // A Body node gone: `release` takes its body out of its world (if alive).
        let gone: Vec<String> = self.owned.keys().filter(|n| !valid(n)).cloned().collect();
        for node in gone {
            if let Some((w, body, collider)) = self.owned.remove(&node)
                && let Some(world) = self.worlds.get_mut(&w)
            {
                if let Some(c) = collider {
                    world.forget_collider(flat(c));
                }
                world.remove_body(body);
            }
        }
        // A World node gone: `free`.
        self.worlds.retain(|_, w| valid(&w.owner));
    }

    fn dispose_all(&mut self, _net: &mut dyn Net) {
        self.worlds.clear();
        self.owned.clear();
    }
}

fn world_handle(id: u32) -> Value {
    Value::Opaque(format!("handle:physics#{id}"))
}

// ── Physics World ──────────────────────────────────────────────────────────────────────────────

/// `physics-world`: a Rapier world, stepped each frame before the Physics Bodies wired to it.
#[derive(Default)]
pub struct PhysicsWorldNode {
    world: Option<u32>,
    floor: Option<ColliderHandle>,
    floor_y: f64,
    gravity: String,
}

impl PhysicsWorldNode {
    /// `free(st)`: the world goes (its bodies see it dead); Floor Y and the gravity key stay.
    fn free(&mut self, physics: &mut Physics) {
        if let Some(id) = self.world.take() {
            physics.worlds.remove(&id);
        }
        self.floor = None;
    }
}

impl Node for PhysicsWorldNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let reset = ctx.trig("reset");
        let gravity = [ctx.num("gravityX", 0.0), ctx.num("gravityY", -9.81), ctx.num("gravityZ", 0.0)];
        let floor_on = ctx.bool("floor", true);
        let floor_y = ctx.num("floorY", 0.0);
        let speed = js_max(0.0, ctx.num("speed", 1.0));
        let dt = ctx.delta_time;
        let owner = ctx.node_id.to_owned();
        let physics = ctx.shared::<Physics>();

        if reset {
            self.free(physics);
        }
        if physics.world(self.world).is_none() {
            physics.made += 1;
            let id = physics.made;
            physics.worlds.insert(id, World::new(&owner));
            self.world = Some(id);
            self.floor = None;
            self.gravity = String::new();
        }
        let id = self.world.unwrap_or_default();
        let Some(world) = physics.worlds.get_mut(&id) else { return Err(NodeError::new("no world")) };

        let gkey = gravity.map(number_to_string).join(",");
        if gkey != self.gravity {
            world.gravity = gravity;
            // A body at rest sleeps, and gravity changing doesn't wake it.
            if !self.gravity.is_empty() {
                world.wake_all();
            }
            self.gravity = gkey;
        }

        // The floor: a wide fixed slab whose top is at Floor Y, friction 1 and no bounce.
        if floor_on {
            match self.floor {
                None => {
                    let c = collider(
                        SharedShape::cuboid(FLOOR_HALF, 0.5, FLOOR_HALF),
                        [0.0, floor_y - 0.5, 0.0],
                        1.0,
                        0.0,
                        None,
                    );
                    self.floor = Some(world.create_collider(c, None));
                    self.floor_y = floor_y;
                }
                Some(h) if floor_y != self.floor_y => {
                    if let Some(c) = world.colliders.get_mut(h) {
                        c.set_translation(Vector::new(0.0, f(floor_y - 0.5), 0.0));
                    }
                    self.floor_y = floor_y;
                    world.wake_all();
                }
                Some(_) => {}
            }
        } else if let Some(h) = self.floor.take() {
            world.remove_collider(h, true);
        }

        world.step_frame(dt, speed);

        let bodies = world.bodies.len() as f64;
        let status = format!(
            "{} {}{}",
            number_to_string(bodies),
            if bodies == 1.0 { "body" } else { "bodies" },
            if speed == 0.0 { ", paused" } else { "" }
        );
        Ok(latch_core::outputs([
            ("world", world_handle(id)),
            ("bodies", Value::Num(bodies)),
            ("status", Value::Str(status)),
        ]))
    }

    fn dispose(&mut self, _net: &mut dyn Net) {
        // The world itself goes in `Physics::dispose_all` (Stop) or `gc` (the node deleted).
        *self = Self::default();
    }
}

/// A `ColliderDesc` made into a collider as the binding's `build_collider` does: rapier.js's
/// defaults (density 1, Average rules, all groups) unless given, events and rules for a body's.
fn collider(shape: SharedShape, at: [f64; 3], friction: f32, restitution: f32, body: Option<()>) -> Collider {
    let (rules, events) = match body {
        // A body's: `ActiveEvents.COLLISION_EVENTS | CONTACT_FORCE_EVENTS`, friction by Min, bounce by Max.
        Some(()) => (
            (CoefficientCombineRule::Min, CoefficientCombineRule::Max),
            ActiveEvents::COLLISION_EVENTS | ActiveEvents::CONTACT_FORCE_EVENTS,
        ),
        None => ((CoefficientCombineRule::Average, CoefficientCombineRule::Average), ActiveEvents::empty()),
    };
    ColliderBuilder::new(shape)
        .enabled(true)
        .position(Pose::from_parts(Vector::new(f(at[0]), f(at[1]), f(at[2])), Rotation::IDENTITY))
        .friction(friction)
        .restitution(restitution)
        .collision_groups(groups(0xffff_ffff))
        .solver_groups(groups(0xffff_ffff))
        .active_hooks(ActiveHooks::empty())
        .active_events(events)
        // `ActiveCollisionTypes.DEFAULT`: dynamic against dynamic, fixed and kinematic.
        .active_collision_types(ActiveCollisionTypes::from_bits(0b1111).unwrap_or_default())
        .sensor(false)
        .friction_combine_rule(rules.0)
        .restitution_combine_rule(rules.1)
        .contact_force_event_threshold(0.0)
        .contact_skin(0.0)
        .density(1.0)
        .build()
}

// ── Physics Body ───────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq)]
enum Shape {
    Box,
    Ball,
    Hull,
    Mesh,
}

impl Shape {
    fn pick(v: &str) -> Self {
        match v {
            "ball" => Shape::Ball,
            "hull" => Shape::Hull,
            "mesh" => Shape::Mesh,
            _ => Shape::Box,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Shape::Box => "box",
            Shape::Ball => "ball",
            Shape::Hull => "hull",
            Shape::Mesh => "mesh",
        }
    }
}

/// A pose as the node keeps one (`THREE.Vector3`, `THREE.Quaternion`).
#[derive(Clone, Copy, PartialEq)]
struct Pose3 {
    p: [f64; 3],
    q: [f64; 4],
}

const START: Pose3 = Pose3 { p: [0.0; 3], q: [0.0, 0.0, 0.0, 1.0] };

/// `physics-body`: one 3D object's body in a Physics World.
pub struct PhysicsBodyNode {
    world: Option<u32>,
    body: Option<RigidBodyHandle>,
    collider: Option<ColliderHandle>,
    obj: Option<u32>,
    key: String,
    shape_key: String,
    props: String,
    start: Pose3,
    written: Option<Pose3>,
    contacts: SharedContacts,
    note: Option<String>,
    hit_last: bool,
    hit_waiting: bool,
}

impl Default for PhysicsBodyNode {
    fn default() -> Self {
        PhysicsBodyNode {
            world: None,
            body: None,
            collider: None,
            obj: None,
            key: String::new(),
            shape_key: String::new(),
            props: String::new(),
            start: START,
            written: None,
            contacts: Arc::new(Mutex::new(Contacts::default())),
            note: None,
            hit_last: false,
            hit_waiting: false,
        }
    }
}

const MOVES: [(&str, &str); 3] = [("dynamic", "Falls"), ("fixed", "Stays"), ("kinematic", "Follows its position")];

/// `Number.isFinite` of each.
fn finite(vs: &[Value]) -> bool {
    vs.iter().all(|v| matches!(v, Value::Num(x) if x.is_finite()))
}

fn same(vs: &[Value], xs: &[f64]) -> bool {
    vs.len() == xs.len() && vs.iter().zip(xs).all(|(v, x)| strict_eq(v, &Value::Num(*x)))
}

fn nums<const N: usize>(vs: &[Value]) -> [f64; N] {
    std::array::from_fn(|i| vs.get(i).map(to_number).unwrap_or(f64::NAN))
}

/// `obj.traverse`: it, then its children's trees in order.
fn traverse(three: &Three, id: u32, out: &mut Vec<u32>) {
    out.push(id);
    if let Some(it) = three.get(id) {
        for c in it.children.clone() {
            traverse(three, c, out);
        }
    }
}

fn is_mesh(item: &Item) -> bool {
    matches!(item.kind.as_str(), "Mesh" | "InstancedMesh" | "SkinnedMesh")
}

/// `makeScale(x, y, z)`.
fn make_scale(s: [f64; 3]) -> math::M4 {
    [s[0], 0.0, 0.0, 0.0, 0.0, s[1], 0.0, 0.0, 0.0, 0.0, s[2], 0.0, 0.0, 0.0, 0.0, 1.0]
}

/// Points (x, y, z f32s) and the triangles between them (three indices each).
type Soup = (Vec<f32>, Vec<u32>);

/// A shape and where its centre sits in the object's frame, and the note on the status when
/// the shape isn't the one asked for.
type Fitted = (Option<(SharedShape, [f64; 3])>, Option<String>);

/// `objectVertices`: every vertex of the object's meshes in its own frame, scaled by its scale,
/// and their triangles. None when it has none.
fn object_vertices(three: &Three, obj: u32) -> Result<Option<Soup>, String> {
    let Some(item) = three.get(obj) else { return Ok(None) };
    let s: [f64; 3] = nums(&item.vec("scale"));
    if !(s[0].abs() > 1e-9 && s[1].abs() > 1e-9 && s[2].abs() > 1e-9) {
        return Ok(None);
    }
    let to_local = invert(&three.world_matrix(obj));
    let scale = make_scale(s);
    let mut points: Vec<f32> = Vec::new();
    let mut indices: Vec<u32> = Vec::new();
    let mut tree = Vec::new();
    traverse(three, obj, &mut tree);
    for o in tree {
        let Some(mesh) = three.get(o).filter(|m| is_mesh(m)) else { continue };
        let Some(geometry) = id_of(mesh.get("geometry")).and_then(|g| three.get(g)) else { continue };
        let g = pick::build(geometry)?;
        let count = g.position.len() / 3;
        if count == 0 {
            continue;
        }
        let m = math::multiply(&scale, &math::multiply(&to_local, &three.world_matrix(o)));
        let base = points.len() / 3;
        for v in g.position.chunks(3) {
            let p = apply_m4([f64::from(v[0]), f64::from(v[1]), f64::from(v[2])], &m);
            points.extend(p.iter().map(|x| *x as f32));
        }
        match &g.index {
            Some(index) => indices.extend(index.iter().map(|i| (base as f64 + i) as u32)),
            None => {
                let mut i = 0;
                while i + 2 < count {
                    indices.extend([(base + i) as u32, (base + i + 1) as u32, (base + i + 2) as u32]);
                    i += 3;
                }
            }
        }
    }
    Ok((!points.is_empty()).then_some((points, indices)))
}

/// `shapeKey`: the object, its scale and the geometries it draws (ids stand for uuids).
fn shape_key(three: &Three, obj: u32) -> String {
    let scale: Vec<String> = three
        .get(obj)
        .map(|i| i.vec("scale"))
        .unwrap_or_default()
        .iter()
        .map(|v| if v.is_nullish() { String::new() } else { to_js_string(v) })
        .collect();
    let mut parts = vec![format!("#{obj}"), scale.join(",")];
    let mut tree = Vec::new();
    traverse(three, obj, &mut tree);
    for o in tree {
        if let Some(g) = three.get(o).filter(|m| is_mesh(m)).and_then(|m| id_of(m.get("geometry"))) {
            parts.push(format!("#{g}"));
        }
    }
    parts.join("|")
}

/// `fitCollider`: a shape fitted to the object and where it sits, or a 1 m box (and a note).
/// None where rapier.js's desc would fail as the collider is made (a hull or mesh Rapier can't make).
fn fit_collider(three: &Three, obj: u32, shape: Shape) -> Result<Fitted, String> {
    let Some((points, indices)) = object_vertices(three, obj)? else {
        return Ok((
            Some((SharedShape::cuboid(0.5, 0.5, 0.5), [0.0; 3])),
            Some("Nothing to fit a shape to: it is a 1 m box".into()),
        ));
    };
    let vectors = || points.chunks(3).map(|v| Vector::new(v[0], v[1], v[2])).collect::<Vec<_>>();
    match shape {
        Shape::Mesh => {
            if indices.len() % 3 != 0 {
                return Ok((None, None));
            }
            let tris = indices.chunks(3).map(|t| [t[0], t[1], t[2]]).collect();
            let mesh = SharedShape::trimesh_with_flags(vectors(), tris, TriMeshFlags::empty()).ok();
            Ok((mesh.map(|m| (m, [0.0; 3])), None))
        }
        Shape::Hull => Ok((SharedShape::convex_hull(&vectors()).map(|h| (h, [0.0; 3])), None)),
        Shape::Box | Shape::Ball => {
            // `Box3.expandByPoint` over the Float32Array's points, then its centre and half size.
            let (mut min, mut max) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
            for v in points.chunks(3) {
                for k in 0..3 {
                    min[k] = js_min(min[k], f64::from(v[k]));
                    max[k] = js_max(max[k], f64::from(v[k]));
                }
            }
            let empty = (0..3).any(|k| max[k] < min[k]);
            let c: [f64; 3] = std::array::from_fn(|k| if empty { 0.0 } else { (min[k] + max[k]) * 0.5 });
            let half: [f64; 3] =
                std::array::from_fn(|k| js_max(if empty { 0.0 } else { (max[k] - min[k]) * 0.5 }, 1e-3));
            let s = if shape == Shape::Ball {
                SharedShape::ball(f(js_max(js_max(half[0], half[1]), half[2])))
            } else {
                SharedShape::cuboid(f(half[0]), f(half[1]), f(half[2]))
            };
            Ok((Some((s, c)), None))
        }
    }
}

impl PhysicsBodyNode {
    /// `release`: a falling body's object back where it started, and the body dropped.
    fn release(&mut self, three: &mut Three, physics: &mut Physics, owner: &str) {
        if let (Some(obj), Some(_)) = (self.obj, self.written)
            && let Some(item) = three.get_mut(obj)
        {
            item.set_nums("position", &self.start.p);
            item.set_nums("quaternion", &self.start.q);
        }
        self.written = None;
        if let Some(body) = self.body
            && let Some(world) = physics.world(self.world)
        {
            if let Some(c) = self.collider {
                world.forget_collider(flat(c));
            }
            world.remove_body(body);
        }
        physics.owned.remove(owner);
        self.body = None;
        self.collider = None;
        self.world = None;
        self.key.clear();
        self.shape_key.clear();
        self.props.clear();
        self.hit_last = false;
        self.hit_waiting = false;
        let mut c = lock(&self.contacts);
        c.with.clear();
        c.pending = None;
        c.started = 0.0;
        c.force = 0.0;
    }

    /// `fitShape`: a collider fitted to the object on the body it has (contacts carried over); a
    /// shape Rapier can't make is a box instead.
    fn fit_shape(
        &mut self,
        three: &Three,
        world: &mut World,
        obj: u32,
        shape: Shape,
    ) -> Result<Option<String>, NodeError> {
        let body = self.body.ok_or_else(|| NodeError::new("no body"))?;
        let make = |world: &mut World, s: Shape| -> Result<Option<(ColliderHandle, Option<String>)>, NodeError> {
            let (fit, note) = fit_collider(three, obj, s).map_err(NodeError::new)?;
            Ok(fit
                .map(|(shape, at)| (world.create_collider(collider(shape, at, 0.5, 0.0, Some(())), Some(body)), note)))
        };
        let (made, note) = match make(world, shape)? {
            Some(m) => m,
            None => {
                let (h, _) = make(world, Shape::Box)?.ok_or_else(|| NodeError::new("no box"))?;
                (h, Some(format!("Couldn\u{2019}t make a {} of it: it is a box", shape.name())))
            }
        };
        let old = self.collider.replace(made);
        match old {
            Some(old) => {
                world.remove_collider(old, true);
                world.swap_collider(flat(old), flat(made), &self.contacts);
            }
            None => {
                world.contacts.insert(flat(made), self.contacts.clone());
            }
        }
        Ok(note)
    }
}

impl Node for PhysicsBodyNode {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let world_in = ctx.input("world").clone();
        let object_in = ctx.input("object").clone();
        // Read every frame, so a press made before there is a body is spent, not kept for later.
        let reset_pressed = ctx.trig("reset");
        let push_pressed = ctx.trig("push");
        let moves_in = ctx.str("moves", "dynamic");
        let shape_in = ctx.str("shape", "box");
        let mass = js_max(0.001, ctx.num("mass", 1.0));
        let bounce = ctx.num("bounce", 0.3);
        let friction = ctx.num("friction", 0.5);
        let drag = js_max(0.0, ctx.num("drag", 0.0));
        let spin_drag = js_max(0.0, ctx.num("spinDrag", 0.05));
        let upright = ctx.bool("upright", false);
        let fast = ctx.bool("fast", false);
        let push = [ctx.num("pushX", 0.0), ctx.num("pushY", 5.0), ctx.num("pushZ", 0.0)];
        let owner = ctx.node_id.to_owned();

        let mut physics = std::mem::take(ctx.shared::<Physics>());
        let three = ctx.shared::<Three>();
        let result = self.step(
            three,
            &mut physics,
            &owner,
            &world_in,
            &object_in,
            Frame {
                reset_pressed,
                push_pressed,
                moves_in,
                shape_in,
                mass,
                bounce,
                friction,
                drag,
                spin_drag,
                upright,
                fast,
                push,
            },
        );
        *ctx.shared::<Physics>() = physics;
        result
    }

    fn dispose(&mut self, _net: &mut dyn Net) {
        // Its body goes with its world (Stop) or by `Physics::gc` (the node deleted).
        *self = Self::default();
    }
}

/// What a Body node reads of its frame.
struct Frame {
    reset_pressed: bool,
    push_pressed: bool,
    moves_in: String,
    shape_in: String,
    mass: f64,
    bounce: f64,
    friction: f64,
    drag: f64,
    spin_drag: f64,
    upright: bool,
    fast: bool,
    push: [f64; 3],
}

fn rotation(q: [f64; 4]) -> Rotation {
    Rotation::from_xyzw(f(q[0]), f(q[1]), f(q[2]), f(q[3]))
}

/// The binding's `rbSetRotation` and `rbSetNextKinematicRotation`: normalized, ignored when zero.
fn normalized(q: [f64; 4]) -> Option<Rotation> {
    let q = rotation(q);
    (q.length_squared() > 0.0).then(|| q.normalize())
}

fn v3(p: [f64; 3]) -> Vector {
    Vector::new(f(p[0]), f(p[1]), f(p[2]))
}

impl PhysicsBodyNode {
    #[allow(clippy::too_many_arguments)]
    fn step(
        &mut self,
        three: &mut Three,
        physics: &mut Physics,
        owner: &str,
        world_in: &Value,
        object_in: &Value,
        fr: Frame,
    ) -> Result<Outputs, NodeError> {
        let obj = three.object(object_in);
        let pw = physics.alive(world_in);
        let mut out = latch_core::outputs([("object", obj.map(handle).unwrap_or(Value::Null))]);

        if obj != self.obj {
            self.release(three, physics, owner);
            self.obj = obj;
            self.start = START;
            if let Some(item) = obj.and_then(|o| three.get(o)) {
                let (p, q) = (item.vec("position"), item.vec("quaternion"));
                if finite(&p) {
                    self.start.p = nums(&p);
                }
                if finite(&q) {
                    self.start.q = nums(&q);
                }
            }
        }
        let (Some(obj), Some(w)) = (obj, pw) else {
            if self.body.is_some() {
                self.release(three, physics, owner);
            }
            let p = obj.and_then(|o| three.get(o)).map(|i| i.vec("position")).unwrap_or_default();
            let at = |k: usize| match p.get(k) {
                Some(v) if !v.is_nullish() => v.clone(),
                _ => Value::Num(0.0),
            };
            out.insert("x".into(), at(0));
            out.insert("y".into(), at(1));
            out.insert("z".into(), at(2));
            out.insert("speed".into(), Value::Num(0.0));
            out.insert("hit".into(), Value::Num(0.0));
            out.insert("touching".into(), Value::Bool(false));
            out.insert("force".into(), Value::Num(0.0));
            out.insert(
                "status".into(),
                Value::Str(if pw.is_none() { "Wire a Physics World" } else { "Wire an object" }.into()),
            );
            return Ok(out);
        };

        // Where the nodes before it put the object, position and rotation apart.
        if let Some(item) = three.get(obj) {
            let (p, q) = (item.vec("position"), item.vec("quaternion"));
            if self.written.is_none_or(|w| !same(&p, &w.p)) && finite(&p) {
                self.start.p = nums(&p);
            }
            if self.written.is_none_or(|w| !same(&q, &w.q)) && finite(&q) {
                self.start.q = nums(&q);
            }
        }

        let moves = MOVES.iter().find(|m| m.0 == fr.moves_in).map_or("dynamic", |m| m.0);
        let dynamic = moves == "dynamic";
        let mut shape = Shape::pick(&fr.shape_in);
        let mesh_falls = dynamic && shape == Shape::Mesh;
        if mesh_falls {
            shape = Shape::Hull;
        }
        if self.world != Some(w) || moves != self.key || self.body.is_none() {
            self.release(three, physics, owner);
            if let Some(item) = three.get_mut(obj) {
                item.set_nums("position", &self.start.p);
                item.set_nums("quaternion", &self.start.q);
            }
            let kind = match moves {
                "dynamic" => RigidBodyType::Dynamic,
                "fixed" => RigidBodyType::Fixed,
                _ => RigidBodyType::KinematicPositionBased,
            };
            let world = physics.worlds.get_mut(&w).ok_or_else(|| NodeError::new("no world"))?;
            let body = RigidBodyBuilder::new(kind)
                .enabled(true)
                .pose(Pose::from_parts(v3(self.start.p), rotation(self.start.q)))
                .gravity_scale(1.0)
                .enabled_translations(true, true, true)
                .enabled_rotations(true, true, true)
                .linvel(Vector::ZERO)
                .angvel(Vector::ZERO)
                .linear_damping(0.0)
                .angular_damping(0.0)
                .can_sleep(true)
                .sleeping(false)
                .ccd_enabled(false)
                .dominance_group(0)
                .additional_solver_iterations(0)
                .additional_pgs_iterations(0)
                .soft_ccd_prediction(0.0)
                .additional_mass_properties(MassProperties::with_principal_inertia_frame(
                    Vector::ZERO,
                    0.0,
                    Vector::ZERO,
                    Rotation::IDENTITY,
                ))
                .build();
            self.body = Some(world.bodies.insert(body));
            self.world = Some(w);
            self.key = moves.to_owned();
        }
        let fit_key = format!("{}|{}", shape.name(), shape_key(three, obj));
        if fit_key != self.shape_key {
            let world = physics.worlds.get_mut(&w).ok_or_else(|| NodeError::new("no world"))?;
            let note = self.fit_shape(three, world, obj, shape)?;
            self.note =
                if mesh_falls { Some("A falling body can\u{2019}t be a Mesh: it uses its Hull".into()) } else { note };
            self.shape_key = fit_key;
            self.props.clear(); // a new collider: its mass, bounce and friction are set again
        }
        let (Some(body), Some(collider)) = (self.body, self.collider) else { return Err(NodeError::new("no body")) };
        physics.owned.insert(owner.to_owned(), (w, body, Some(collider)));
        let world = physics.worlds.get_mut(&w).ok_or_else(|| NodeError::new("no world"))?;

        let props = [fr.mass, fr.bounce, fr.friction, fr.drag, fr.spin_drag].map(number_to_string).join("|")
            + &format!("|{}|{}", fr.upright, fr.fast);
        if props != self.props {
            if let Some(c) = world.colliders.get_mut(collider) {
                c.set_restitution(f(js_min(1.0, js_max(0.0, fr.bounce))));
                c.set_friction(f(js_max(0.0, fr.friction)));
            }
            if dynamic {
                if let Some(c) = world.colliders.get_mut(collider) {
                    c.set_mass(f(fr.mass));
                }
                if let Some(b) = world.body(body) {
                    b.set_linear_damping(f(fr.drag));
                    b.set_angular_damping(f(fr.spin_drag));
                    b.lock_rotations(fr.upright, true);
                    if fr.upright {
                        b.set_angvel(Vector::ZERO, true);
                    }
                    b.enable_ccd(fr.fast);
                }
            }
            self.props = props;
        }

        if dynamic {
            if fr.reset_pressed
                && let Some(b) = world.body(body)
            {
                b.set_translation(v3(self.start.p), true);
                if let Some(q) = normalized(self.start.q) {
                    b.set_rotation(q, true);
                }
                b.set_linvel(Vector::ZERO, true);
                b.set_angvel(Vector::ZERO, true);
            }
            if fr.push_pressed
                && let Some(b) = world.body(body)
            {
                // A push adds this speed whatever the mass: an impulse of mass × speed.
                let m = f64::from(b.mass());
                b.apply_impulse(Vector::new(f(fr.push[0] * m), f(fr.push[1] * m), f(fr.push[2] * m)), true);
            }
            let (t, r) = match world.body_ref(body) {
                Some(b) => (b.translation(), *b.rotation()),
                None => return Err(NodeError::new("no body")),
            };
            let p = [f64::from(t.x), f64::from(t.y), f64::from(t.z)];
            let q = [f64::from(r.x), f64::from(r.y), f64::from(r.z), f64::from(r.w)];
            if let Some(item) = three.get_mut(obj) {
                item.set_nums("position", &p);
                item.set_nums("quaternion", &q);
            }
            self.written = Some(Pose3 { p, q });
        } else if moves == "kinematic" {
            // Follows: it moves there over the next step, so it has a speed and shoves what it meets.
            if let Some(b) = world.body(body) {
                b.set_next_kinematic_translation(v3(self.start.p));
                if let Some(q) = normalized(self.start.q) {
                    b.set_next_kinematic_rotation(q);
                }
            }
        } else {
            // Stays: placed where its object is.
            let (t, r) = match world.body_ref(body) {
                Some(b) => (b.translation(), *b.rotation()),
                None => return Err(NodeError::new("no body")),
            };
            let (p, q) = (self.start.p, self.start.q);
            let moved = [t.x, t.y, t.z].iter().zip(p).any(|(a, b)| f64::from(*a) != b);
            let turned = [r.x, r.y, r.z, r.w].iter().zip(q).any(|(a, b)| f64::from(*a) != b);
            if let Some(b) = world.body(body) {
                if moved {
                    b.set_translation(v3(p), true);
                }
                if turned && let Some(q) = normalized(q) {
                    b.set_rotation(q, true);
                }
            }
        }

        let (t, v) = match world.body_ref(body) {
            Some(b) => (b.translation(), b.linvel()),
            None => return Err(NodeError::new("no body")),
        };
        out.insert("x".into(), Value::Num(f64::from(t.x)));
        out.insert("y".into(), Value::Num(f64::from(t.y)));
        out.insert("z".into(), Value::Num(f64::from(t.z)));
        out.insert("speed".into(), Value::Num(js_hypot(&[f64::from(v.x), f64::from(v.y), f64::from(v.z)])));
        // Hit is a trigger: a contact starting the frame after a hit waits a frame.
        let c = lock(&self.contacts);
        let mut hit = 0.0;
        if self.hit_last {
            self.hit_waiting = self.hit_waiting || c.started > 0.0;
        } else if c.started > 0.0 || self.hit_waiting {
            hit = 1.0;
            self.hit_waiting = false;
        }
        self.hit_last = hit == 1.0;
        out.insert("hit".into(), Value::Num(hit));
        out.insert("touching".into(), Value::Bool(!c.with.is_empty()));
        out.insert("force".into(), Value::Num(c.force));
        let label = MOVES.iter().find(|m| m.0 == moves).map_or("Falls", |m| m.1);
        let status = self.note.clone().unwrap_or_else(|| format!("{label}, {}", shape.name()));
        out.insert("status".into(), Value::Str(status));
        Ok(out)
    }
}

pub const NODES: &[Ported] =
    &[Ported::new::<PhysicsWorldNode>("physics-world"), Ported::new::<PhysicsBodyNode>("physics-body")];

/// This crate's nodes.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    NODES.iter()
}
