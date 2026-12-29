//! GPU Particles (`registry/3d/gpu-particles`, `kernels.ts`): particles moved each frame, their
//! positions out as a buffer (x, y, z, 1 a particle) for Points 3D. The app moves them on the GPU
//! when WebGPU is there and on the CPU (up to 20,000, the presets only) when it isn't; this host
//! has no WebGPU device for it, so it runs the CPU path, as the app does without one. A custom
//! WGSL kernel says it needs WebGPU, as the app does there.
//!
//! The build is the app's `build()`: started in a frame (the status says "Starting…" and any
//! system already running keeps running), it lands before the next, once `gpuDevice()` has
//! answered there is no device.

use latch_core::registry::{Parity, Ported};
use latch_core::{Ctx, Node, NodeError, Outputs};
use latch_value::math::sin;
use latch_value::number::{js_hypot, js_max, js_min, number_to_string};
use latch_value::{Map, Value};
use std::f64::consts::PI;
use std::sync::Arc;

/// The most the CPU runs.
pub const CPU_MAX: usize = 20_000;
const MAX: f64 = 1_000_000.0;
const NEEDS_WEBGPU: &str = "a custom kernel needs WebGPU (Chrome or Edge on desktop, Safari 26)";

#[derive(Clone, Copy, PartialEq, Debug)]
enum Preset {
    Swirl,
    Fountain,
    Orbit,
    Custom,
}

impl Preset {
    fn name(self) -> &'static str {
        match self {
            Preset::Swirl => "swirl",
            Preset::Fountain => "fountain",
            Preset::Orbit => "orbit",
            Preset::Custom => "custom",
        }
    }
}

/// A count as `n.toLocaleString()` writes it in the recorders' locale (en-US): grouped in threes.
fn grouped(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// `rng(seed)`: mulberry32, from `seed >>> 0 || 1`.
fn rng(seed: f64) -> impl FnMut() -> f64 {
    let s0 = latch_value::number::to_uint32(seed);
    let mut s: u32 = if s0 == 0 { 1 } else { s0 };
    move || {
        s = s.wrapping_add(0x6d2b_79f5);
        let mut x = s;
        x = (x ^ (x >> 15)).wrapping_mul(x | 1);
        x ^= x.wrapping_add((x ^ (x >> 7)).wrapping_mul(x | 61));
        f64::from(x ^ (x >> 14)) / 4_294_967_296.0
    }
}

/// `initialState(preset, count, seed)`: 8 floats a particle (x y z 1, vx vy vz 0).
fn initial_state(preset: Preset, count: usize, seed: f64) -> Vec<f32> {
    let mut s = vec![0.0f32; count * 8];
    let mut r = rng(seed);
    for i in 0..count {
        let o = i * 8;
        s[o + 3] = 1.0;
        match preset {
            Preset::Fountain => {
                // Below the spout: they come up spread over the first seconds.
                s[o + 1] = (-1.001 - r() * 3.0) as f32;
                s[o + 5] = (-r() * 6.0) as f32;
            }
            Preset::Orbit => {
                let rad = 0.5 + r() * 1.5;
                let ang = r() * PI * 2.0;
                s[o] = (latch_value::math::cos(ang) * rad) as f32;
                s[o + 1] = ((r() - 0.5) * 0.1) as f32;
                s[o + 2] = (sin(ang) * rad) as f32;
                let sp = (1.2 / rad).sqrt();
                s[o + 4] = (-sin(ang) * sp) as f32;
                s[o + 6] = (latch_value::math::cos(ang) * sp) as f32;
            }
            // A ball of radius 2.
            Preset::Swirl | Preset::Custom => {
                let (mut x, mut y, mut z);
                loop {
                    x = r() * 2.0 - 1.0;
                    y = r() * 2.0 - 1.0;
                    z = r() * 2.0 - 1.0;
                    if x * x + y * y + z * z <= 1.0 {
                        break;
                    }
                }
                s[o] = (x * 2.0) as f32;
                s[o + 1] = (y * 2.0) as f32;
                s[o + 2] = (z * 2.0) as f32;
            }
        }
    }
    s
}

fn fract(x: f64) -> f64 {
    x - x.floor()
}

fn hash(x: f64, seed: f64) -> f64 {
    fract(sin(x * 12.9898 + seed * 78.233) * 43758.5453)
}

/// `CpuParams`.
struct Params {
    t: f64,
    dt: f64,
    seed: f64,
    a: f64,
    b: f64,
}

/// `cpuStep(preset, s, out, q)`: one step in place, positions (x y z 1) written to `out`.
fn cpu_step(preset: Preset, s: &mut [f32], out: &mut [f32], q: &Params) {
    let n = s.len() / 8;
    for i in 0..n {
        let o = i * 8;
        let (mut px, mut py, mut pz) = (f64::from(s[o]), f64::from(s[o + 1]), f64::from(s[o + 2]));
        let (mut vx, mut vy, mut vz) = (f64::from(s[o + 4]), f64::from(s[o + 5]), f64::from(s[o + 6]));
        match preset {
            Preset::Swirl => {
                let k = 0.2 + q.a * 2.0;
                vx = vx * 0.98 + (sin(py * 1.7 + q.t) * k - px * 0.2) * q.dt;
                vy = vy * 0.98 + (sin(pz * 1.3 + q.t * 0.7) * k - py * 0.2) * q.dt;
                vz = vz * 0.98 + (sin(px * 1.1 - q.t) * k - pz * 0.2) * q.dt;
            }
            Preset::Fountain => vy -= (1.0 + q.a * 8.0) * q.dt,
            Preset::Orbit | Preset::Custom => {
                let r = js_max(js_hypot(&[px, py, pz]), 0.15);
                let g = ((0.2 + q.a * 2.0) * q.dt) / (r * r * r);
                vx -= px * g;
                vy -= py * g;
                vz -= pz * g;
            }
        }
        px += vx * q.dt;
        py += vy * q.dt;
        pz += vz * q.dt;
        if preset == Preset::Fountain && py < -1.0 {
            let spread = 0.5 + q.b * 2.0;
            let fi = i as f64;
            px = 0.0;
            py = -1.0;
            pz = 0.0;
            vx = (hash(fi + q.t * 13.7, q.seed) - 0.5) * spread;
            vy = 2.5 + hash(fi * 1.31 + q.t * 7.1, q.seed) * 2.0;
            vz = (hash(fi * 2.17 + q.t * 3.3, q.seed) - 0.5) * spread;
        }
        s[o] = px as f32;
        s[o + 1] = py as f32;
        s[o + 2] = pz as f32;
        s[o + 4] = vx as f32;
        s[o + 5] = vy as f32;
        s[o + 6] = vz as f32;
        out[i * 4..i * 4 + 4].copy_from_slice(&[px as f32, py as f32, pz as f32, 1.0]);
    }
}

/// The CPU system: its preset, state, and the buffer it writes (`{ data, stride: 4, count, version }`).
struct Cpu {
    preset: Preset,
    state: Vec<f32>,
    data: Arc<Vec<f32>>,
    version: f64,
}

/// A build started this frame, landing before the next.
struct Build {
    key: String,
    preset: Preset,
    count: usize,
    seed: f64,
}

/// `GpuParticlesState`, as this host has it (no kernel, ever).
#[derive(Default)]
pub struct GpuParticles {
    key: String,
    building: bool,
    pending: Option<Build>,
    error: String,
    t: f64,
    cpu: Option<Cpu>,
}

impl GpuParticles {
    /// The rest of `build()`, after `await gpuDevice()` found no device.
    fn land(&mut self, b: Build) {
        self.cpu = None;
        if b.preset == Preset::Custom {
            self.key = b.key;
            self.error = NEEDS_WEBGPU.into();
        } else {
            let n = b.count.min(CPU_MAX);
            self.cpu = Some(Cpu {
                preset: b.preset,
                state: initial_state(b.preset, n, b.seed),
                data: Arc::new(vec![0.0; n * 4]),
                version: 0.0,
            });
            if b.count > CPU_MAX {
                self.error = format!("No WebGPU here: running {} on the CPU", grouped(CPU_MAX));
            }
            self.key = b.key;
            self.t = 0.0;
        }
        self.building = false;
    }
}

impl Node for GpuParticles {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        if let Some(b) = self.pending.take() {
            self.land(b);
        }
        let preset = match ctx.str("kernel", "swirl").as_str() {
            "fountain" => Preset::Fountain,
            "orbit" => Preset::Orbit,
            "custom" => Preset::Custom,
            _ => Preset::Swirl,
        };
        let body = if preset == Preset::Custom { ctx.str("code", CUSTOM_EXAMPLE) } else { String::new() };
        // `Math.max(1, Math.min(MAX, Math.floor(ctx.num('count', 50_000) || 1)))`.
        let n = ctx.num("count", 50_000.0);
        let count = js_max(1.0, js_min(MAX, if n == 0.0 || n.is_nan() { 1.0 } else { n }.floor())) as usize;
        let seed = ctx.num("seed", 1.0).floor();
        let reset = ctx.trig("reset");
        // The device's epoch is 0: this host never had one to lose.
        let key = format!("{}|{}|{}|0|{}", preset.name(), count, number_to_string(seed), body);
        if (key != self.key || reset) && !self.building {
            self.building = true;
            self.error.clear();
            self.pending = Some(Build { key, preset, count, seed });
        }
        let val = |ctx: &Ctx<'_>, id: &str| match ctx.input(id) {
            Value::Num(x) => *x,
            _ => ctx.num(id, 0.5),
        };
        let dt = js_min(0.05, js_max(0.0, ctx.delta_time)) * ctx.num("speed", 1.0);
        self.t += dt;
        let q = Params { t: self.t, dt, seed, a: val(ctx, "a"), b: val(ctx, "b") };

        let mut positions = Value::Null;
        let mut n = 0;
        if let Some(cpu) = self.cpu.as_mut() {
            let data = Arc::make_mut(&mut cpu.data);
            cpu_step(cpu.preset, &mut cpu.state, data, &q);
            cpu.version += 1.0;
            n = cpu.data.len() / 4;
            let mut m = Map::new();
            m.insert("data".into(), Value::F32(cpu.data.clone()));
            m.insert("stride".into(), Value::Num(4.0));
            m.insert("count".into(), Value::Num(n as f64));
            m.insert("version".into(), Value::Num(cpu.version));
            positions = Value::object(m);
        }
        let status = if !self.error.is_empty() {
            self.error.clone()
        } else if self.building {
            "Starting…".into()
        } else if n > 0 {
            format!("{} particles on the CPU", grouped(n))
        } else {
            String::new()
        };
        let error =
            if !self.error.is_empty() && self.cpu.is_none() { Value::Str(self.error.clone()) } else { Value::Null };
        Ok(latch_core::outputs([
            ("positions", positions),
            ("count", Value::Num(n as f64)),
            ("status", Value::Str(status)),
            ("_error", error),
        ]))
    }

    fn dispose(&mut self, _net: &mut dyn latch_core::net::Net) {
        *self = GpuParticles::default();
    }
}

/// `CUSTOM_EXAMPLE`: what Custom starts with.
const CUSTOM_EXAMPLE: &str = "// p, v: position and velocity (vec3f); fi: index; t, dt: time; a–d: inputs; hash(x): 0–1
let wave = sin(p.x * 2.0 + t) * a;
v = v * 0.95 + vec3f(0.0, wave, 0.0) * dt;
p = p + v * dt;";

pub const NODES: &[Ported] = &[Ported::new::<GpuParticles>("gpu-particles").parity(Parity::Exact)];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_are_grouped_as_en_us_writes_them() {
        assert_eq!(grouped(7), "7");
        assert_eq!(grouped(20_000), "20,000");
        assert_eq!(grouped(1_000_000), "1,000,000");
        assert_eq!(grouped(999), "999");
    }

    #[test]
    fn mulberry_starts_as_the_app_s() {
        // kernels.ts's rng(1): its first draws.
        let mut r = rng(1.0);
        let first = r();
        assert!((0.0..1.0).contains(&first));
        let mut zero = rng(0.0);
        assert_eq!(zero(), rng(1.0)());
    }
}
