import { defineNode } from '@/engine/defineNode'
import { press } from '@/engine/nodePresses'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'avatar-motion',
  name: 'Motion',
  version: '1.0.0',
  category: 'characters',
  description: 'Plays motion on an avatar: a BVH, VMD, VRMA, FBX or GLB animation, or the avatar\'s own clips',
  icon: 'footprints',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'From an Avatar' },
    { id: 'play', type: 'trigger', label: 'Play', description: 'From the start' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
    { id: 'clip', type: 'any', label: 'Clip', description: 'A clip\'s name or number; overrides the Clip control' },
    { id: 'speed', type: 'number', label: 'Speed', description: 'Overrides the Speed control' },
    { id: 'url', type: 'string', label: 'URL', description: 'Overrides the file and the URL control' },
    { id: 'gesture', type: 'any', label: 'Gesture', description: "A clip to play once over Clip, then back to it: a name or number (Speech Actions' Gesture)" },
    { id: 'playGesture', type: 'trigger', label: 'Play Gesture', description: "Plays Gesture (Speech Actions' Play Gesture)" },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Avatar', description: 'The same avatar, moving: on to Alive, Look At or Scene 3D' },
    { id: 'time', type: 'number', label: 'Time', description: 'Seconds into the clip' },
    { id: 'duration', type: 'number', label: 'Duration' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a clip that doesn\'t loop reaches its end' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
    { id: 'gesturing', type: 'boolean', label: 'Gesturing', description: 'A gesture is playing over the clip' },
    { id: 'clipName', type: 'string', label: 'Clip Name' },
    { id: 'clips', type: 'array', label: 'Clips', description: 'Every clip in the file' },
    { id: 'status', type: 'string', label: 'Status' },
  ],
  controls: [
    { id: 'file', type: 'asset-picker', label: 'Motion File', default: null, description: 'A .bvh, .vmd, .vrma, .fbx or .glb from your library; empty plays the avatar\'s own clips', props: { assetType: 'all', samples: 'motion' } },
    { id: 'url', type: 'text', label: 'or URL', default: '', props: { placeholder: 'https://…/dance.bvh' } },
    { id: 'clip', type: 'text', label: 'Clip', default: '', description: 'A clip\'s name or number (0 is the first); empty plays the first' },
    { id: 'speed', type: 'number', label: 'Speed', default: 1, description: '1 is as made; negative plays backwards', props: { min: -4, max: 4, step: 0.05 } },
    { id: 'loop', type: 'toggle', label: 'Loop', default: true },
    { id: 'autoPlay', type: 'toggle', label: 'Play on Start', default: true, description: 'Play as soon as the file has loaded or the clip changes; off waits for Play' },
    { id: 'fade', type: 'number', label: 'Crossfade (s)', default: 0.3, description: 'Blend time when the clip changes', props: { min: 0, max: 5, step: 0.05 } },
    { id: 'travel', type: 'toggle', label: 'Travel', default: false, description: 'Let the hips move across the floor as in the file; off keeps it on its spot' },
    { id: 'gesture', type: 'text', label: 'Gesture', default: '', description: 'A clip to play once over Clip, blending in and back out over Crossfade (Play Gesture plays it)' },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'play', label: 'Play' }, { type: 'button', bind: 'stop', label: 'Stop' }, { type: 'button', bind: 'playGesture', label: 'Gesture' }] },
      { widgets: [{ type: 'asset', bind: 'file', label: 'File', props: { assetType: 'all' } }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'or URL' }] },
      { widgets: [{ type: 'text', bind: 'clip', label: 'Clip' }] },
      { widgets: [{ type: 'number', bind: 'speed', label: 'Speed' }] },
      { widgets: [{ type: 'toggle', bind: 'loop', label: 'Loop' }] },
      { widgets: [{ type: 'toggle', bind: 'autoPlay', label: 'Play on Start' }] },
      { widgets: [{ type: 'toggle', bind: 'travel', label: 'Travel' }] },
      { widgets: [{ type: 'number', bind: 'fade', label: 'Crossfade (s)' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'gesture', label: 'Gesture' }] },
      { widgets: [{ type: 'readout', bind: 'status', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['motion', 'animation', 'mocap', 'motion capture', 'bvh', 'vmd', 'mmd', 'vrma', 'mixamo', 'fbx', 'dance', 'retarget', 'clip', 'avatar', 'character'],
  info: {
    overview:
      'Makes an avatar move: plays a motion file on it, whatever skeleton the motion was made for. BVH (motion capture), VMD (MikuMikuDance dances), VRMA (VRM animation), and FBX or GLB animations (Mixamo and the like) all work; with no file it plays the clips that came in the avatar\'s own file. Clip picks one by name or number, Speed and Loop as on Clip Player, and changing clip crossfades. A gesture plays once over the clip and blends back to it, so an idle keeps going under a wave. Travel lets a walk walk away; off, it stays on its spot.',
    tips: [
      'To try it, pick the Wave sample in File, or put the Robot sample in Avatar and leave File empty: it has 21 moves of its own (Clip: Dance, Walk, Idle…).',
      'Put Alive after it with Arms down off: the motion keeps the arms, Alive adds breathing, blinking and looking around.',
      'A Switch or a Cue List into Clip changes dances on cue, blended by Crossfade.',
      "For a character that gestures as it talks: an idle clip in Clip, and Speech Actions' Gesture and Play Gesture into Gesture and Play Gesture.",
      'Mixamo: download the animation as FBX ("without skin" is enough) and drop it in your library.',
    ],
    pairsWith: ['avatar', 'avatar-presence', 'look-at', 'cue-list', 'scene-3d'],
  },
}

export default defineNode({
  definition,
  actions: {
    play: (nodeId) => press(nodeId, 'play'),
    stop: (nodeId) => press(nodeId, 'stop'),
    playGesture: (nodeId) => press(nodeId, 'playGesture'),
  },
})
