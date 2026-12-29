import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Draws MediaPipe landmarks (hands, pose, face) over the video in the styles people post:
 * a thin "tech" skeleton with square joints, bracketed boxes and coordinate read-outs, or a
 * neon glow. Unlike the MediaPipe nodes' own preview overlay, this is a texture you can send to
 * the Main Output and through more effects.
 */
const definition: NodeDefinition = {
  id: 'tracking-overlay',
  name: 'Tracking Overlay',
  version: '1.0.0',
  category: 'visual',
  description: 'Draws hand, body or face tracking over the video as a styled overlay (tech HUD, neon, dots)',
  icon: 'scan-face',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'landmarks', type: 'data', label: 'Landmarks' },
    { id: 'landmarks2', type: 'data', label: 'Landmarks 2' },
    { id: 'label', type: 'string', label: 'Label' },
    { id: 'note', type: 'number', label: 'Note (shown as C4…)' },
  ],
  outputs: [{ id: 'texture', type: 'texture', label: 'Texture' }],
  controls: [
    {
      id: 'style', type: 'select', label: 'Style', default: 'tech',
      props: { options: [
        { value: 'tech', label: 'Tech HUD (lines, squares, read-outs)' },
        { value: 'neon', label: 'Neon glow' },
        { value: 'dots', label: 'Dots only' },
      ] },
    },
    { id: 'color', type: 'color', label: 'Color', default: '#ffffff' },
    { id: 'accent', type: 'color', label: 'Accent', default: '#00ffcc' },
    { id: 'showBox', type: 'toggle', label: 'Bracket Box + Tag', default: true },
    { id: 'showCoords', type: 'toggle', label: 'Fingertip Coordinates', default: true },
    { id: 'web', type: 'toggle', label: 'Fingertip Web', default: true },
    { id: 'lineWidth', type: 'slider', label: 'Line Width', default: 1.5, props: { min: 0.5, max: 6, step: 0.5 } },
    { id: 'dim', type: 'slider', label: 'Dim Video', default: 0.25, props: { min: 0, max: 1, step: 0.05 } },
    { id: 'strings', type: 'number', label: 'Guide Strings', default: 0, props: { min: 0, max: 48, step: 1 }, description: 'Horizontal lines across the video, like harp strings, so you can see where each note is (0 = off).' },
    { id: 'stringsTop', type: 'slider', label: 'Strings Top', default: 0.15, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'stringsBottom', type: 'slider', label: 'Strings Bottom', default: 0.85, props: { min: 0, max: 1, step: 0.01 } },
  ],
  info: {
    overview:
      'Turns tracking data into the overlay look from hand-tracking and body-tracking videos: a skeleton of thin lines with small square joints, a bracketed box tagged with what it is and where, live fingertip coordinates, and a web of lines between all fingertips. Wire a Webcam texture into Source and the Landmarks output of MediaPipe Hand, Pose or Face into Landmarks; it recognises which one it got. Label and Note print big next to the box, for showing the note a gesture plays.',
    tips: [
      'Wire MediaPipe Hand → All Hands into Landmarks to draw both hands and web them together.',
      'Use a second tracker (Pose or Face) on Landmarks 2 to layer body and hands.',
      'Neon looks best with Dim Video around 0.5; Tech HUD with a white Color and a bright Accent.',
    ],
    pairsWith: ['mediapipe-hand', 'mediapipe-pose', 'mediapipe-face', 'webcam', 'main-output', 'blob-track'],
  },
  tags: ['overlay', 'hud', 'tracking', 'skeleton', 'hand', 'pose', 'face', 'landmarks', 'mediapipe', 'touchdesigner'],
}

export default defineNode({ definition })
