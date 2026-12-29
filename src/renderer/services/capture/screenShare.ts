/**
 * Sharing a screen, a window or a tab (Screen Capture), by the node that shares it. The node's
 * buttons start and end a share, inside the click as browsers require; both engines' nodes draw it.
 */
import type * as Tone from 'tone'
import { defineNodeState } from '@/engine/nodeState'

export interface ScreenShare {
  stream: MediaStream
  video: HTMLVideoElement
  /** Shared audio as a Tone node, made on first use (the TypeScript node's). */
  audio: { source: MediaStreamAudioSourceNode; gain: Tone.Gain } | null
}

/**
 * The share a node holds: ended by Stop sharing, by the browser's own "Stop sharing" bar, by
 * stopping the flow, and by deleting the node.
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

/** Ask what to share (call inside a click) and share it, ending the node's share before. */
export async function shareScreen(nodeId: string): Promise<string> {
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

/** End the node's share; false when there's none. */
export function stopSharing(nodeId: string): boolean {
  if (!screenShareState.has(nodeId)) return false
  screenShareState.delete(nodeId)
  return true
}
