import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getThreeRenderer, THREE } from '@/services/visual/ThreeRenderer'
import { getOrCreateLight, updateLight, wiredColorHex } from '../shared'

const definition: NodeDefinition = {
  id: 'ambient-light-3d',
  name: 'Ambient Light',
  version: '1.0.0',
  category: '3d',
  description: 'Uniform lighting from all directions',
  icon: 'sun',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'intensity', type: 'number', label: 'Intensity' },
    { id: 'color', type: 'data', label: 'Color', description: 'A colour from Color or Color Ramp ([r, g, b] 0–1), or "#rrggbb"' },
  ],
  outputs: [
    { id: 'light', type: 'light3d', label: 'Light' },
    { id: 'object', type: 'object3d', label: 'Object' },
  ],
  controls: [
    { id: 'color', type: 'color', label: 'Color', default: '#ffffff' },
    { id: 'intensity', type: 'slider', label: 'Intensity', default: 0.5, props: { min: 0, max: 2, step: 0.01 } },
  ],
  tags: ['ambient light', 'light', 'ambient', 'fill', '3d', 'lighting'],
  info: {
    overview: 'Adds a base layer of uniform light that illuminates all objects equally regardless of their position or orientation. Use it to prevent completely black shadows and ensure minimum visibility across the entire scene.',
    tips: [
      'Keep intensity low (0.1 to 0.3) so directional and point lights can still define shape.',
      'Pair with a directional light to simulate outdoor lighting with soft fill.',
      'Tint the color slightly blue or warm orange to set the overall mood before adding other lights.',
    ],
    pairsWith: ['scene-3d', 'directional-light-3d', 'point-light-3d', 'material-3d'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const colorHex = wiredColorHex(ctx.inputs.get('color')) ?? (ctx.controls.get('color') as string) ?? '#ffffff'
  const intensity = (ctx.inputs.get('intensity') as number) ?? (ctx.controls.get('intensity') as number) ?? 0.5

  // Cached per node and updated in place (was a new light every frame)
  const light = getOrCreateLight(ctx.nodeId, THREE.AmbientLight, () => getThreeRenderer().createAmbientLight())
  updateLight(light, colorHex, intensity)

  const outputs = new Map<string, unknown>()
  outputs.set('light', light)
  outputs.set('object', light)
  return outputs
}

export default defineNode({ definition, executor })
