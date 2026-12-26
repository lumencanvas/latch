import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { probeTexture } from '../probe'
import { analyzePixels, type ImageStats } from './logic'

/** The source shrunk to 64 × 64, each cell the average of 16 samples in its patch. */
export const SIZE = 64
export const DOWNSAMPLE = `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 cell = 1.0 / iResolution.xy;
  vec2 base = floor(fragCoord) * cell;
  vec4 acc = vec4(0.0);
  for (int j = 0; j < 4; j++)
    for (int i = 0; i < 4; i++)
      acc += texture2D(iChannel0, base + (vec2(float(i), float(j)) + 0.5) * cell * 0.25);
  fragColor = acc / 16.0;
}`

/** The last summary, held until the next read-back finishes. */
export const analyzeState = defineNodeState<ImageStats>({ label: 'analyze-image' })

const definition: NodeDefinition = {
  id: 'analyze-image',
  name: 'Analyze Image',
  version: '1.0.0',
  category: 'visual',
  description: 'Measures an image: its average colour, brightness and brightest point.',
  icon: 'scan-search',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'source', type: 'texture', label: 'Source' }],
  outputs: [
    { id: 'color', type: 'array', label: 'Average Color', description: '[r, g, b], each 0–1' },
    { id: 'brightness', type: 'number', label: 'Brightness', description: 'Average brightness, 0–1' },
    { id: 'brightestX', type: 'number', label: 'Brightest X', description: '0–1 from the left' },
    { id: 'brightestY', type: 'number', label: 'Brightest Y', description: '0–1 from the bottom, like shader positions' },
  ],
  controls: [],
  tags: ['analyze', 'average color', 'brightness', 'luminance', 'brightest point', 'analyze top', 'jit.3m', 'measure', 'tracking'],
  info: {
    overview:
      'Shrinks its source to a 64 × 64 summary on the GPU and reads it back without holding up the frame, giving the average colour, average brightness and where the brightest spot is. Values lag the image by a frame or two.',
    tips: [
      'Wire Brightness into an audio gain or a light, so the room reacts to the picture.',
      'Brightest X/Y follow a torch or phone light in a webcam: feed them to Shape Texture position.',
    ],
    pairsWith: ['webcam', 'shape-texture', 'map-range', 'smooth'],
  },
}

const executor = (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const { data, hasSource, error } = probeTexture(ctx, SIZE, SIZE, DOWNSAMPLE)
  if (data) analyzeState.set(ctx.nodeId, analyzePixels(data, SIZE, SIZE))
  const stats = hasSource ? analyzeState.get(ctx.nodeId) : undefined
  outputs.set('color', stats?.color ?? [0, 0, 0])
  outputs.set('brightness', stats?.brightness ?? 0)
  outputs.set('brightestX', stats?.brightestX ?? 0.5)
  outputs.set('brightestY', stats?.brightestY ?? 0.5)
  outputs.set('_error', error ?? null)
  return outputs
}

export default defineNode({ definition, executor })
