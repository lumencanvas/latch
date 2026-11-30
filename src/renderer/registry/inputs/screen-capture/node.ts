import * as Tone from 'tone'
import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { resolveEffectSource } from '../../visual/shared'

interface ScreenShare {
  stream: MediaStream
  video: HTMLVideoElement
  /** Shared audio as a Tone node, made on first use. */
  audio: { source: MediaStreamAudioSourceNode; gain: Tone.Gain } | null
}

/**
 * The share a node holds. Picked by the Pick screen button (a node action, inside the click, as
 * browsers require); ended by Stop sharing, by the browser's own "Stop sharing" bar, by stopping
 * the flow, and by deleting the node.
 */
export const screenShareState = defineNodeState<ScreenShare>({
  label: 'screen-capture',
  dispose: (s) => {
    for (const t of s.stream.getTracks()) t.stop()
    s.video.srcObject = null
    if (s.audio) {
      s.audio.source.disconnect()
      s.audio.gain.dispose()
    }
  },
})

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

async function pick(nodeId: string): Promise<string> {
  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
  if (typeof media?.getDisplayMedia !== 'function') throw new Error('This browser can\'t share the screen')
  // First, inside the click: the browser only opens its picker during a user gesture.
  const request = media.getDisplayMedia({ video: { frameRate: { ideal: 60 } }, audio: true })
  let stream: MediaStream
  try {
    stream = await request
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotAllowedError') return 'Not shared'
    throw err
  }
  const [track] = stream.getVideoTracks()
  if (!track) {
    for (const t of stream.getTracks()) t.stop()
    throw new Error('Nothing to show was shared')
  }
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = stream
  screenShareState.delete(nodeId) // ends a previous share
  const share: ScreenShare = { stream, video, audio: null }
  screenShareState.set(nodeId, share)
  // The browser's own "Stop sharing" ends the track; let the node go back to idle.
  track.addEventListener('ended', () => {
    if (screenShareState.get(nodeId) === share) screenShareState.delete(nodeId)
  })
  try {
    await video.play()
  } catch {
    /* muted video plays without a gesture; a failure here only delays the first frame */
  }
  // Track labels are internal ids ("screen:0:0"), so name the kind of thing shared instead.
  const surface = (track.getSettings?.() as { displaySurface?: string } | undefined)?.displaySurface
  const what = surface === 'monitor' ? 'a screen' : surface === 'window' ? 'a window' : surface === 'browser' ? 'a tab' : 'the screen'
  return `Sharing ${what}${stream.getAudioTracks().length ? ' with sound' : ''}`
}

export default defineNode({
  definition,
  executor,
  requires: ['screenCapture'],
  actions: {
    pick,
    stop: (nodeId) => {
      if (!screenShareState.has(nodeId)) return 'Not sharing'
      screenShareState.delete(nodeId)
      return 'Stopped sharing'
    },
  },
})
