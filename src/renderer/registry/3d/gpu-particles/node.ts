import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'
import { CUSTOM_EXAMPLE } from './kernels'

export const MAX = 1_000_000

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

export default defineNode({ definition, actions: { reset: (nodeId) => press(nodeId, 'reset') } })
