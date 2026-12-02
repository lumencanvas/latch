import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { getOrCreateLight, updateLight, wiredColorHex } from '../shared'

const definition: NodeDefinition = {
  id: 'directional-light-3d',
  name: 'Directional Light',
  version: '1.0.0',
  category: '3d',
  description: 'Light from a specific direction (like sun)',
  icon: 'sun-dim',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'intensity', type: 'number', label: 'Intensity' },
    { id: 'color', type: 'data', label: 'Color', description: 'A colour from Color or Color Ramp ([r, g, b] 0–1), or "#rrggbb"' },
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
  ],
  outputs: [
    { id: 'light', type: 'light3d', label: 'Light' },
    { id: 'object', type: 'object3d', label: 'Object' },
  ],
  controls: [
    { id: 'color', type: 'color', label: 'Color', default: '#ffffff' },
    { id: 'intensity', type: 'slider', label: 'Intensity', default: 1, props: { min: 0, max: 5, step: 0.01 } },
    { id: 'posX', type: 'number', label: 'Position X', default: 5 },
    { id: 'posY', type: 'number', label: 'Position Y', default: 5 },
    { id: 'posZ', type: 'number', label: 'Position Z', default: 5 },
    { id: 'castShadow', type: 'toggle', label: 'Cast Shadow', default: true },
  ],
  tags: ['directional light', 'sun', 'light', '3d', 'lighting'],
  info: {
    overview: 'Emits parallel light rays from a given direction, simulating a distant source like the sun. All objects receive the same angle of light regardless of their position. Supports shadow casting for grounded, realistic scenes.',
    tips: [
      'Position the light high and to the side (e.g., 5, 5, 5) for classic three-quarter lighting.',
      'Enable Cast Shadow and add a plane underneath objects to see ground shadows.',
      'Combine with a low-intensity Ambient Light to fill in shadow areas.',
    ],
    pairsWith: ['scene-3d', 'ambient-light-3d', 'material-3d', 'plane-3d'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const colorHex = wiredColorHex(ctx.inputs.get('color')) ?? (ctx.controls.get('color') as string) ?? '#ffffff'
  const intensity = (ctx.inputs.get('intensity') as number) ?? (ctx.controls.get('intensity') as number) ?? 1
  const castShadow = (ctx.controls.get('castShadow') as boolean) ?? true

  const posX = (ctx.inputs.get('posX') as number) ?? (ctx.controls.get('posX') as number) ?? 5
  const posY = (ctx.inputs.get('posY') as number) ?? (ctx.controls.get('posY') as number) ?? 5
  const posZ = (ctx.inputs.get('posZ') as number) ?? (ctx.controls.get('posZ') as number) ?? 5

  // Cached per node and updated in place. A new light per frame allocated a fresh 1024²
  // shadow map each frame that was never disposed. Shadow camera is always configured, so
  // toggling Cast Shadow later gets the same frustum.
  const light = getOrCreateLight(ctx.nodeId, THREE.DirectionalLight, () =>
    getThreeRenderer().createDirectionalLight(0xffffff, 1, [posX, posY, posZ], true)
  )
  updateLight(light, colorHex, intensity)
  light.position.set(posX, posY, posZ)
  light.castShadow = castShadow

  const outputs = new Map<string, unknown>()
  outputs.set('light', light)
  outputs.set('object', light)
  return outputs
}

export default defineNode({ definition, executor })
