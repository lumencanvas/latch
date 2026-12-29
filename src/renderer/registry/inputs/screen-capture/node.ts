import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { shareScreen, stopSharing } from '@/services/capture/screenShare'

const definition: NodeDefinition = {
  id: 'screen-capture',
  name: 'Screen Capture',
  version: '1.0.0',
  category: 'inputs',
  alsoIn: ['visual'],
  description: 'A screen, window or browser tab as live video, with its sound where the browser shares it.',
  icon: 'monitor-up',
  platforms: ['web', 'electron'],
  inputs: [],
  outputs: [
    { id: 'texture', type: 'texture', label: 'Texture' },
    { id: 'video', type: 'video', label: 'Video' },
    { id: 'audio', type: 'audio', label: 'Audio', description: 'The shared sound, if you chose to share it (Chrome: a tab, or the whole screen on Windows)' },
    { id: 'width', type: 'number', label: 'Width' },
    { id: 'height', type: 'number', label: 'Height' },
    { id: 'sharing', type: 'boolean', label: 'Sharing', description: 'A screen is being shared' },
  ],
  controls: [],
  ui: {
    rows: [
      // The node's own texture preview shows what is shared, so no image widget here.
      {
        widgets: [
          { type: 'button', bind: 'pick', label: 'Pick screen' },
          { type: 'button', bind: 'stop', label: 'Stop sharing' },
        ],
      },
    ],
  },
  tags: ['screen', 'capture', 'share', 'window', 'tab', 'desktop', 'screen grab top', 'screencapture', 'jit.desktop', 'record'],
  info: {
    overview:
      'Brings a screen, an app window or a browser tab into the flow as live video. Click Pick screen and choose what to share; the browser (or the desktop app) asks every time, and shows that sharing is on. Sharing ends when you click Stop sharing, use the browser\'s own stop button, stop the flow or delete the node.',
    tips: [
      'Run another app\'s visuals through LATCH effects: pick its window, then wire Texture into an effect.',
      'To use a tab\'s sound, pick a tab and tick "Share tab audio", then wire Audio into an analyser.',
      'Sharing the screen LATCH is on makes a feedback loop: pick a different window or screen.',
    ],
    pairsWith: ['image-fx-crop', 'blend', 'main-output', 'audio-analyzer'],
  },
}

export default defineNode({
  definition,
  requires: ['screenCapture'],
  actions: {
    pick: shareScreen,
    stop: (nodeId) => (stopSharing(nodeId) ? 'Stopped sharing' : 'Not sharing'),
  },
})
