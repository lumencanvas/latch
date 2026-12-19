//! Particles 3D's particle system: three.quarks 0.18.0 (`quarks.core` and `three.quarks`, MIT,
//! Alchemist0823), the parts the node builds, operation for operation, so a particle's numbers
//! come out with the same bits.
//!
//! The node's system is a looping `ParticleSystem` of one second, billboards in the emitter's
//! own space: a `ConeEmitter`, `SphereEmitter` or `PointEmitter`; `IntervalValue`s for life,
//! speed and size (one `Math.random()` each per particle, in that order, then the emitter's);
//! `ColorOverLife` on a two-colour `Gradient`, `SizeOverLife` on one `Bezier`, and `ApplyForce`
//! for gravity. Each node has its own `BatchedRenderer`, whose `SpriteBatch`es hold the particles'
//! instance buffer (`BILLBOARD_LAYOUT`: twelve floats a particle), described as three.js
//! describes it: the batch's geometry is an `InstancedBufferGeometry` with the plane's three
//! attributes and five interleaved ones on that buffer, its material a `ShaderMaterial`.
//!
//! A batch is kept per blending (`BaseBatchedRenderer.equals` compares the batch's copy of the
//! material with the system's): turning Glow off and on again goes back to the first batch, and a
//! batch with no system keeps the buffer it last wrote.

use super::{Item, Three, f32_numbers, handle, math};
use latch_value::math::{acos, cbrt, cos, sin};
use latch_value::{Map, Value};
use std::f64::consts::PI;

/// Where particles start and which way they go: the node's three emitters.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Shape {
    /// `ConeEmitter({ radius, angle })`: arc `2π`, thickness 1, random mode.
    Cone { radius: f64, angle: f64 },
    /// `SphereEmitter({ radius })`.
    Sphere { radius: f64 },
    /// `PointEmitter()`.
    Point,
}

/// `2.0 * Math.PI`, an emitter's default arc.
const ARC: f64 = 2.0 * PI;
/// An emitter's default thickness.
const THICKNESS: f64 = 1.0;
/// The system's `duration`: it loops every second.
const DURATION: f64 = 1.0;
/// `SpriteBatch`'s first `maxParticles`.
const FIRST_MAX: usize = 1000;
/// `BILLBOARD_LAYOUT`'s stride: offset 3, rotation 1, size 3, uvTile 1, colour 4.
const STRIDE: usize = 12;

/// `MathUtils.lerp` (quarks.core's).
fn lerp(x: f64, y: f64, t: f64) -> f64 {
    (1.0 - t) * x + t * y
}

/// A `SpriteParticle`, the fields the node's system writes. Its rotation and tile stay 0.
#[derive(Debug, Clone)]
struct Particle {
    start_speed: f64,
    position: [f64; 3],
    velocity: [f64; 3],
    age: f64,
    life: f64,
    start_size: [f64; 3],
    size: [f64; 3],
    speed_modifier: f64,
    color: [f64; 4],
    start_color: [f64; 4],
}

impl Default for Particle {
    fn default() -> Self {
        Particle {
            start_speed: 0.0,
            position: [0.0; 3],
            velocity: [0.0; 3],
            age: 0.0,
            life: 1.0,
            start_size: [1.0; 3],
            size: [1.0; 3],
            speed_modifier: 1.0,
            color: [0.0, 0.0, 0.0, 1.0],
            start_color: [0.0, 0.0, 0.0, 1.0],
        }
    }
}

impl Particle {
    /// `get died()`.
    fn died(&self) -> bool {
        self.age >= self.life
    }
}

/// `ContinuousLinearFunction.findKey` and `PiecewiseFunction.findFunction`: which key's span `t`
/// is in (a key's span ends where the next starts, the last's at 1), or -1. The binary search's
/// `right = mid - 1` can step past the key, which the scan after it then misses, as in quarks.
fn find_key(starts: &[f64], t: f64) -> isize {
    let n = starts.len() as isize;
    let start = |i: isize| starts[i as usize];
    let end = |i: isize| if i + 1 < n { starts[(i + 1) as usize] } else { 1.0 };
    let (mut left, mut right) = (0isize, n - 1);
    while left + 1 < right {
        let mid = (left + right) / 2;
        if t < start(mid) {
            right = mid - 1;
        } else if t > end(mid) {
            left = mid + 1;
        } else {
            return mid;
        }
    }
    let mut i = left;
    while i <= right {
        if t >= start(i) && t <= end(i) {
            return i;
        }
        i += 1;
    }
    -1
}

/// The node's `Gradient`: its colours (a `ContinuousLinearFunction` of `Vector3`s) and alphas
/// (one of numbers).
#[derive(Debug, Clone)]
struct Gradient {
    colors: Vec<([f64; 3], f64)>,
    alphas: Vec<(f64, f64)>,
}

impl Gradient {
    /// `genColor(memory, color, t)`: `[r, g, b, a]`.
    fn color(&self, t: f64) -> [f64; 4] {
        let starts: Vec<f64> = self.colors.iter().map(|k| k.1).collect();
        let n = self.colors.len();
        let i = find_key(&starts, t);
        let rgb = if i == -1 {
            self.colors[0].0
        } else if i as usize + 1 >= n {
            self.colors[n - 1].0
        } else {
            let i = i as usize;
            let end = if i + 1 < n { starts[i + 1] } else { 1.0 };
            let alpha = (t - starts[i]) / (end - starts[i]);
            // `value.copy(a).lerp(b, alpha)`: `x += (b.x - x) * alpha`.
            let (a, b) = (self.colors[i].0, self.colors[i + 1].0);
            [0, 1, 2].map(|c| a[c] + (b[c] - a[c]) * alpha)
        };
        let starts: Vec<f64> = self.alphas.iter().map(|k| k.1).collect();
        let n = self.alphas.len();
        let i = find_key(&starts, t);
        let a = if i == -1 {
            self.alphas[0].0
        } else if i as usize + 1 >= n {
            self.alphas[n - 1].0
        } else {
            let i = i as usize;
            let end = if i + 1 < n { starts[i + 1] } else { 1.0 };
            (self.alphas[i + 1].0 - self.alphas[i].0) * ((t - starts[i]) / (end - starts[i])) + self.alphas[i].0
        };
        [rgb[0], rgb[1], rgb[2], a]
    }
}

/// `PiecewiseBezier([[new Bezier(1, 1, end, end), 0]]).genValue(memory, t)`.
fn size_over_life(end: f64, t: f64) -> f64 {
    if find_key(&[0.0], t) == -1 {
        return 0.0;
    }
    // `(t - getStartX(0)) / (getEndX(0) - getStartX(0))`, then `Bezier.genValue`.
    let t = (t - 0.0) / (1.0 - 0.0);
    let p = [1.0, 1.0, end, end];
    let t2 = t * t;
    let t3 = t * t * t;
    let mt = 1.0 - t;
    let mt2 = mt * mt;
    let mt3 = mt2 * mt;
    p[0] * mt3 + p[1] * mt2 * t * 3.0 + p[2] * mt * t2 * 3.0 + p[3] * t3
}

/// How the node's system is made: its settings, each already clamped by the node.
#[derive(Debug, Clone)]
pub struct Settings {
    pub shape: Shape,
    pub lifetime: f64,
    pub speed: f64,
    pub size: f64,
    pub end_size: f64,
    /// Start and end colours, linear (`new THREE.Color(hex)`).
    pub start: [f64; 3],
    pub end: [f64; 3],
    /// `ApplyForce`'s magnitude, when there is gravity.
    pub gravity: Option<f64>,
}

/// A `ParticleSystem` as the node makes it, and its `emissionState`.
#[derive(Debug, Clone)]
pub struct System {
    shape: Shape,
    /// The `IntervalValue`s' ends: life, speed, size.
    life: [f64; 2],
    speed: [f64; 2],
    size: [f64; 2],
    gradient: Gradient,
    end_size: f64,
    gravity: Option<f64>,
    /// `emissionOverTime`'s value (a `ConstantValue` the node replaces each frame).
    pub rate: f64,
    /// `emissionState.waitEmiting`: what Burst adds to.
    pub wait: f64,
    time: f64,
    particles: Vec<Particle>,
    /// `particleNum`: the first this many of `particles` are alive.
    pub num: usize,
    /// `neededToUpdateRender`, set by the constructor: the first update hands the system back to
    /// its renderer (`updateSystem`: deleted from `systemToBatchIndex` and added again), inside
    /// that map's `forEach`, which then visits it again: a new system steps twice that frame.
    renderer_update: bool,
}

impl System {
    pub fn new(s: &Settings, rate: f64) -> System {
        System {
            shape: s.shape,
            life: [s.lifetime * 0.6, s.lifetime],
            speed: [s.speed * 0.7, s.speed],
            size: [s.size * 0.7, s.size],
            gradient: Gradient {
                colors: vec![(s.start, 0.0), (s.end, 1.0)],
                alphas: vec![(1.0, 0.0), (0.8, 0.6), (0.0, 1.0)],
            },
            end_size: s.end_size,
            gravity: s.gravity,
            rate,
            wait: 0.0,
            time: 0.0,
            particles: Vec::new(),
            num: 0,
            renderer_update: true,
        }
    }

    /// `ParticleSystem.update(delta)` for a system in a scene: emit, the behaviours, the motion,
    /// the dead swapped out. `down` is gravity's direction in the emitter's frame (`ApplyForce`'s
    /// vector, which the node keeps pointing at world down); `random` is `Math.random`.
    pub fn update(&mut self, delta: f64, down: [f64; 3], random: &mut dyn FnMut() -> f64) {
        let delta = if delta > 0.1 { 0.1 } else { delta };
        let again = std::mem::take(&mut self.renderer_update);
        self.emit(delta, random);
        // The emitter's own `update` does nothing in random mode. Then each behaviour over every
        // live particle: ColorOverLife, SizeOverLife, ApplyForce.
        let num = self.num;
        for p in &mut self.particles[..num] {
            if !p.died() {
                let c = self.gradient.color(p.age / p.life);
                p.color = [0, 1, 2, 3].map(|k| c[k] * p.start_color[k]);
            }
        }
        for p in &mut self.particles[..num] {
            if !p.died() {
                let v = size_over_life(self.end_size, p.age / p.life);
                p.size = [0, 1, 2].map(|k| p.start_size[k] * v);
            }
        }
        if let Some(g) = self.gravity {
            for p in &mut self.particles[..num] {
                if !p.died() {
                    let s = g * delta;
                    p.velocity = [0, 1, 2].map(|k| p.velocity[k] + down[k] * s);
                }
            }
        }
        for p in &mut self.particles[..num] {
            let s = delta * p.speed_modifier;
            p.position = [0, 1, 2].map(|k| p.position[k] + p.velocity[k] * s);
            p.age += delta;
        }
        let mut i = 0;
        while i < self.num {
            if self.particles[i].died() {
                self.particles.swap(i, self.num - 1);
                self.num -= 1;
            } else {
                i += 1;
            }
        }
        if again {
            self.update(delta, down, random);
        }
    }

    /// `emit(delta, emissionState, matrix)`: what's waiting spawned, then the rate's share of the
    /// frame added. The system loops; it has no bursts, and nothing emits by distance.
    fn emit(&mut self, delta: f64, random: &mut dyn FnMut() -> f64) {
        if self.time > DURATION {
            self.time -= DURATION;
        }
        let total = self.wait.ceil();
        self.spawn(total, random);
        self.wait -= total;
        self.wait += delta * self.rate;
        self.time += delta;
    }

    fn spawn(&mut self, count: f64, random: &mut dyn FnMut() -> f64) {
        let mut i = 0.0;
        while i < count {
            i += 1.0;
            self.num += 1;
            while self.particles.len() < self.num {
                self.particles.push(Particle::default());
            }
            let p = &mut self.particles[self.num - 1];
            p.speed_modifier = 1.0;
            p.start_color = [1.0; 4];
            p.color = p.start_color;
            p.start_speed = lerp(self.speed[0], self.speed[1], random());
            p.life = lerp(self.life[0], self.life[1], random());
            p.age = 0.0;
            let size = lerp(self.size[0], self.size[1], random());
            p.start_size = [size; 3];
            p.size = p.start_size;
            initialize(self.shape, p, random);
        }
    }
}

/// The emitter's `initialize(particle)`: where a particle starts and its velocity.
fn initialize(shape: Shape, p: &mut Particle, random: &mut dyn FnMut() -> f64) {
    match shape {
        Shape::Cone { radius, angle } => {
            // `getValueFromEmitterMode`, random mode, no spread.
            let u = random();
            let rand = lerp(1.0 - THICKNESS, 1.0, random());
            let theta = u * ARC;
            let r = rand.sqrt();
            let (sin_theta, cos_theta) = (sin(theta), cos(theta));
            p.position = [r * cos_theta, r * sin_theta, 0.0];
            let angle = angle * r;
            let (s, c) = (sin(angle), cos(angle));
            // `velocity.set(0, 0, cos).addScaledVector(position, sin).multiplyScalar(speed)`.
            let v = [0.0 + p.position[0] * s, 0.0 + p.position[1] * s, c + p.position[2] * s];
            p.velocity = v.map(|x| x * p.start_speed);
            p.position = p.position.map(|x| x * radius);
        }
        Shape::Sphere { radius } => {
            let u = random();
            let v = random();
            let rand = lerp(1.0 - THICKNESS, 1.0, random());
            let theta = u * ARC;
            let phi = acos(2.0 * v - 1.0);
            let (sin_theta, cos_theta) = (sin(theta), cos(theta));
            let (sin_phi, cos_phi) = (sin(phi), cos(phi));
            p.position = [sin_phi * cos_theta, sin_phi * sin_theta, cos_phi];
            p.velocity = p.position.map(|x| x * p.start_speed);
            let s = radius * rand;
            p.position = p.position.map(|x| x * s);
        }
        Shape::Point => {
            let u = random();
            let v = random();
            let theta = u * PI * 2.0;
            let phi = acos(2.0 * v - 1.0);
            let r = cbrt(random());
            let (sin_theta, cos_theta) = (sin(theta), cos(theta));
            let (sin_phi, cos_phi) = (sin(phi), cos(phi));
            let v = [r * sin_phi * cos_theta, r * sin_phi * sin_theta, r * cos_phi];
            p.velocity = v.map(|x| x * p.start_speed);
            p.position = [0.0; 3];
        }
    }
}

/// A `SpriteBatch`: its mesh (a `VFXBatch`), the geometry holding its instance buffer, the
/// blending of the material copy it was made with, and the buffer.
#[derive(Debug, Clone)]
pub struct Batch {
    pub mesh: u32,
    pub geometry: u32,
    pub material: u32,
    pub blending: f64,
    max: usize,
    array: Vec<f32>,
}

/// A Particles 3D node's rig (`particleRigs`): its group, the batched renderer in it, the
/// emitter, the batches, the system and which batch draws it.
#[derive(Debug, Clone)]
pub struct Rig {
    pub group: u32,
    pub renderer: u32,
    pub emitter: Option<u32>,
    pub batches: Vec<Batch>,
    pub system: Option<System>,
    /// The batch the system is in (`systemToBatchIndex`).
    pub batch: Option<usize>,
    /// The node's sprite material's blending (additive with Glow, normal without).
    pub blending: f64,
    /// `rig.gravity`: `ApplyForce`'s direction, when there is gravity.
    pub gravity: Option<[f64; 3]>,
    pub key: String,
}

/// `PlaneGeometry(1, 1, 1, 1)`'s attributes, three.quarks' `DEFAULT_GEOMETRY`.
const PLANE_NORMAL: [f32; 12] = [0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0];
const PLANE_POSITION: [f32; 12] = [-0.5, 0.5, 0.0, 0.5, 0.5, 0.0, -0.5, -0.5, 0.0, 0.5, -0.5, 0.0];
const PLANE_UV: [f32; 8] = [0.0, 1.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0];
const PLANE_INDEX: [f64; 6] = [0.0, 2.0, 1.0, 2.0, 3.0, 1.0];
/// `BILLBOARD_LAYOUT`'s attributes on the instance buffer: name, item size.
const INSTANCED: [(&str, usize); 5] = [("offset", 3), ("rotation", 1), ("size", 3), ("uvTile", 1), ("color", 4)];

fn plain_attribute(item_size: usize, a: &[f32]) -> Value {
    let mut m = Map::new();
    m.insert("itemSize".into(), Value::Num(item_size as f64));
    m.insert("count".into(), Value::Num((a.len() / item_size) as f64));
    m.insert("normalized".into(), Value::Bool(false));
    m.insert("array".into(), f32_numbers(a));
    Value::object(m)
}

impl Batch {
    /// The geometry's attributes as described: the plane's, then the five on the instance buffer
    /// (an `InterleavedBufferAttribute` writes the whole buffer and its `count`, a particle each).
    fn attributes(&self) -> Value {
        let mut m = Map::new();
        m.insert("normal".into(), plain_attribute(3, &PLANE_NORMAL));
        m.insert("position".into(), plain_attribute(3, &PLANE_POSITION));
        m.insert("uv".into(), plain_attribute(2, &PLANE_UV));
        let array = f32_numbers(&self.array);
        for (name, item_size) in INSTANCED {
            let mut a = Map::new();
            a.insert("itemSize".into(), Value::Num(item_size as f64));
            a.insert("count".into(), Value::Num((self.array.len() / STRIDE) as f64));
            a.insert("normalized".into(), Value::Bool(false));
            a.insert("array".into(), array.clone());
            m.insert(name.into(), Value::object(a));
        }
        Value::object(m)
    }
}

impl Three {
    /// The root of `id`'s tree is a `Scene` (`inScene`; a system outside one disposes itself).
    pub fn in_scene(&self, id: u32) -> bool {
        let mut at = id;
        while let Some(p) = self.parent(at) {
            at = p;
        }
        self.get(at).is_some_and(|i| i.kind == "Scene")
    }

    /// A new rig: a group holding its `BatchedRenderer`.
    pub fn particle_rig(&mut self) -> Rig {
        let group = self.make("Group");
        let renderer = self.make_as("Object3D", "BatchedRenderer");
        self.add(group, renderer);
        Rig {
            group,
            renderer,
            emitter: None,
            batches: Vec::new(),
            system: None,
            batch: None,
            blending: 1.0,
            gravity: None,
            key: String::new(),
        }
    }

    /// A kind made from another's defaults (three.quarks' classes keep their base's fields).
    fn make_as(&mut self, base: &str, kind: &str) -> u32 {
        let id = self.make(base);
        if let Some(it) = self.get_mut(id) {
            it.kind = kind.into();
        }
        id
    }

    /// `dropSystem(rig)`: the system out of its batch, its emitter out of the group.
    pub fn drop_particle_system(&mut self, rig: &mut Rig) {
        if rig.system.take().is_none() {
            return;
        }
        rig.batch = None;
        if let Some(e) = rig.emitter.take() {
            self.free(e);
        }
        rig.gravity = None;
    }

    /// The system built (`new ParticleSystem`, its behaviours, its emitter turned to point up and
    /// added to the group) and added to the renderer (`addSystem`): into the first batch of the
    /// same blending, or a new one.
    pub fn build_particle_system(&mut self, rig: &mut Rig, settings: &Settings, rate: f64) {
        let emitter = self.make_as("Object3D", "ParticleEmitter");
        let q = math::quat_from_euler_xyz(-PI / 2.0, 0.0, 0.0);
        if let Some(it) = self.get_mut(emitter) {
            it.set_nums("quaternion", &q);
        }
        self.add(rig.group, emitter);
        rig.emitter = Some(emitter);
        if settings.gravity.is_some() {
            rig.gravity = Some([0.0, -1.0, 0.0]);
        }
        rig.system = Some(System::new(settings, rate));
        let at = match rig.batches.iter().position(|b| b.blending == rig.blending) {
            Some(i) => i,
            None => {
                let batch = self.sprite_batch(rig.blending);
                self.add(rig.renderer, batch.mesh);
                rig.batches.push(batch);
                rig.batches.len() - 1
            }
        };
        rig.batch = Some(at);
    }

    /// `spriteTexture()`: the module's sprite, made once and kept. A 2D context that draws
    /// gradients makes it a canvas; the recorders' draws none, so it's the fallback, a 1 × 1
    /// white `DataTexture` flagged for upload, as it is here.
    fn particle_sprite(&mut self) -> u32 {
        if let Some(t) = self.particle_sprite {
            return t;
        }
        let t = self.make("DataTexture");
        if let Some(it) = self.get_mut(t) {
            it.set("data", Value::array(vec![Value::Num(255.0); 4]));
            it.set("version", Value::Num(1.0));
        }
        self.particle_sprite = Some(t);
        t
    }

    /// `new SpriteBatch(settings)`: a mesh, its buffers (`setupBuffers`) and its `ShaderMaterial`.
    fn sprite_batch(&mut self, blending: f64) -> Batch {
        let mesh = self.make_as("Mesh", "VFXBatch");
        let material = self.make("ShaderMaterial");
        let sprite = self.particle_sprite();
        if let Some(m) = self.get_mut(material) {
            m.set("transparent", Value::Bool(true));
            m.set("depthWrite", Value::Bool(false));
            m.set("blending", Value::Num(blending));
            // `rebuildMaterial()`: the sprite, and its matrix copied (three's identity until a
            // renderer updates it).
            let mut u = Map::new();
            u.insert("map".into(), handle(sprite));
            let identity = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
            u.insert("mapTransform".into(), Value::array(identity.iter().map(|x| Value::Num(*x)).collect()));
            m.set("uniforms", Value::object(u));
        }
        let mut batch = Batch { mesh, geometry: 0, material, blending, max: FIRST_MAX, array: Vec::new() };
        self.setup_buffers(&mut batch);
        if let Some(it) = self.get_mut(mesh) {
            it.set("material", handle(material));
        }
        batch
    }

    /// `setupBuffers()`: a new `InstancedBufferGeometry` with a zeroed buffer of `max` particles.
    fn setup_buffers(&mut self, batch: &mut Batch) {
        if batch.geometry != 0 {
            self.free(batch.geometry);
        }
        batch.array = vec![0.0; batch.max * STRIDE];
        let geometry = self.insert(Item {
            kind: "InstancedBufferGeometry".into(),
            props: Map::new(),
            parent: None,
            children: Vec::new(),
        });
        let attributes = batch.attributes();
        if let Some(g) = self.get_mut(geometry) {
            g.set("attributes", attributes);
            g.set("index", Value::array(PLANE_INDEX.iter().map(|x| Value::Num(*x)).collect()));
            g.set("drawRange", Value::array(vec![Value::Num(0.0), Value::Num(f64::INFINITY)]));
            g.set("instanceCount", Value::Num(0.0));
        }
        batch.geometry = geometry;
        if let Some(it) = self.get_mut(batch.mesh) {
            it.set("geometry", handle(geometry));
        }
    }

    /// `BaseSpriteBatch.update()` for each batch: the live system's particles written into its
    /// batch's buffer through the emitter's world matrix (grown first if they don't fit), its
    /// `instanceCount` the particles written; a batch with no system writes nothing and draws none.
    pub fn update_particle_batches(&mut self, rig: &mut Rig) {
        for b in &rig.batches {
            if let Some(g) = self.get_mut(b.geometry) {
                g.set("instanceCount", Value::Num(0.0));
            }
        }
        let (Some(system), Some(at), Some(emitter)) = (rig.system.as_ref(), rig.batch, rig.emitter) else { return };
        let e = self.world_matrix(emitter);
        let (_, _, scale) = math::decompose(&e);
        let (sx, sy, sz) = (scale[0].abs(), scale[1].abs(), scale[2].abs());
        let batch = &mut rig.batches[at];
        let count = system.num;
        if count > batch.max {
            while count >= batch.max {
                batch.max *= 2;
            }
            self.setup_buffers(batch);
        }
        for (index, p) in system.particles[..count].iter().enumerate() {
            let base = index * STRIDE;
            let a = &mut batch.array[base..base + STRIDE];
            a[3] = 0.0;
            let [x, y, z] = p.position;
            let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
            a[0] = ((e[0] * x + e[4] * y + e[8] * z + e[12]) * w) as f32;
            a[1] = ((e[1] * x + e[5] * y + e[9] * z + e[13]) * w) as f32;
            a[2] = ((e[2] * x + e[6] * y + e[10] * z + e[14]) * w) as f32;
            a[4] = (p.size[0] * sx) as f32;
            a[5] = (p.size[1] * sy) as f32;
            a[6] = (p.size[2] * sz) as f32;
            for k in 0..4 {
                a[8 + k] = p.color[k] as f32;
            }
            a[7] = 0.0;
        }
        let attributes = batch.attributes();
        let mut buffers = Map::new();
        buffers.insert("instance".into(), Value::f32s(batch.array.clone()));
        if let Some(g) = self.get_mut(batch.geometry) {
            g.set("attributes", attributes);
            g.set("instanceCount", Value::Num(count as f64));
            // The instance buffer itself, for a host that draws it (not described).
            g.set("buffers", Value::object(buffers));
        }
    }

    /// The rig's three.js objects let go of (`particleRigs`' dispose): the group out of its scene.
    pub fn free_particle_rig(&mut self, rig: Rig) {
        if let Some(p) = self.parent(rig.group) {
            self.remove(p, rig.group);
        }
        for b in &rig.batches {
            for id in [b.mesh, b.geometry, b.material] {
                self.free(id);
            }
        }
        if let Some(e) = rig.emitter {
            self.free(e);
        }
        self.free(rig.renderer);
        self.free(rig.group);
    }

    /// Gravity's direction in the emitter's frame: world down turned by the inverse of its world
    /// rotation (`getWorldQuaternion(q).invert()`, `(0, -1, 0).applyQuaternion(q)`).
    pub fn particle_down(&self, emitter: u32) -> [f64; 3] {
        let (_, q, _) = math::decompose(&self.world_matrix(emitter));
        let [qx, qy, qz, qw] = math::quat_invert(q);
        let [vx, vy, vz] = [0.0, -1.0, 0.0];
        let tx = 2.0 * (qy * vz - qz * vy);
        let ty = 2.0 * (qz * vx - qx * vz);
        let tz = 2.0 * (qx * vy - qy * vx);
        [vx + qw * tx + qy * tz - qz * ty, vy + qw * ty + qz * tx - qx * tz, vz + qw * tz + qx * ty - qy * tx]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_found_as_quarks_finds_them() {
        // Two keys: the first span is all of [0, 1].
        assert_eq!(find_key(&[0.0, 1.0], 0.5), 0);
        assert_eq!(find_key(&[0.0, 1.0], 1.0), 0);
        assert_eq!(find_key(&[0.0, 1.0], 1.5), -1);
        // Three: the middle one found, and past the end -1, which reads as the first key.
        assert_eq!(find_key(&[0.0, 0.6, 1.0], 0.3), 0);
        assert_eq!(find_key(&[0.0, 0.6, 1.0], 0.7), 1);
        assert_eq!(find_key(&[0.0, 0.6, 1.0], 1.2), -1);
    }

    #[test]
    fn particles_fade_and_grow_over_life() {
        let g = Gradient {
            colors: vec![([1.0, 0.0, 0.0], 0.0), ([0.0, 0.0, 1.0], 1.0)],
            alphas: vec![(1.0, 0.0), (0.8, 0.6), (0.0, 1.0)],
        };
        assert_eq!(g.color(0.0), [1.0, 0.0, 0.0, 1.0]);
        assert_eq!(g.color(0.5)[0], 0.5);
        assert!((g.color(0.8)[3] - 0.4).abs() < 1e-12);
        assert_eq!(size_over_life(2.0, 0.0), 1.0);
        assert_eq!(size_over_life(2.0, 1.0), 2.0);
        assert_eq!(size_over_life(2.0, 1.5), 0.0);
    }

    #[test]
    fn a_burst_spawns_its_count_and_the_dead_are_swapped_out() {
        let s = Settings {
            shape: Shape::Point,
            lifetime: 1.0,
            speed: 1.0,
            size: 1.0,
            end_size: 1.0,
            start: [1.0; 3],
            end: [1.0; 3],
            gravity: None,
        };
        let mut sys = System::new(&s, 0.0);
        sys.wait += 10.0;
        let mut n = 0.0;
        let mut random = || {
            n += 0.01;
            n
        };
        sys.update(0.05, [0.0, -1.0, 0.0], &mut random);
        assert_eq!(sys.num, 10);
        for _ in 0..40 {
            sys.update(0.05, [0.0, -1.0, 0.0], &mut random);
        }
        assert_eq!(sys.num, 0);
    }
}
