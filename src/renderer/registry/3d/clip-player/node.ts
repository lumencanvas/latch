import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'clip-player',
  name: 'Clip Player',
  version: '1.0.0',
  category: '3d',
  description: 'Plays a 3D model\'s animations (a walk, a wave, an idle), with speed, looping and crossfades.',
  icon: 'clapperboard',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Object', description: 'A model with animations (from 3D Model)' },
    { id: 'play', type: 'trigger', label: 'Play', description: 'From the start' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
    { id: 'speed', type: 'number', label: 'Speed', description: 'Overrides the Speed control' },
    { id: 'clip', type: 'any', label: 'Clip', description: 'A clip\'s name or number; overrides the Clip control' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object', description: 'The model, animated: on to Scene 3D' },
    { id: 'time', type: 'number', label: 'Time', description: 'Seconds into the clip' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a clip that doesn\'t loop reaches its end' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
    { id: 'clipName', type: 'string', label: 'Clip Name' },
    { id: 'clips', type: 'array', label: 'Clips', description: 'Every clip the model has' },
  ],
  controls: [
    { id: 'clip', type: 'text', label: 'Clip', default: '', description: 'A clip\'s name or number (0 is the first); empty plays the first' },
    { id: 'speed', type: 'number', label: 'Speed', default: 1, description: '1 is as made; negative plays backwards', props: { min: -10, max: 10, step: 0.05 } },
    { id: 'loop', type: 'toggle', label: 'Loop', default: true },
    { id: 'autoPlay', type: 'toggle', label: 'Play on Start', default: true },
    { id: 'fade', type: 'number', label: 'Crossfade (s)', default: 0.3, description: 'Blend time when the clip changes', props: { min: 0, max: 5, step: 0.05 } },
  ],
  tags: ['animation', 'clip', 'gltf', 'fbx', 'skeletal', 'skinning', 'walk', 'idle', 'character', 'mixer', 'animate', '3d'],
  info: {
    overview: 'Plays the animations that come with a 3D model, such as a character\'s walk, run or wave. Wire a 3D Model into Object and its Object output on to Scene 3D. Clip picks an animation by name or number (the 3D Model\'s Clips output lists them); changing it crossfades. Play and Stop control it, Speed changes the pace (negative plays backwards), and Done fires when a clip that doesn\'t loop finishes.',
    tips: [
      'A Switch or a Cue List into Clip changes a character from idle to walk on a cue, blended by Crossfade.',
      'Turn Loop off and chain Done into the next Play for one-shot moves.',
      'Speed from an audio level makes a character dance faster with the music.',
    ],
    pairsWith: ['gltf-loader', 'scene-3d', 'transform-3d', 'switch', 'cue-list'],
  },
}

export default defineNode({ definition })
