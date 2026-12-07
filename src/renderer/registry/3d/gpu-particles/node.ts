import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { press } from '@/engine/nodePresses'
import { currentDeviceEpoch, gpuDevice, ParticleKernel, type FloatBuffer } from '@/services/gpu/compute'
import { CUSTOM_EXAMPLE, PRESET_WGSL, cpuStep, initialState, type Preset } from './kernels'

/**
 * GPU Particles (G1 spike): up to a million particles moved by a WGSL kernel on the GPU each frame,
 * out as a Positions buffer for Points 3D. Presets, or your own kernel body (WGSL: GPU code like the
 * Shader node's GLSL, nothing else). Without WebGPU the presets run on the CPU, at most 20,000.
 */
export const CPU_MAX = 20_000
const MAX = 1_000_000

interface GpuParticlesState {
  key: string
  kernel: ParticleKernel | null
  building: boolean
  /** Bumped on dispose and on each rebuild: a build that finishes late for an old key is dropped. */
  gen: number
  error: string
  t: number
  // The CPU fallback.
  cpu: { preset: Preset; state: Float32Array; out: FloatBuffer } | null
  mode: 'gpu' | 'cpu' | ''
  /** A custom kernel the GPU was reset under (a loop that never ends?): not rebuilt until edited or Reset. */
  blocked: string
}

export const gpuParticlesStates = defineNodeState<GpuParticlesState>({
  label: 'gpu-particles',
  dispose: (st) => {
    st.gen++
    st.kernel?.dispose()
    st.kernel = null
    st.cpu = null
  },
})

const fresh = (): GpuParticlesState => ({ key: '', kernel: null, building: false, gen: 0, error: '', t: 0, cpu: null, mode: '', blocked: '' })

async function build(st: GpuParticlesState, key: string, body: string, preset: Preset | 'custom', count: number, seed: number): Promise<void> {
  const gen = ++st.gen
  st.building = true
  st.error = ''
  try {
    const device = await gpuDevice()
    if (gen !== st.gen) return
    st.kernel?.dispose()
    st.kernel = null
    st.cpu = null
    if (!device) {
      if (preset === 'custom') throw new Error('a custom kernel needs WebGPU (Chrome or Edge on desktop, Safari 26)')
      const n = Math.min(count, CPU_MAX)
      st.cpu = { preset, state: initialState(preset, n, seed), out: { data: new Float32Array(n * 4), stride: 4, count: n, version: 0 } }
      st.mode = 'cpu'
      if (count > CPU_MAX) st.error = `No WebGPU here: running ${CPU_MAX.toLocaleString()} on the CPU`
    } else {
      const kernel = await ParticleKernel.create(device, body, count, initialState(preset, count, seed))
      if (gen !== st.gen) { kernel.dispose(); return }
      st.kernel = kernel
      st.mode = 'gpu'
    }
    st.key = key
    st.t = 0
  } catch (e) {
    if (gen === st.gen) {
      st.key = key // don't retry the same broken kernel every frame
      st.error = e instanceof Error ? e.message : String(e)
    }
  } finally {
    if (gen === st.gen) st.building = false
  }
}

const definition: NodeDefinition = {
  id: 'gpu-particles',
  name: 'GPU Particles',
  version: '1.0.0',
  category: '3d',
  description: 'Up to a million particles moved on the GPU each frame (WGSL), as Positions for Points 3D',
  icon: 'sparkles',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'a', type: 'number', label: 'A' },
    { id: 'b', type: 'number', label: 'B' },
    { id: 'c', type: 'number', label: 'C' },
    { id: 'd', type: 'number', label: 'D' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
  ],
  outputs: [
    { id: 'positions', type: 'buffer', label: 'Positions', description: 'x, y, z, 1 per particle (into Points 3D)' },
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    {
      id: 'kernel', type: 'select', label: 'Motion', default: 'swirl',
      props: { options: [{ value: 'swirl', label: 'Swirl' }, { value: 'fountain', label: 'Fountain' }, { value: 'orbit', label: 'Orbit' }, { value: 'custom', label: 'Custom (WGSL)' }] },
    },
    { id: 'count', type: 'number', label: 'Count', default: 50_000, props: { min: 1, max: MAX, step: 1000 } },
    { id: 'speed', type: 'slider', label: 'Speed', default: 1, props: { min: 0, max: 4, step: 0.05 } },
    { id: 'a', type: 'slider', label: 'A', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'b', type: 'slider', label: 'B', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'c', type: 'slider', label: 'C', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'd', type: 'slider', label: 'D', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'seed', type: 'number', label: 'Seed', default: 1, props: { min: 0, max: 9999, step: 1 } },
    { id: 'code', type: 'code', label: 'Kernel (WGSL)', default: CUSTOM_EXAMPLE, when: { kernel: 'custom' } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'select', bind: 'kernel', label: 'Motion' }] },
      { widgets: [{ type: 'number', bind: 'count', label: 'Count' }] },
      { widgets: [{ type: 'slider', bind: 'a', label: 'A' }] },
      { widgets: [{ type: 'slider', bind: 'b', label: 'B' }] },
      { widgets: [{ type: 'button', bind: 'reset', label: 'Reset' }] },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'c', label: 'C' }] },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'd', label: 'D' }] },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'speed', label: 'Speed' }] },
      { surfaces: ['panel'], widgets: [{ type: 'number', bind: 'seed', label: 'Seed' }] },
      { surfaces: ['panel'], when: { kernel: 'custom' }, widgets: [{ type: 'code', bind: 'code', label: 'Kernel (WGSL)' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['gpu', 'compute', 'particles', 'wgsl', 'webgpu', 'simulation', 'pops', 'swarm', 'points', 'buffer', '3d'],
  info: {
    overview:
      "Moves up to a million particles on the GPU each frame and gives their positions as a buffer: wire Positions into Points 3D and that into Scene 3D. Pick a motion (Swirl, a Fountain, an Orbit) and steer it with A–D, or choose Custom and write the step yourself in WGSL: you get each particle's p (position) and v (velocity), its index fi, time t and dt, A–D and hash(x) for randomness, like the Shader node's GLSL. Needs WebGPU for the GPU (Chrome or Edge on desktop, Safari 26); elsewhere the presets run on the CPU, up to 20,000.",
    tips: [
      'Wire an Audio Analyzer level into A: the swirl gets wilder with the music.',
      "In Custom, `if (length(p) > 3.0) { p = p * 0.1; }` keeps particles near the middle.",
      'Count changes restart the system; A–D change it live.',
    ],
    pairsWith: ['points-3d', 'scene-3d', 'audio-analyzer', 'lfo'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const st = gpuParticlesStates.getOrCreate(ctx.nodeId, fresh)
  const kernelId = ctx.str('kernel', 'swirl')
  const preset: Preset | 'custom' = kernelId === 'fountain' || kernelId === 'orbit' || kernelId === 'custom' ? kernelId : 'swirl'
  const body = preset === 'custom' ? ctx.str('code', CUSTOM_EXAMPLE) : PRESET_WGSL[preset]
  const count = Math.max(1, Math.min(MAX, Math.floor(ctx.num('count', 50_000) || 1)))
  const seed = Math.floor(ctx.num('seed', 1))
  const reset = ctx.trig('reset')
  const key = `${preset}|${count}|${seed}|${currentDeviceEpoch()}|${preset === 'custom' ? body : ''}`
  const custom = preset === 'custom' ? `${count}|${seed}|${body}` : ''
  // The device was lost while a custom kernel ran: building the same body on the new device would
  // likely lose it again (and Chrome blocks 3D for a page that keeps losing it). Wait for an edit.
  if (custom && st.kernel && st.kernel.epoch !== currentDeviceEpoch()) {
    st.kernel.dispose()
    st.kernel = null
    st.blocked = custom
    st.error = 'The GPU was reset while this kernel ran (a loop that never ends?). Edit it, or press Reset to try again.'
  }
  if (reset) st.blocked = ''
  const blocked = !!custom && st.blocked === custom
  if ((key !== st.key || reset) && !st.building && !blocked) void build(st, key, body, preset, count, seed)

  const val = (id: string) => {
    const wired = ctx.inputs.get(id)
    return typeof wired === 'number' ? wired : ctx.num(id, 0.5)
  }
  const dt = Math.min(0.05, Math.max(0, ctx.deltaTime)) * ctx.num('speed', 1)
  st.t += dt
  const params = { t: st.t, dt, seed, a: val('a'), b: val('b'), c: val('c'), d: val('d') }

  let positions: FloatBuffer | null = null
  if (st.kernel) {
    st.kernel.step(params)
    positions = st.kernel.positions.count ? st.kernel.positions : null
  } else if (st.cpu) {
    cpuStep(st.cpu.preset, st.cpu.state, st.cpu.out.data, params)
    st.cpu.out.version++
    positions = st.cpu.out
  }
  const n = positions?.count ?? 0
  const status = st.error || (st.building ? 'Starting…' : n ? `${n.toLocaleString()} particles on the ${st.mode === 'gpu' ? 'GPU' : 'CPU'}` : '')
  return new Map<string, unknown>([
    ['positions', positions],
    ['count', n],
    ['status', status],
    ['_error', st.error && !st.cpu ? st.error : null],
  ])
}

export default defineNode({ definition, executor, actions: { reset: (nodeId) => press(nodeId, 'reset') } })
