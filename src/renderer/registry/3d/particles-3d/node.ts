import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'particles-3d',
  name: 'Particles 3D',
  version: '1.0.0',
  category: '3d',
  description: 'A particle emitter: sparks, embers, smoke, snow, fountains, bursts on a beat.',
  icon: 'sparkles',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'rate', type: 'number', label: 'Rate', description: 'Particles a second; overrides the Rate control' },
    { id: 'burst', type: 'trigger', label: 'Burst', description: 'Throws out Burst count particles at once' },
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'count', type: 'number', label: 'Alive', description: 'Particles alive now' },
  ],
  controls: [
    {
      id: 'shape', type: 'select', label: 'Shape', default: 'cone', description: 'Where particles start and which way they go',
      props: { options: [{ value: 'cone', label: 'Cone (a jet)' }, { value: 'sphere', label: 'Sphere (all ways)' }, { value: 'point', label: 'Point' }] },
    },
    { id: 'rate', type: 'number', label: 'Rate (/s)', default: 40, description: 'Particles a second; 0 for bursts only', props: { min: 0, max: 5000, step: 1 } },
    { id: 'burstCount', type: 'number', label: 'Burst Count', default: 100, props: { min: 1, max: 5000, step: 1 } },
    { id: 'lifetime', type: 'number', label: 'Lifetime (s)', default: 2, props: { min: 0.05, max: 60, step: 0.05 } },
    { id: 'speed', type: 'number', label: 'Speed', default: 2, props: { min: 0, max: 100, step: 0.1 } },
    { id: 'spread', type: 'number', label: 'Spread (°)', default: 25, description: 'Cone: how wide the jet opens', props: { min: 0, max: 90, step: 1 } },
    { id: 'size', type: 'number', label: 'Size', default: 0.15, props: { min: 0.001, max: 10, step: 0.01 } },
    { id: 'endSize', type: 'number', label: 'End Size', default: 0.2, description: 'Size at the end of life, as a share of Size', props: { min: 0, max: 5, step: 0.05 } },
    { id: 'startColor', type: 'color', label: 'Start Color', default: '#ffd27a' },
    { id: 'endColor', type: 'color', label: 'End Color', default: '#ff3b1f' },
    { id: 'gravity', type: 'number', label: 'Gravity', default: 0, description: 'Downward pull (negative floats up, like smoke)', props: { min: -50, max: 50, step: 0.1 } },
    { id: 'glow', type: 'toggle', label: 'Glow', default: true, description: 'Particles add up into light (sparks, fire); off for smoke and snow' },
  ],
  tags: ['particles', 'particle system', 'emitter', 'sparks', 'fire', 'smoke', 'snow', 'fountain', 'embers', 'confetti', 'vfx', 'burst', 'three.quarks', '3d'],
  info: {
    overview: 'Throws out particles that live a while, drift, change colour and fade: sparks, embers, smoke, snow, fountains. Shape picks a jet (Cone), all directions (Sphere) or a Point; Rate is how many a second, Lifetime how long each lives, Speed how fast they leave. Colour and size go from Start to End over each particle\'s life, and Gravity pulls them down (or up, negative). Burst throws out a batch at once, for hits and beats. Put it in Scene 3D like any object.',
    tips: [
      'Sparks: Cone, Glow on, Gravity 3, short Lifetime. Smoke: Glow off, grey colours, Gravity −0.5, a big End size.',
      'Rate 0 and Burst from an Edge on the audio level gives a puff of particles on every beat.',
      'Snow: Sphere around the scene, white, Glow off, Gravity 0.5, slow Speed and a long Lifetime.',
      'A Transform 3D after it moves and turns the whole emitter.',
    ],
    pairsWith: ['scene-3d', 'transform-3d', 'edge', 'audio-analyzer'],
  },
}

export default defineNode({ definition })
