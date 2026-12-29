import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'splat-3d',
  name: 'Gaussian Splat',
  version: '1.0.0',
  category: '3d',
  description: 'A Gaussian splat scan (.ply, .spz, .splat, .sog) in a 3D scene',
  icon: 'sparkles',
  platforms: ['web', 'electron'],
  inputs: [{ id: 'url', type: 'string', label: 'URL', description: 'Overrides the URL control' }],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'count', type: 'number', label: 'Splats', description: 'How many splats it has' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'url', type: 'text', label: 'URL', default: '' },
    {
      id: 'file',
      type: 'asset-picker',
      label: 'or a file',
      default: null,
      description: 'A splat file from your library, or the Galaxy sample; a URL overrides it',
      props: { assetType: 'all', samples: 'splat' },
    },
    {
      id: 'format',
      type: 'select',
      label: 'Format',
      default: 'auto',
      description:
        "Auto reads it from the file (and its name for .splat and .ksplat); choose one when a URL doesn't say",
      props: {
        options: [
          { value: 'auto', label: 'Auto' },
          { value: 'ply', label: 'PLY' },
          { value: 'spz', label: 'SPZ' },
          { value: 'splat', label: 'SPLAT' },
          { value: 'ksplat', label: 'KSPLAT' },
          { value: 'sog', label: 'SOG (PlayCanvas)' },
        ],
      },
    },
    {
      id: 'flip',
      type: 'toggle',
      label: 'Flip Upright',
      default: true,
      description:
        'Most scans come in upside down (their y points down); turn this off if yours stands the right way up',
    },
    {
      id: 'scale',
      type: 'number',
      label: 'Scale',
      default: 1,
      props: { min: 0.001, max: 1000, step: 0.1 },
    },
    {
      id: 'opacity',
      type: 'slider',
      label: 'Opacity',
      default: 1,
      props: { min: 0, max: 1, step: 0.01 },
    },
    {
      id: 'tint',
      type: 'color',
      label: 'Tint',
      default: '#ffffff',
      description: 'Multiplies every splat’s colour',
    },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'text', bind: 'url', label: 'URL' }] },
      {
        widgets: [{ type: 'asset', bind: 'file', label: 'or a file', props: { assetType: 'all' } }],
      },
      {
        widgets: [
          { type: 'select', bind: 'format', label: 'Format' },
          { type: 'toggle', bind: 'flip', label: 'Flip Upright' },
        ],
      },
      {
        widgets: [
          { type: 'number', bind: 'scale', label: 'Scale' },
          { type: 'color', bind: 'tint', label: 'Tint' },
        ],
      },
      { widgets: [{ type: 'slider', bind: 'opacity', label: 'Opacity' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: [
    'gaussian splat',
    'splat',
    '3dgs',
    'gaussian splatting',
    'scan',
    'photogrammetry',
    'radiance field',
    'nerf',
    'ply',
    'spz',
    'polycam',
    'scaniverse',
    'luma',
    'spark',
    'point cloud',
    '3d',
  ],
  info: {
    overview:
      "Shows a Gaussian splat in Scene 3D: a scan made of millions of soft, coloured blobs that looks like a photo from every side. Load a .ply, .spz, .splat, .ksplat or .sog from a URL or your library (Polycam, Scaniverse, Luma, KIRI Engine, Postshot and 3DGS training export these), or try the Galaxy sample. Wire Object into Scene 3D, through Transform 3D to move it. Splats mix with meshes, lights don't change them (their light is baked in), and several splats in one scene sort together. Drawn by Spark, which loads with the first Gaussian Splat node.",
    tips: [
      "If it comes in upside down, toggle Flip Upright; scans' sizes vary, so set Scale (or move the camera) to frame it.",
      'Big scans are millions of splats: a phone may need a smaller one. Splats shows how many there are.',
      'Host files where CORS allows them (or put them in your library): a page on another site can only load what that site allows.',
      'Opacity fades it in and out; Tint multiplies its colours (white leaves them as scanned).',
    ],
    pairsWith: ['scene-3d', 'transform-3d', 'camera-3d', 'render-3d', 'depth-mesh-3d'],
  },
}

export default defineNode({ definition })
