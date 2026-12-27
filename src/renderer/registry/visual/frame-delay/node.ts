import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'frame-delay',
  name: 'Frame Delay',
  version: '1.0.0',
  category: 'visual',
  description: 'Shows the source as it was a number of frames ago.',
  icon: 'history',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'frames', type: 'number', label: 'Delay (frames)' },
  ],
  outputs: [
    { id: 'texture', type: 'texture', label: 'Texture' },
    { id: 'delay', type: 'number', label: 'Delay', description: 'The delay actually used, in frames (capped by memory)' },
  ],
  controls: [
    { id: 'frames', type: 'number', label: 'Delay (frames)', default: 30, description: 'How far back to show; at 60 fps, 60 frames is one second', props: { min: 1, max: 600, step: 1 } },
    {
      id: 'resolution', type: 'select', label: 'Resolution', default: 'half',
      description: 'Lower resolution holds more frames in the same memory',
      props: { options: [{ value: 'full', label: 'Full' }, { value: 'half', label: 'Half' }, { value: 'quarter', label: 'Quarter' }] },
    },
  ],
  tags: ['delay', 'frame delay', 'time machine', 'cache', 'jit.fx.tp.delay', 'echo', 'video delay', 'buffer', 'vj'],
  info: {
    overview:
      'Keeps the last frames of its source and shows the one from the chosen number of frames ago. Mix it with the live source in Blend for echoes, or difference them to see motion.',
    tips: [
      'Delay is capped by GPU memory (256 MB): the Delay output shows the delay actually used. Half or Quarter resolution holds four or sixteen times more frames.',
      'Blend the delayed and live feeds in Difference mode to light up only what moved.',
    ],
    pairsWith: ['webcam', 'blend', 'feedback', 'main-output'],
  },
}

export default defineNode({ definition })
