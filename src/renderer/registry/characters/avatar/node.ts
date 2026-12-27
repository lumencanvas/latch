import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const EXPRESSIONS = ['neutral', 'happy', 'angry', 'sad', 'relaxed', 'surprised', 'blink', 'aa', 'ih', 'ou', 'ee', 'oh']

const definition: NodeDefinition = {
  id: 'avatar',
  name: 'Avatar',
  version: '1.0.0',
  category: 'characters',
  description: 'A character from a VRM, GLB or FBX file, ready to pose and animate, with its expressions',
  icon: 'person-standing',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'url', type: 'string', label: 'URL', description: 'Overrides the file and the URL control' },
    { id: 'expression', type: 'string', label: 'Expression', description: 'An expression name (happy, sad, aa, blink…); overrides the control' },
    { id: 'amount', type: 'number', label: 'Amount', description: 'How strong the expression is, 0–1' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object', description: 'The character: on to Scene 3D, a Clip Player or a Transform 3D' },
    { id: 'ready', type: 'boolean', label: 'Ready' },
    { id: 'status', type: 'string', label: 'Status', description: 'The format and rig, Loading…, or what went wrong' },
    { id: 'licence', type: 'string', label: 'Licence', description: 'What a VRM file says about using and sharing it' },
    { id: 'warnings', type: 'string', label: 'Warnings' },
    { id: 'clips', type: 'array', label: 'Clips', description: 'The animations in the file (a Motion node plays them)' },
    { id: 'parts', type: 'array', label: 'Parts', description: 'Its wardrobe parts (hair, top, shoes…), by name' },
    { id: 'expressions', type: 'array', label: 'Expressions', description: 'The expressions it can show (happy, aa, blink…), by name: for Speech Actions' },
  ],
  controls: [
    { id: 'file', type: 'asset-picker', label: 'File', default: null, description: 'A .vrm, .glb or .fbx from your library, or a sample', props: { assetType: 'all', samples: 'avatar' } },
    { id: 'url', type: 'text', label: 'or URL', default: '', description: 'A model on the web (used instead of the file)', props: { placeholder: 'https://…/character.vrm' } },
    {
      id: 'expression', type: 'select', label: 'Expression', default: 'neutral',
      props: { options: EXPRESSIONS.map((e) => ({ value: e, label: e === 'aa' || e === 'ih' || e === 'ou' || e === 'ee' || e === 'oh' ? `Mouth ${e}` : e[0].toUpperCase() + e.slice(1) })) },
    },
    { id: 'amount', type: 'slider', label: 'Amount', default: 1, props: { min: 0, max: 1, step: 0.01 } },
    { id: 'hide', type: 'text', label: 'Hide Parts', default: '', description: 'Part names to hide, separated by commas (the Parts output lists them)', props: { placeholder: 'glasses, hat' } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'asset', bind: 'file', label: 'File', props: { assetType: 'all' } }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      { widgets: [{ type: 'select', bind: 'expression', label: 'Expression' }] },
      { widgets: [{ type: 'slider', bind: 'amount', label: 'Amount' }] },
      { widgets: [{ type: 'text', bind: 'hide', label: 'Hide Parts' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
      { widgets: [{ type: 'readout', bind: 'licence', source: 'output', label: 'Licence' }] },
    ],
  },
  tags: ['avatar', 'character', 'vrm', 'vroid', 'mixamo', 'humanoid', 'person', 'model', 'glb', 'fbx', 'expression', 'face', 'puppet', 'vtuber', '3d'],
  info: {
    overview:
      'Loads a character from a file in your library or a URL: VRM (VRoid and most VTuber avatars), GLB or glTF (Blender and most 3D tools) or FBX (Mixamo). Every character is brought to the same standing pose and size, facing the camera with its feet on the floor, so the other Characters nodes work on any of them. Wire Object into Scene 3D. Expression sets a face (happy, sad, surprised, a mouth shape…) with Amount; Hide parts takes off glasses, a hat or anything the Parts output lists. A VRM file says who made it and whether it may be shared: the node shows it.',
    tips: [
      'To try it, pick a sample in Model file: the pink and black robot (with 21 moves for Motion), Moheeb (LATCH\'s maker) or Boxy, a small VRM with a Hat part and happy, aa and blink expressions.',
      'VRoid Hub and VRoid Studio give free VRM characters; check each one\'s licence before using it in public.',
      'A camera at height 1.4 looking at 1.3 frames a face; at 1 looking at 0.9, the whole body.',
      'A Motion node after it plays the clips in its file, or any BVH, VMD, VRMA, FBX or GLB motion: try /samples/wave.bvh.',
      'For blinking, breathing and looking around without wiring anything, put an Alive after it; Lip Sync moves the mouth with a voice.',
    ],
    pairsWith: ['avatar-motion', 'avatar-presence', 'lip-sync', 'look-at', 'reach', 'scene-3d'],
  },
}

export default defineNode({ definition })
