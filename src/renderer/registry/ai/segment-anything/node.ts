import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'segment-anything',
  name: 'Segment Anything',
  version: '1.0.0',
  category: 'ai',
  description: 'Cut out whatever is under a point: outputs its mask and the cut-out (SlimSAM, on-device).',
  icon: 'scissors',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'x', type: 'number', label: 'Point X (0–1)' },
    { id: 'y', type: 'number', label: 'Point Y (0–1)' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
  ],
  outputs: [
    { id: 'cutout', type: 'texture', label: 'Cut-out' },
    { id: 'mask', type: 'texture', label: 'Mask' },
    { id: 'score', type: 'number', label: 'Confidence' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'x', type: 'slider', label: 'Point X', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'y', type: 'slider', label: 'Point Y (0 = top)', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'interval', type: 'number', label: 'Frame Interval', default: 15, props: { min: 1, max: 300, step: 1 } },
    { id: 'background', type: 'select', label: 'Cut-out Background', default: 'transparent', props: { options: ['transparent', 'black', 'white'] } },
  ],
  tags: ['segment', 'segmentation', 'sam', 'slimsam', 'cut out', 'mask', 'matte', 'background removal', 'ai', 'vision'],
  info: {
    overview:
      'Point at something in an image or video and this cuts it out. Segment Anything (SlimSAM, ~40 MB) finds the object under the point and outputs its mask (white = object) and the cut-out. Wire an XY Pad, a mouse position or a detection box centre into Point X/Y to pick what to cut out live.',
    tips: [
      'Point Y counts from the top (0 = top, 1 = bottom).',
      'On a still image, moving the point is fast: the image is only encoded again when it changes or on Trigger.',
      'Feed the Mask into Blend or a Shader to composite the object over something else.',
    ],
    pairsWith: ['webcam', 'xy-pad', 'blend', 'object-detection-live', 'main-output'],
  },
}

export default defineNode({ definition, models: [{ task: 'mask-generation' }] })
