import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { markRaw } from 'vue'
import MainOutputNode from './MainOutputNode.vue'

const definition: NodeDefinition = {
  id: 'main-output',
  component: markRaw(MainOutputNode),
  name: 'Main Output',
  version: '1.0.0',
  category: 'outputs',
  description: 'Final output viewer with large preview',
  icon: 'monitor-play',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  outputs: [],
  controls: [
    {
      id: 'keepAwake', type: 'toggle', label: 'Keep Screen Awake', default: false,
      description: 'Stop the display sleeping while the flow plays (installations, kiosks). Not in the desktop app.',
    },
  ],
  performance: { size: { w: 6, h: 5 }, priority: 100, accent: '#3b82f6', sets: [], drawnHere: true },
  tags: ['main output', 'output', 'screen', 'projector', 'display', 'render', 'final', 'master', 'preview'],
  info: {
    overview: 'Displays the final texture output as a large preview. Use this as the terminal node in any visual pipeline to see what your flow produces. Every flow that generates visuals should end with one of these.',
    tips: [
      'Only one Main Output is needed per flow since additional instances will overwrite each other.',
      'Connect a blend node before this to layer multiple texture sources together.',
      'Drag or touch the preview to steer shaders: it feeds iMouse in Shadertoy\'s format. Move the node by its header.',
      'Under the preview: record, keep the screen awake, Fullscreen (the output alone, Esc to leave) and Perform (the output beside the Control Panel, fullscreen, Esc to return).',
    ],
    pairsWith: ['shader', 'blend', 'webcam', 'texture-display', 'render-3d'],
  },
}

export default defineNode({ definition })
