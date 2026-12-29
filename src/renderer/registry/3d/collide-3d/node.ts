import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Collide 3D: is a point (the player) touching any of a list of positions (obstacles, pickups)?
 * Sphere-vs-sphere, so it is cheap for thousands of targets. Hit fires once per new contact, with a
 * cooldown so one crash is one hit.
 */
const definition: NodeDefinition = {
  id: 'collide-3d',
  name: 'Collide 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Detects when a point (a player) touches any of a list of positions: hit trigger, contact, nearest distance',
  icon: 'crosshair',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'x', type: 'number', label: 'X' },
    { id: 'y', type: 'number', label: 'Y' },
    { id: 'z', type: 'number', label: 'Z' },
    { id: 'positions', type: 'data', label: 'Targets (Positions)' },
    { id: 'radius', type: 'number', label: 'Radius' },
  ],
  outputs: [
    { id: 'hit', type: 'trigger', label: 'Hit' },
    { id: 'touching', type: 'boolean', label: 'Touching' },
    { id: 'impact', type: 'number', label: 'Impact (1 → 0 after a hit)' },
    { id: 'hits', type: 'number', label: 'Hit Count' },
    { id: 'nearest', type: 'number', label: 'Nearest Distance' },
    { id: 'nearestIndex', type: 'number', label: 'Nearest Index' },
  ],
  controls: [
    { id: 'x', type: 'number', label: 'X', default: 0 },
    { id: 'y', type: 'number', label: 'Y', default: 0 },
    { id: 'z', type: 'number', label: 'Z', default: 0 },
    { id: 'radius', type: 'number', label: 'Player Radius', default: 0.5, props: { min: 0, max: 50, step: 0.05 } },
    { id: 'targetSize', type: 'number', label: 'Target Size', default: 0.8, props: { min: 0, max: 50, step: 0.05 }, description: 'Match the Size of the Instances 3D drawing the targets (each target’s own s scales it).' },
    { id: 'cooldown', type: 'number', label: 'Cooldown (s)', default: 0.8, props: { min: 0, max: 10, step: 0.05 } },
  ],
  info: {
    overview:
      'Tests one point against every position in Targets, as spheres: the player’s Radius plus half of each target’s size. Touching is true while overlapping; Hit fires once when a new contact starts (then waits Cooldown seconds), and Hit Count adds them up. Nearest Distance is the gap to the closest target, handy for near-miss sounds or a proximity glow.',
    tips: [
      'Wire the same Positions into Instances 3D and here, and the player’s X / Y / Z from whatever moves it.',
      'Hit → Counter Reset restarts a score; Hit → a sound trigger makes the crash.',
      'Nearest Distance → Remap → a light’s intensity gives a danger glow.',
      'Impact jumps to 1 on a hit and fades to 0 over the cooldown: wire it into an LFO amplitude for camera shake, or a light for a flash.',
    ],
    pairsWith: ['point-stream-3d', 'instances-3d', 'key-input', 'counter'],
  },
  tags: ['collision', 'collide', 'hit', 'game', 'physics', 'overlap', 'distance', '3d'],
}

export default defineNode({ definition })
