import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'syphon-spout-out',
  name: 'Syphon / Spout Out',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['visual'],
  description: 'Shares a texture with other apps on this computer: Syphon on a Mac, Spout on Windows.',
  icon: 'share-2',
  platforms: ['electron'],
  inputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  outputs: [
    { id: 'sharing', type: 'boolean', label: 'Sharing', description: 'Other apps can find the picture' },
  ],
  controls: [
    { id: 'enabled', type: 'toggle', label: 'Enabled', default: true },
    { id: 'name', type: 'text', label: 'Name', default: 'LATCH', description: 'What other apps list the picture as' },
    { id: 'flip', type: 'toggle', label: 'Flip', default: false, description: 'Turn it upside down, for an app that shows it that way' },
  ],
  tags: ['syphon', 'spout', 'share', 'texture sharing', 'resolume', 'madmapper', 'obs', 'touchdesigner', 'vdmx', 'output', 'video', 'syphon spout out top', 'inter-app'],
  info: {
    overview:
      'Sends whatever is wired into Texture to other apps on the same computer, live and at full size: Resolume, MadMapper, OBS, TouchDesigner, VDMX and others that take Syphon (Mac) or Spout (Windows). The picture appears in their source list under Name while the flow plays, and goes when it stops. It works in the desktop app and in flows played natively or exported; a browser can\'t share pictures with other apps, and Linux has neither system.',
    tips: [
      'Use one node, with its own Name, for each picture you want to share.',
      'If the other app shows the picture upside down, turn on Flip.',
      'On a Mac nothing is copied until another app is looking, so leaving it on costs almost nothing.',
    ],
    pairsWith: ['shader', 'blend', 'main-output', 'syphon-spout-in'],
  },
}

export default defineNode({ definition })
