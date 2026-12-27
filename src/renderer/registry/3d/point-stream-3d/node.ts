import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

/**
 * Point Stream 3D: a field of points that keeps flowing in one direction (toward the camera by
 * default) and respawns at the far end, as positions for Instances 3D. Asteroid fields, warp
 * stars, rain, snow, a road of obstacles. Each point that makes it past the end fires Passed,
 * which counts as "dodged" in a game.
 */
const definition: NodeDefinition = {
  id: 'point-stream-3d',
  name: 'Point Stream 3D',
  version: '1.0.0',
  category: '3d',
  description: 'Endless stream of points flowing past the camera (asteroids, stars, rain): positions for Instances 3D',
  icon: 'sparkles',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'speed', type: 'number', label: 'Speed' },
    { id: 'reset', type: 'trigger', label: 'Reset' },
    { id: 'paused', type: 'boolean', label: 'Paused' },
    { id: 'playerX', type: 'number', label: 'Player X' },
    { id: 'playerY', type: 'number', label: 'Player Y' },
    { id: 'playerZ', type: 'number', label: 'Player Z' },
  ],
  outputs: [
    { id: 'positions', type: 'data', label: 'Positions' },
    { id: 'passed', type: 'trigger', label: 'Passed' },
    { id: 'passedCount', type: 'number', label: 'Passed Count' },
    { id: 'currentSpeed', type: 'number', label: 'Current Speed' },
    { id: 'hit', type: 'trigger', label: 'Player Hit' },
    { id: 'impact', type: 'number', label: 'Impact (1 → 0 after a hit)' },
    { id: 'hits', type: 'number', label: 'Hit Count' },
  ],
  controls: [
    {
      id: 'direction', type: 'select', label: 'Flow', default: 'toward',
      props: { options: [
        { value: 'toward', label: 'Toward the camera (+Z)' },
        { value: 'away', label: 'Away from the camera (−Z)' },
        { value: 'down', label: 'Falling (rain, snow)' },
        { value: 'up', label: 'Rising (bubbles, embers)' },
      ] },
    },
    { id: 'count', type: 'number', label: 'Count', default: 40, props: { min: 1, max: 3000, step: 1 } },
    { id: 'speed', type: 'number', label: 'Speed (units/s)', default: 10, props: { min: 0, max: 200, step: 0.5 } },
    { id: 'accel', type: 'number', label: 'Speed Up Per Point Passed', default: 0, props: { min: 0, max: 10, step: 0.05 }, description: 'Each point that passes adds this much speed (a game getting harder); Reset goes back to Speed.' },
    { id: 'maxSpeed', type: 'number', label: 'Max Speed', default: 60, props: { min: 0, max: 400, step: 1 } },
    { id: 'spreadX', type: 'number', label: 'Spread X', default: 6, props: { min: 0, max: 200, step: 0.5 } },
    { id: 'spreadY', type: 'number', label: 'Spread Y', default: 0, props: { min: 0, max: 200, step: 0.5 } },
    { id: 'length', type: 'number', label: 'Stream Length', default: 60, props: { min: 1, max: 500, step: 1 } },
    { id: 'end', type: 'number', label: 'End (where points respawn)', default: 6, props: { min: -100, max: 100, step: 0.5 } },
    { id: 'sizeMin', type: 'number', label: 'Size Min', default: 0.6, props: { min: 0.01, max: 20, step: 0.05 } },
    { id: 'sizeMax', type: 'number', label: 'Size Max', default: 1.4, props: { min: 0.01, max: 20, step: 0.05 } },
    { id: 'seed', type: 'number', label: 'Seed', default: 7, props: { min: 0, max: 9999, step: 1 } },
    { id: 'playerRadius', type: 'number', label: 'Player Radius', default: 0.45, props: { min: 0, max: 20, step: 0.05 }, description: 'With a Player X / Y / Z wired, points touching the player count as a hit.' },
    { id: 'pointSize', type: 'number', label: 'Drawn Size', default: 1, props: { min: 0, max: 20, step: 0.05 }, description: 'The Size of the Instances 3D drawing the points, so hits match what you see.' },
    { id: 'hitCooldown', type: 'number', label: 'Hit Cooldown (s)', default: 1, props: { min: 0, max: 10, step: 0.05 } },
  ],
  info: {
    overview:
      'Keeps Count points flowing along the stream and respawns each one at the far end, at a fresh random spot across Spread X / Spread Y. Wire Positions into Instances 3D to draw them. Toward the camera, the stream runs from End − Length up to End on Z; points that reach End fire Passed. Speed can be wired, so a score can make it faster.',
    tips: [
      'Spread Y = 0 keeps everything on one lane height, which suits a dodge game on a floor.',
      'For warp-speed stars: Count 800, Spread X and Y 40, Speed 60, small sizes, Sphere shape.',
      'For rain: Flow = Falling, Spread X and Y 20, Stream Length 20, End 0 (falls to the floor).',
      'Collide 3D takes the same Positions to test a player against every point.',
      'Speed Up Per Point Passed makes a game harder as you score; wire Current Speed into other streams (floor dashes, stars) so they keep pace.',
      'For a dodge game wire the player’s position into Player X / Y / Z: Player Hit fires on contact, the point that hit is sent back, and the speed-up starts over. (A separate Collide 3D cannot reset the stream: that would loop the graph.)',
    ],
    pairsWith: ['instances-3d', 'collide-3d', 'counter', 'scene-3d'],
  },
  tags: ['particles', 'stream', 'asteroids', 'stars', 'rain', 'snow', 'obstacles', 'game', '3d', 'field'],
}

export default defineNode({ definition })
