import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { press } from '@/engine/nodePresses'

const definition: NodeDefinition = {
  id: 'live2d',
  name: 'Live2D',
  version: '1.0.0',
  category: 'characters',
  description:
    'A Live2D character (the 2D models VTubers use), moved by your face, voice and words',
  icon: 'smile',
  platforms: ['web', 'electron'],
  inputs: [
    {
      id: 'url',
      type: 'string',
      label: 'URL',
      description:
        'A .model3.json (its files beside it) or a .zip; overrides the file and the URL control',
    },
    {
      id: 'expression',
      type: 'string',
      label: 'Expression',
      description:
        'One of its expressions, by name (the Expressions output lists them); empty or neutral clears it',
    },
    {
      id: 'amount',
      type: 'number',
      label: 'Amount',
      description: 'Below 0.1 the expression is cleared (Speech Actions sends one with each mood)',
    },
    {
      id: 'motion',
      type: 'string',
      label: 'Motion',
      description: 'A motion, or a group to play any of (the Motions output lists them)',
    },
    { id: 'play', type: 'trigger', label: 'Play', description: 'Plays Motion once' },
    { id: 'mouth', type: 'number', label: 'Mouth', description: "How open, 0–1: Lip Sync's Open" },
    {
      id: 'lookX',
      type: 'number',
      label: 'Look X',
      description: 'Where it looks, −1 (left) to 1 (right)',
    },
    { id: 'lookY', type: 'number', label: 'Look Y', description: '−1 (down) to 1 (up)' },
    { id: 'headRotation', type: 'data', label: 'Head Rotation', description: 'From Face Mesh' },
    {
      id: 'blendshapes',
      type: 'data',
      label: 'Blendshapes',
      description: 'From Face Mesh: eyes, brows and mouth',
    },
    {
      id: 'pose',
      type: 'data',
      label: 'Pose',
      description:
        "From Pose's World Landmarks: moves the arms of models whose arms LATCH knows (Live2D's Natori); for others, set their own arm parameters with Params",
    },
    {
      id: 'params',
      type: 'data',
      label: 'Params',
      description:
        'Any of its parameters by id, e.g. { "ParamCheek": 1 } (the Parameters output lists them)',
    },
  ],
  outputs: [
    {
      id: 'texture',
      type: 'texture',
      label: 'Texture',
      description: 'The character on a transparent background',
    },
    { id: 'ready', type: 'boolean', label: 'Ready' },
    {
      id: 'status',
      type: 'string',
      label: 'Status',
      description: 'Its name and what it has, Loading…, or what went wrong',
    },
    {
      id: 'expressions',
      type: 'array',
      label: 'Expressions',
      description: 'Its expressions, by name: for Speech Actions',
    },
    {
      id: 'motions',
      type: 'array',
      label: 'Motions',
      description: 'Its motions, by name: for Speech Actions',
    },
    {
      id: 'parameters',
      type: 'array',
      label: 'Parameters',
      description: 'Its parameter ids, for Params',
    },
  ],
  controls: [
    {
      id: 'file',
      type: 'asset-picker',
      label: 'File',
      default: null,
      description: 'A .zip of the model folder Cubism exports (with its .model3.json)',
      props: { assetType: 'all' },
    },
    {
      id: 'url',
      type: 'text',
      label: 'or URL',
      default: '',
      description: 'A model on the web: its .model3.json, or a .zip',
      props: { placeholder: 'https://…/name.model3.json' },
    },
    {
      id: 'expression',
      type: 'text',
      label: 'Expression',
      default: '',
      props: { placeholder: 'from Expressions' },
    },
    {
      id: 'amount',
      type: 'slider',
      label: 'Amount',
      default: 1,
      props: { min: 0, max: 1, step: 0.01 },
    },
    {
      id: 'motion',
      type: 'text',
      label: 'Motion',
      default: '',
      props: { placeholder: 'from Motions' },
    },
    {
      id: 'idle',
      type: 'toggle',
      label: 'Idle Motion',
      default: true,
      description: 'Plays its Idle motions when nothing else is playing',
    },
    {
      id: 'blink',
      type: 'toggle',
      label: 'Blink',
      default: true,
      description: 'Blinks by itself (off while Blendshapes move the eyes)',
    },
    { id: 'breath', type: 'toggle', label: 'Breathe', default: true },
    {
      id: 'mirror',
      type: 'toggle',
      label: 'Mirror',
      default: true,
      description: 'Move like your reflection: turn off if it turns and winks the other way',
    },
    {
      id: 'smoothing',
      type: 'slider',
      label: 'Smoothing',
      default: 0.5,
      props: { min: 0, max: 0.95, step: 0.05 },
    },
    {
      id: 'zoom',
      type: 'slider',
      label: 'Zoom',
      default: 1,
      props: { min: 0.25, max: 4, step: 0.05 },
    },
    {
      id: 'x',
      type: 'slider',
      label: 'X',
      default: 0,
      description:
        'Moves it sideways (1 is half the frame at Zoom 1); Zoom keeps the same part in the middle',
      props: { min: -1, max: 1, step: 0.01 },
    },
    {
      id: 'y',
      type: 'slider',
      label: 'Y',
      default: 0,
      description: 'Moves it up and down: about −0.7 frames the face of a full-length model',
      props: { min: -1, max: 1, step: 0.01 },
    },
    // As LATCH's generators: Blend and the effects draw at their first input's size, and a square
    // character laid over a 16:9 background would be stretched to fit it.
    {
      id: 'width',
      type: 'number',
      label: 'Width (px)',
      default: 1280,
      description: 'Match the background it goes over',
      props: { min: 128, max: 4096, step: 1 },
    },
    {
      id: 'height',
      type: 'number',
      label: 'Height (px)',
      default: 720,
      props: { min: 128, max: 4096, step: 1 },
    },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'asset', bind: 'file', label: 'File', props: { assetType: 'all' } }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      {
        widgets: [
          { type: 'text', bind: 'expression', label: 'Expression' },
          { type: 'slider', bind: 'amount', label: 'Amount' },
        ],
      },
      {
        widgets: [
          { type: 'text', bind: 'motion', label: 'Motion' },
          { type: 'button', bind: 'play', label: 'Play' },
        ],
      },
      { widgets: [{ type: 'slider', bind: 'zoom', label: 'Zoom' }] },
      {
        widgets: [
          { type: 'slider', bind: 'x', label: 'X' },
          { type: 'slider', bind: 'y', label: 'Y' },
        ],
      },
      {
        widgets: [
          { type: 'toggle', bind: 'idle', label: 'Idle' },
          { type: 'toggle', bind: 'blink', label: 'Blink' },
          { type: 'toggle', bind: 'breath', label: 'Breathe' },
          { type: 'toggle', bind: 'mirror', label: 'Mirror' },
        ],
      },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'smoothing', label: 'Smoothing' }] },
      { surfaces: ['panel'], inline: true, widgets: [{ type: 'number', bind: 'width', label: 'Width (px)' }, { type: 'number', bind: 'height', label: 'Height (px)' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: [
    'live2d',
    'cubism',
    'vtuber',
    'avatar',
    'character',
    '2d',
    'puppet',
    'face tracking',
    'lip sync',
    'expressions',
    'anime',
    'moc3',
  ],
  info: {
    overview:
      "Draws a Live2D Cubism character, the 2D models most VTubers use, as a texture with a transparent background: wire Texture into Main Output, or a Blend over a background. It breathes, blinks and plays its Idle motions by itself. Wire Face Mesh's Head Rotation and Blendshapes and it turns, blinks, raises its brows and talks with your face, and Pose's World Landmarks into Pose to move its arms (on models whose arms LATCH knows, such as Live2D's Natori); Lip Sync's Open moves its mouth with a voice; Speech Actions picks its expressions and motions from what a character says. Load a model as a .zip of the folder Cubism exports for the web, or by the URL of its .model3.json.",
    tips: [
      "Live2D's free sample models (Hiyori, Mao, Natori and others) come with the Cubism SDK for Web; their licence is Live2D's Free Material License, so check it before using one in public. The Live2D examples load Natori from Live2D's GitHub.",
      'Wire Expressions and Motions into Speech Actions, so a language model uses only what this character can do.',
      'Params moves anything the model has, by the ids the Parameters output lists: { "ParamCheek": 1 } blushes on most models.',
      "Models made from Live2D's template share parameter ids (ParamAngleX, ParamEyeLOpen, ParamMouthOpenY…), which is how tracking finds them; a model with its own ids moves only through Params.",
      'It draws at Width × Height (1280 × 720, as the generators) into its own WebGL canvas: give it the size of the background it goes over, or it is stretched to fit, and lower both on a slow machine.',
      "A 2D character's arms move only across the picture, and only as far as they're drawn: Natori's swing about 45° out and fold in to his chest. Arms reaching toward the camera draw swung in front of him, and a hand raised above your shoulder shows a raised hand he's drawn with.",
    ],
    pairsWith: ['mediapipe-face', 'lip-sync', 'speech-actions', 'blend', 'main-output', 'webcam'],
  },
}

export default defineNode({
  definition,
  actions: {
    play: (nodeId) => press(nodeId, 'play'),
  },
})
