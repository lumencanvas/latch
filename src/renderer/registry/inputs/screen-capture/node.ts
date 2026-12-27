import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { screenShareState, shareScreen, stopSharing } from '@/services/capture/screenShare'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { resolveEffectSource } from '../../visual/shared'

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

const executor = (ctx: ExecutionContext) => {
  const share = screenShareState.get(ctx.nodeId)
  const out = new Map<string, unknown>([
    ['texture', null], ['video', null], ['audio', null], ['width', 0], ['height', 0], ['sharing', false],
  ])
  if (!share) return out

  // Through the canvas copy: a video-backed texture samples black in the shader renderer.
  const frame = resolveEffectSource(ctx.nodeId, getThreeShaderRenderer(), share.video)
  if (share.stream.getAudioTracks().length > 0 && !share.audio) {
    try {
      const raw = Tone.getContext().rawContext as unknown as AudioContext
      const source = raw.createMediaStreamSource(share.stream)
      const gain = new Tone.Gain(1)
      Tone.connect(source, gain)
      share.audio = { source, gain }
    } catch {
      /* sound is optional; the video still works */
    }
  }
  out.set('texture', frame?.tex ?? null)
  out.set('video', share.video)
  out.set('audio', share.audio?.gain ?? null)
  out.set('width', frame?.w ?? 0)
  out.set('height', frame?.h ?? 0)
  out.set('sharing', true)
  return out
}

export default defineNode({
  definition,
  executor,
  requires: ['screenCapture'],
  actions: {
    pick: shareScreen,
    stop: (nodeId) => (stopSharing(nodeId) ? 'Stopped sharing' : 'Not sharing'),
  },
})
