import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Blob tracking: the "tiny squares and lines on everything that moves" look. The frame is shrunk
 * to a coarse grid, cells that changed (or are bright) are grouped into blobs, and each blob is
 * drawn as a box with an id/coordinate label, linked to its neighbours like a network graph.
 */
const definition: NodeDefinition = {
  id: 'blob-track',
  name: 'Blob Tracker',
  version: '1.0.0',
  category: 'visual',
  alsoIn: ['opencv'],
  description: 'Boxes, labels and connecting lines on everything that moves (the blob-tracking look)',
  icon: 'scan',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'source', type: 'texture', label: 'Source' },
    { id: 'sensitivity', type: 'number', label: 'Sensitivity' },
  ],
  outputs: [
    { id: 'texture', type: 'texture', label: 'Texture' },
    { id: 'blobs', type: 'data', label: 'Blobs' },
    { id: 'count', type: 'number', label: 'Count' },
    { id: 'activity', type: 'number', label: 'Activity (0–1)' },
    { id: 'x', type: 'number', label: 'Biggest X (0–1)' },
    { id: 'y', type: 'number', label: 'Biggest Y (0–1)' },
    { id: 'onset', type: 'trigger', label: 'New Blob' },
  ],
  controls: [
    {
      id: 'mode', type: 'select', label: 'Track', default: 'motion',
      props: { options: [
        { value: 'motion', label: 'Motion (what changed)' },
        { value: 'bright', label: 'Bright areas' },
        { value: 'dark', label: 'Dark areas' },
      ] },
    },
    { id: 'sensitivity', type: 'slider', label: 'Sensitivity', default: 0.6, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'maxBlobs', type: 'number', label: 'Max Blobs', default: 24, props: { min: 1, max: 64, step: 1 } },
    { id: 'minSize', type: 'number', label: 'Min Blob Size (cells)', default: 2, props: { min: 1, max: 40, step: 1 } },
    {
      id: 'style', type: 'select', label: 'Box Style', default: 'outline',
      props: { options: [
        { value: 'outline', label: 'Outline' },
        { value: 'corners', label: 'Corner brackets' },
        { value: 'invert', label: 'Invert inside' },
        { value: 'fill', label: 'Tinted fill' },
      ] },
    },
    {
      id: 'links', type: 'select', label: 'Lines', default: 'nearest',
      props: { options: [
        { value: 'nearest', label: 'To nearest neighbours' },
        { value: 'chain', label: 'Chain (by id)' },
        { value: 'all', label: 'Everything to everything' },
        { value: 'none', label: 'None' },
      ] },
    },
    {
      id: 'labels', type: 'select', label: 'Labels', default: 'coords',
      props: { options: [
        { value: 'coords', label: 'Id + coordinates' },
        { value: 'id', label: 'Id only' },
        { value: 'none', label: 'None' },
      ] },
    },
    { id: 'color', type: 'color', label: 'Color', default: '#ffffff' },
    { id: 'lineWidth', type: 'slider', label: 'Line Width', default: 1, props: { min: 0.5, max: 4, step: 0.5 } },
    { id: 'showSource', type: 'toggle', label: 'Show Video', default: true },
  ],
  info: {
    overview:
      'The blob-tracking look from TouchDesigner and glitch-art edits: small boxes snap onto whatever moves, each tagged with an id and its coordinates, joined by thin lines like a network graph. Motion mode compares each frame with the last; Bright and Dark track light or shadow instead. The blobs also come out as data (count, activity, the biggest blob\'s position and a trigger on each new blob), so movement can drive sound.',
    tips: [
      'Wire a Webcam texture into Source and Texture into a Main Output for the classic look.',
      'Invert inside and Everything to everything give the busiest, most glitchy result.',
      'Activity (0–1) is how much of the frame is moving: map it to a filter, a volume or a shader.',
      'New Blob fires when something starts moving: wire it to an instrument trigger to play the room.',
    ],
    pairsWith: ['webcam', 'video-player', 'main-output', 'image-fx-rgb-shift', 'bellows-instrument'],
  },
  tags: ['blob', 'tracking', 'motion', 'glitch', 'boxes', 'network', 'graph', 'touchdesigner', 'detection', 'aesthetic'],
}

export default defineNode({ definition })
