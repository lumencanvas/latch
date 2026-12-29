/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors } from '../../../../../tests/helpers/vectorScenarios'

const scene = { $grid3d: 'scene3d' }
const camera = { $grid3d: 'camera3d' }

export default defineVectors({
  sequences: [
    // Include Depth: the depth is the picture's size, and black at Depth Range, or 10 if that isn't
    // a distance.
    [512, 256, '256', 0].map((width) => ({ inputs: { scene, camera }, controls: { width, height: 128, includeDepth: true } })),
    [10, 2.5, '40', 0, -3, NaN, 'far', null, 0.01].map((depthRange) => ({ inputs: { scene, camera }, controls: { includeDepth: true, depthRange } })),
    // It goes and comes back.
    [true, false, true].map((includeDepth) => ({ inputs: { scene, camera }, controls: { includeDepth } })),
    // Tone mapping with Include Depth: the picture is tone mapped, the depth never.
    ['aces', 'none', 'agx', 'neutral'].map((toneMapping) => ({ inputs: { scene, camera }, controls: { toneMapping, exposure: 2, includeDepth: true } })),
    // Post effects: each pass alone, all of them, then none on; Effects off (or a string 'true')
    // keeps them all out.
    [
      { bloom: true },
      { dof: true },
      { ao: true },
      { vignette: true },
      { bloom: true, dof: true, ao: true, vignette: true, toneMapping: 'agx', exposure: 1.5 },
      {},
      { effects: false, bloom: true, dof: true },
      { effects: 'true', bloom: true },
      { bloom: true, vignette: true },
    ].map((c) => ({ inputs: { scene, camera }, controls: { effects: true, width: 320, height: 180, ...c } })),
    // Their settings as PostFx reads them: a number or the default, then its clamps.
    [
      { bloomStrength: 2.5, bloomRadius: 0.1, bloomThreshold: 0, focus: 12, aperture: 7, maxBlur: 0.05, aoRadius: 2, aoIntensity: 0.25, vignetteAmount: 1.7 },
      { bloomStrength: NaN, bloomRadius: '0.9', bloomThreshold: null, focus: 0, aperture: -3, maxBlur: -1, aoRadius: 0, aoIntensity: 4, vignetteAmount: -2 },
      { bloomStrength: Infinity, focus: '3', aperture: 'wide', aoIntensity: -1, vignetteAmount: '0.5', exposure: -1 },
    ].map((c) => ({ inputs: { scene, camera }, controls: { effects: true, bloom: true, dof: true, ao: true, vignette: true, ...c } })),
    // The composer's size as given, which Depth of Field's aspect divides.
    [
      [640, 360],
      ['800', 450],
      [400, 0],
      [null, 200],
    ].map(([width, height]) => ({ inputs: { scene, camera }, controls: { effects: true, dof: true, width, height } })),
    // Include Depth with effects: the picture through the effects, the depth as it was.
    [true, true, false].map((includeDepth) => ({ inputs: { scene, camera }, controls: { effects: true, bloom: true, includeDepth } })),
  ],
})
