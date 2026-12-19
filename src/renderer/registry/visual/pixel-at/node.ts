import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import type { UniformDefinition } from '@/services/visual/ShaderPresets'
import { probeTexture } from '../probe'

/** One pixel of the source, at (u_x, u_y), into a 1 × 1 target. */
export const PICK = `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  fragColor = texture2D(iChannel0, vec2(u_x, u_y));
}`
export const PICK_UNIFORMS: UniformDefinition[] = [
  { name: 'u_x', type: 'float', label: 'X', default: 0.5, hidden: true },
  { name: 'u_y', type: 'float', label: 'Y', default: 0.5, hidden: true },
]

/** The last colour read, held until the next read-back finishes. */
export const pixelAtState = defineNodeState<[number, number, number, number]>({ label: 'pixel-at' })

const definition: NodeDefinition = {
  id: 'pixel-at',
  name: 'Pixel At',
  version: '1.0.0',
  category: 'visual',
  description: 'Reads the colour of one point of an image.',
  icon: 'pipette',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'x', type: 'number', label: 'X' },
    { id: 'y', type: 'number', label: 'Y' },
  ],
  outputs: [
    { id: 'color', type: 'array', label: 'Color', description: '[r, g, b, a], each 0–1' },
    { id: 'r', type: 'number', label: 'Red' },
    { id: 'g', type: 'number', label: 'Green' },
    { id: 'b', type: 'number', label: 'Blue' },
    { id: 'brightness', type: 'number', label: 'Brightness' },
  ],
  controls: [
    { id: 'x', type: 'slider', label: 'X', default: 0.5, description: '0–1 from the left', props: { min: 0, max: 1, step: 0.001 } },
    { id: 'y', type: 'slider', label: 'Y', default: 0.5, description: '0–1 from the bottom, like shader positions', props: { min: 0, max: 1, step: 0.001 } },
  ],
  tags: ['pixel', 'color picker', 'eyedropper', 'sample', 'pick', 'pixel at', 'jit.spill', 'probe', 'read'],
  info: {
    overview:
      'Samples one point of its source and outputs its colour and brightness, read back from the GPU without holding up the frame (a frame or two late). Move the point with the X and Y sliders or wire them.',
    tips: [
      'Point it at a spot in a webcam image and wire Brightness to trigger something when a light turns on.',
      'Wire Pointer X/Y in to read whatever is under the mouse on the output.',
    ],
    pairsWith: ['webcam', 'analyze-image', 'compare', 'color-ramp'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const x = Math.min(1, Math.max(0, ctx.num('x', 0.5)))
  const y = Math.min(1, Math.max(0, ctx.num('y', 0.5)))
  const { data, hasSource, error } = probeTexture(ctx, 1, 1, PICK, PICK_UNIFORMS, [
    { name: 'u_x', type: 'float', value: x },
    { name: 'u_y', type: 'float', value: y },
  ])
  if (data) pixelAtState.set(ctx.nodeId, [data[0] / 255, data[1] / 255, data[2] / 255, data[3] / 255])
  const c = (hasSource && pixelAtState.get(ctx.nodeId)) || [0, 0, 0, 0]
  outputs.set('color', c)
  outputs.set('r', c[0])
  outputs.set('g', c[1])
  outputs.set('b', c[2])
  outputs.set('brightness', 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
  outputs.set('_error', error ?? null)
  return outputs
}

export default defineNode({ definition, executor })
