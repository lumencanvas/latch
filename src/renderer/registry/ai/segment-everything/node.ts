import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'segment-everything',
  name: 'Segment Everything',
  version: '1.0.0',
  category: 'ai',
  description: 'Finds every object in a picture: a coloured map of the segments, their list, and any one as a mask (SlimSAM, on-device).',
  icon: 'shapes',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'index', type: 'number', label: 'Mask Index' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
  ],
  outputs: [
    { id: 'segments', type: 'texture', label: 'Segments' },
    { id: 'overlay', type: 'texture', label: 'Overlay' },
    { id: 'mask', type: 'texture', label: 'Mask' },
    { id: 'list', type: 'data', label: 'Segment List' },
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'perSide', type: 'number', label: 'Points per Side', default: 8, description: 'A grid of this many points across and down asks the model what is under each: more finds smaller things, but takes longer', props: { min: 2, max: 16, step: 1 } },
    { id: 'minScore', type: 'slider', label: 'Min Confidence', default: 0.8, props: { min: 0.5, max: 1, step: 0.01 } },
    { id: 'minSize', type: 'slider', label: 'Min Size (%)', default: 0.5, description: 'Leave out segments smaller than this share of the picture', props: { min: 0, max: 20, step: 0.1 } },
    { id: 'maxSegments', type: 'number', label: 'Max Segments', default: 32, props: { min: 1, max: 64, step: 1 } },
    { id: 'index', type: 'number', label: 'Mask Index', default: 0, description: 'Which segment the Mask output shows: 0 is the largest', props: { min: 0, max: 63, step: 1 } },
    { id: 'opacity', type: 'slider', label: 'Overlay Opacity', default: 0.5, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'interval', type: 'number', label: 'Frame Interval', default: 60, description: 'Look at the picture again every this many frames (a still one is only run again when it changes; Trigger runs it now)', props: { min: 1, max: 600, step: 1 } },
  ],
  tags: ['segment', 'segmentation', 'everything', 'sam', 'slimsam', 'automatic mask', 'objects', 'mask', 'regions', 'ai', 'vision'],
  info: {
    overview:
      'Finds every object in an image or video frame without being told where to look. It asks Segment Anything (SlimSAM, ~40 MB, the same model as the Segment Anything node) about a grid of points, keeps the confident answers and drops the duplicates. Outputs a coloured map of the segments, the picture with them laid over it, one segment as a mask, and the list (each with its box, score and size).',
    tips: [
      'Segments are numbered by size: Mask Index 0 is the largest. Wire a counter or a Cue List into Mask Index to step through them.',
      'More points per side finds smaller things: 8 asks 64 questions, 16 asks 256 (each new picture is about 2–3 s more on top, on a laptop GPU).',
      'It is slow on video (seconds per run on most machines): raise Frame Interval, or run it on Trigger.',
      'The Segment List works where object detections do: each item has a label, a score and a box in pixels.',
    ],
    pairsWith: ['segment-anything', 'blend', 'image-loader', 'webcam', 'main-output'],
  },
}

export default defineNode({ definition, models: [{ task: 'mask-generation' }] })
