/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const mesh = { $grid3d: 'object3d' }
const mesh2 = { $grid3d: 'object3d:2' }
const light = { $grid3d: 'light3d' }
const group = { $grid3d: 'group3d' }
const material = { $grid3d: 'material3d' }

export default defineVectors({
  sequences: [
    // What's given, frame by frame: one object, the same again (its copy kept), two, the same two
    // swapped (copied again), one twice, an empty list, nothing, a material and other values
    // among them (dropped), a group (copied with its children), then nothing truthy.
    [
      { objects: mesh },
      { objects: mesh },
      { objects: [mesh, light] },
      { objects: [mesh, light] },
      { objects: [light, mesh] },
      { objects: [mesh, mesh] },
      { objects: [] },
      { objects: undefined },
      { objects: [mesh2, material, 5, 'x', null, light] },
      { objects: group },
      { objects: [group, mesh] },
      { objects: 0 },
      { objects: mesh2 },
      { objects: null },
    ].map((inputs) => ({ inputs, controls: { posX: 0, posY: 0, posZ: 0 } })),
    // Sources changed between frames: each copy follows its source's place, visibility and a
    // light's colour, intensity and shadow switch, but not the rest (a light's distance).
    [
      { objects: [mesh, light] },
      {
        objects: [
          { ...mesh, set: { position: [1, 2, 3], scale: [2, 2, 2], visible: false } },
          { ...light, set: { intensity: 4, color: [1, 0, 0], castShadow: true, distance: 9, position: [0, 5, 0] } },
        ],
      },
      { objects: [mesh, light] },
      { objects: [{ ...light, set: { intensity: 0.5 } }, mesh] },
    ].map((inputs) => ({ inputs, controls: {} })),
    // Its place: wired, or the controls as given (strings and NaN too), a null input falling back.
    [
      { inputs: { objects: mesh, posX: 1, posY: 2, posZ: 3 }, controls: {} },
      { inputs: { objects: mesh, posX: null, posY: '2' }, controls: { posX: -4, posY: 7, posZ: NaN } },
      { inputs: { objects: mesh }, controls: { posX: '1.5', posY: null, posZ: undefined } },
    ],
  ],
})
