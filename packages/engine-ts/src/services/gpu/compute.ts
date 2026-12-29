/**
 * GPU compute for G1 (docs/agents/plans/G1_BUFFERS_GPU_COMPUTE_2026-12.md): particle kernels in WGSL
 * on one shared WebGPU device, their positions read back each frame and drawn by the WebGL 3D scene
 * (Route A). Readback is double-buffered: a frame takes the newest finished result and never waits,
 * so positions trail the simulation by a frame or two.
 *
 * Kernels are WGSL, GPU code like the Shader node's GLSL: no JavaScript, no page access.
 */

/** A typed numeric buffer on a `buffer` port: `count` items of `stride` floats each. */
export interface FloatBuffer {
  data: Float32Array
  stride: number
  count: number
  /** Bumped whenever `data` changes, so readers upload only what's new. */
  version: number
}

export function isFloatBuffer(v: unknown): v is FloatBuffer {
  return !!v && typeof v === 'object' && (v as FloatBuffer).data instanceof Float32Array && typeof (v as FloatBuffer).stride === 'number'
}

let devicePromise: Promise<GPUDevice | null> | null = null
/** Bumped when the device is lost: kernels made on the old one rebuild. */
let deviceEpoch = 0

/** The shared device, or null without WebGPU. */
export function gpuDevice(): Promise<GPUDevice | null> {
  devicePromise ??= (async () => {
    const gpu = typeof navigator !== 'undefined' ? (navigator as Navigator & { gpu?: GPU }).gpu : undefined
    const adapter = await gpu?.requestAdapter().catch(() => null)
    if (!adapter) return null
    const device = await adapter.requestDevice().catch(() => null)
    if (!device) return null
    void device.lost.then(() => {
      devicePromise = null
      deviceEpoch++
    })
    return device
  })()
  return devicePromise
}

export function currentDeviceEpoch(): number {
  return deviceEpoch
}

/** What a kernel body sees: `p`, `v` (vec3f, read and write), `i` (u32), `fi` (f32 of i), `t`, `dt`, `a`–`d`, `hash(x)`. */
export function particleShader(body: string): string {
  return /* wgsl */ `
struct P { p: vec4f, v: vec4f };
struct U { t: f32, dt: f32, count: u32, seed: f32, a: f32, b: f32, c: f32, d: f32 };
@group(0) @binding(0) var<storage, read_write> ps: array<P>;
@group(0) @binding(1) var<storage, read_write> outp: array<vec4f>;
@group(0) @binding(2) var<uniform> u: U;
fn hash(x: f32) -> f32 { return fract(sin(x * 12.9898 + u.seed * 78.233) * 43758.5453); }
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= u.count) { return; }
  var p = ps[i].p.xyz;
  var v = ps[i].v.xyz;
  let fi = f32(i);
  let t = u.t; let dt = u.dt; let a = u.a; let b = u.b; let c = u.c; let d = u.d;
  {
${body}
  }
  ps[i] = P(vec4f(p, 1.0), vec4f(v, 0.0));
  outp[i] = vec4f(p, 1.0);
}`
}

/** Lines of template before the body: WGSL's line numbers minus this are the body's. */
const BODY_OFFSET = particleShader('@@BODY@@').split('\n').findIndex((l) => l.includes('@@BODY@@'))

export interface StepParams {
  t: number
  dt: number
  seed: number
  a: number
  b: number
  c: number
  d: number
}

/**
 * A particle system on the GPU: `count` particles moved by a WGSL body each `step`. `positions`
 * is the newest result read back (xyz + 1 per particle), or null before the first arrives.
 */
export class ParticleKernel {
  readonly positions: FloatBuffer
  private readonly state: GPUBuffer
  private readonly out: GPUBuffer
  private readonly uniforms: GPUBuffer
  private readonly staging: GPUBuffer[]
  private readonly free: boolean[]
  private readonly pipeline: GPUComputePipeline
  private readonly bind: GPUBindGroup
  private readonly uniformData = new ArrayBuffer(32)
  private disposed = false
  readonly epoch = deviceEpoch

  private constructor(private readonly device: GPUDevice, readonly count: number, pipeline: GPUComputePipeline, init: Float32Array) {
    const stateBytes = count * 32
    const outBytes = count * 16
    this.state = device.createBuffer({ size: stateBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
    device.queue.writeBuffer(this.state, 0, init as Float32Array<ArrayBuffer>)
    this.out = device.createBuffer({ size: outBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })
    this.uniforms = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    this.staging = [0, 1].map(() => device.createBuffer({ size: outBytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }))
    this.free = [true, true]
    this.pipeline = pipeline
    this.bind = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.state } },
        { binding: 1, resource: { buffer: this.out } },
        { binding: 2, resource: { buffer: this.uniforms } },
      ],
    })
    this.positions = { data: new Float32Array(count * 4), stride: 4, count: 0, version: 0 }
  }

  /**
   * Compile `body` and start `count` particles at `init` (8 floats each: x y z 1, vx vy vz 0).
   * Throws with WGSL's own message when the body doesn't compile.
   */
  static async create(device: GPUDevice, body: string, count: number, init: Float32Array): Promise<ParticleKernel> {
    const module = device.createShaderModule({ code: particleShader(body) })
    const info = await module.getCompilationInfo()
    const errors = info.messages.filter((m) => m.type === 'error')
    if (errors.length) {
      // Line numbers as the body's own, not the template's.
      throw new Error(errors.map((m) => `line ${Math.max(1, m.lineNum - BODY_OFFSET)}: ${m.message}`).join('; '))
    }
    // The async pipeline call reports failure by rejecting (not into an error scope).
    let pipeline: GPUComputePipeline
    try {
      pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } })
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : String(e), { cause: e })
    }
    // Buffers and the bind group: a body that closes the template early can leave `main` not using a
    // binding, so 'auto' drops it and the bind group fails here, as the node's error, not every frame.
    device.pushErrorScope('validation')
    const kernel = new ParticleKernel(device, count, pipeline, init)
    const err = await device.popErrorScope()
    if (err) {
      kernel.dispose()
      throw new Error(err.message)
    }
    return kernel
  }

  /** One simulation step; copies the result out when a staging buffer is free (never waits). */
  step(s: StepParams): void {
    if (this.disposed) return
    const f = new Float32Array(this.uniformData)
    const u = new Uint32Array(this.uniformData)
    f[0] = s.t; f[1] = s.dt; u[2] = this.count; f[3] = s.seed
    f[4] = s.a; f[5] = s.b; f[6] = s.c; f[7] = s.d
    this.device.queue.writeBuffer(this.uniforms, 0, this.uniformData)
    const enc = this.device.createCommandEncoder()
    const pass = enc.beginComputePass()
    pass.setPipeline(this.pipeline)
    pass.setBindGroup(0, this.bind)
    pass.dispatchWorkgroups(Math.ceil(this.count / 64))
    pass.end()
    const k = this.free.indexOf(true)
    if (k >= 0) enc.copyBufferToBuffer(this.out, 0, this.staging[k], 0, this.count * 16)
    this.device.queue.submit([enc.finish()])
    if (k < 0) return
    this.free[k] = false
    const staging = this.staging[k]
    staging.mapAsync(GPUMapMode.READ).then(
      () => {
        if (!this.disposed) {
          this.positions.data.set(new Float32Array(staging.getMappedRange()))
          this.positions.count = this.count
          this.positions.version++
          staging.unmap()
        }
        this.free[k] = true
      },
      () => { this.free[k] = true }, // destroyed meanwhile, or the device was lost
    )
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const b of [this.state, this.out, this.uniforms, ...this.staging]) b.destroy()
  }
}
