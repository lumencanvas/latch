/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'
import { loadIk } from '@latch/engine-ts/shared/characters/ikLib'

const mesh = { $grid3d: 'object3d' }
const mesh2 = { $grid3d: 'object3d:2' }
const light = { $grid3d: 'light3d' }
const group = { $grid3d: 'group3d' }

export default defineVectors({
  // On an avatar it turns the head by @hackbuild/ik, loaded before a recorded flow runs.
  prepare: () => loadIk(),
  sequences: [
    // Part of the way, again and again. The grid calls the node without the engine's beginFrame,
    // so the pose layers' frame never moves on and each turn adds to the last (as a node run twice
    // in one frame would); native/flows/look-at.latch has the engine's frames, where it doesn't.
    [
      ...[0.5, 0.5, 0.5].map((amount) => ({ inputs: { object: mesh, amount }, controls: { x: 2, y: 1, z: -1 } })),
      { inputs: { object: mesh, amount: 0.5 }, controls: { x: -3, y: 0, z: 2 } },
      { inputs: { object: mesh, amount: 0.25 }, controls: { x: -3, y: 0, z: 2 } },
      { inputs: { object: mesh }, controls: { x: -3, y: 0, z: 2, amount: 0.75 } },
    ],
    // Posed by someone else between frames (a Clip Player's fresh pose each frame): that pose is
    // the one turned, not last frame's turn taken back.
    [
      { inputs: { object: mesh, amount: 0.5 }, controls: { x: 1, y: 2, z: 3 } },
      { inputs: { object: { ...mesh, set: { quaternion: [0, 0.7071067811865476, 0, 0.7071067811865476] } }, amount: 0.5 }, controls: { x: 1, y: 2, z: 3 } },
      { inputs: { object: mesh, amount: 0.5 }, controls: { x: 1, y: 2, z: 3 } },
    ],
    // Unwired: turned back to its pose; wired again; another object (the first turned back); a
    // light (it looks down its -Z); a value that isn't an object (handed on as it is).
    [
      { inputs: { object: mesh, amount: 0.6 }, controls: { x: 0, y: 3, z: 0.5 } },
      { inputs: {}, controls: { x: 0, y: 3, z: 0.5 } },
      { inputs: { object: mesh, amount: 0.6 }, controls: { x: 0, y: 3, z: 0.5 } },
      { inputs: { object: mesh2, amount: 0.6 }, controls: { x: 0, y: 3, z: 0.5 } },
      { inputs: { object: light }, controls: { x: 0, y: 3, z: 0.5 } },
      { inputs: { object: 7 }, controls: { x: 0, y: 3, z: 0.5 } },
    ],
    // Following another object (its place in the world), a group's child turning under its
    // parent's rotation, the point right above (pitch straight up) and at the object itself.
    [
      { inputs: { object: mesh, target: { ...mesh2, set: { position: [3, -1, 2] } } }, controls: {} },
      { inputs: { object: mesh, target: light }, controls: {} },
      { inputs: { object: { ...group, set: { quaternion: [0.3826834323650898, 0, 0, 0.9238795325112867] } } }, controls: { x: 1, y: 0, z: 0 } },
      { inputs: { object: { ...mesh, set: { position: [0, 0, 0] } } }, controls: { x: 0, y: 5, z: 0 } },
      { inputs: { object: mesh }, controls: { x: 0, y: 0, z: 0 } },
    ],
  ],
})
