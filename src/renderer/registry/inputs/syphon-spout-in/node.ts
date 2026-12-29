import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'syphon-spout-in',
  name: 'Syphon / Spout In',
  version: '1.0.0',
  category: 'inputs',
  alsoIn: ['visual'],
  description: 'A picture another app on this computer shares, as a live texture: Syphon on a Mac, Spout on Windows.',
  icon: 'import',
  platforms: ['electron'],
  inputs: [],
  outputs: [
    { id: 'texture', type: 'texture', label: 'Texture' },
    { id: 'width', type: 'number', label: 'Width' },
    { id: 'height', type: 'number', label: 'Height' },
    { id: 'connected', type: 'boolean', label: 'Connected', description: 'The other app is sending pictures' },
  ],
  controls: [
    { id: 'enabled', type: 'toggle', label: 'Enabled', default: true },
    {
      id: 'source',
      type: 'select',
      label: 'Source',
      default: '',
      description: 'Which picture to take; First one found takes any that another app shares',
      props: { optionsFrom: 'sharedPictures' },
    },
    { id: 'flip', type: 'toggle', label: 'Flip', default: false, description: 'Turn it upside down, if it arrives that way' },
  ],
  tags: ['syphon', 'spout', 'receive', 'texture sharing', 'resolume', 'madmapper', 'obs', 'touchdesigner', 'vdmx', 'input', 'video', 'syphon spout in top', 'inter-app'],
  info: {
    overview:
      'Brings the picture another app shares into the flow, live: from Resolume, MadMapper, TouchDesigner, VDMX and others that send Syphon (Mac) or Spout (Windows). Choose it in Source, or leave First one found. If the app closes, the node waits and picks it up again when it is back. It works in the desktop app and in flows played natively or exported; a browser can\'t receive pictures from other apps, and Linux has neither system.',
    tips: [
      'Source remembers the app and the picture\'s name, so it finds it again after either app restarts.',
      'Send your effects back to the same app with Syphon / Spout Out.',
      'If the picture is upside down, turn on Flip.',
    ],
    pairsWith: ['shader', 'blend', 'image-fx-crop', 'main-output', 'syphon-spout-out'],
  },
}

export default defineNode({ definition })
