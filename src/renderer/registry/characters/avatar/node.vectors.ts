/**
 * This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts): Boxy, the
 * sample VRM, loaded through the real `@hackbuild/avatar` and three-vrm, then posed and animated
 * frame by frame (its spring bones, expressions and normalized skeleton applied at each frame's
 * end): an expression from the control, then wired (an empty wire meaning neutral), its amount
 * clamped, a change putting the last one back to 0; parts hidden by name and id; a URL that fails;
 * another source while one loads. Then what people's own VRMs carry and Boxy doesn't (see
 * tests/helpers/richBoxy.ts, toonBoxy.ts and oldBoxy.ts), characters that aren't VRMs
 * (plainBoxy.ts, fbxBoxy.ts), and files that can't load.
 */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { richBoxy, type Gltf } from '../../../../../tests/helpers/richBoxy'
import { toonBoxy } from '../../../../../tests/helpers/toonBoxy'
import { oldBoxy } from '../../../../../tests/helpers/oldBoxy'
import { apart, plainBoxy } from '../../../../../tests/helpers/plainBoxy'
import { fbxBoxy } from '../../../../../tests/helpers/fbxBoxy'
import { asciiFbx, binaryFbx } from '../../../../../tests/helpers/fbx'
import { png } from '../../../../../tests/helpers/png'

const BOXY = '/samples/avatar-demo.vrm'

/** Frames at `t`, `t + dt`, … with the same inputs and controls. */
const run = (t: number, dt: number, n: number, step: Omit<Step, 't'>): Step[] =>
  Array.from({ length: n }, (_, i) => ({ t: t + i * dt, dt, ...step }) as Step)

const RICH = 'https://models.test/rich.vrm'

/** `file` loaded, then run for `steps`. */
const load = (file: Uint8Array, steps: Step[] = []): Step[] => [
  { t: 1, inputs: {}, controls: { url: RICH } },
  { t: 1.1, inputs: {}, controls: { url: RICH }, net: [{ respond: 0, status: 200, bytes: [...file] }] },
  { t: 1.2, inputs: {}, controls: { url: RICH } },
  ...steps,
]

/** A character whose file names two beside it: its binary, then a picture. */
function besideIt(glb: Uint8Array, url: string): Step[] {
  const { gltf, bin } = apart(glb, 'boxy.bin')
  const step = (t: number, net?: Step['net']): Step => ({ t, inputs: {}, controls: { url }, ...(net ? { net } : {}) })
  return [
    step(1),
    step(1.1, [{ respond: 0, status: 200, bytes: [...gltf] }]),
    step(1.2, [{ respond: 1, status: 200, bytes: [...bin] }]),
    step(1.3, [{ respond: 2, status: 200, bytes: [...png(1, 1, [200, 120, 90, 255])], contentType: 'image/png' }]),
    step(1.4),
    step(1.5),
  ]
}

/** The hat's material with a picture beside the file, and the black an exporter left under it. */
const painted = (json: Gltf) => {
  json.images = [{ uri: 'art/hat.png' }]
  json.textures = [{ source: 0 }]
  json.materials[5].pbrMetallicRoughness = { baseColorFactor: [0, 0, 0, 1], baseColorTexture: { index: 0 } }
}

export default defineVectors({
  // The libraries and the rig's wasm, loaded (a running flow has them after its first Avatar).
  frameHooks: true,
  prepare: async () => {
    const [core] = await Promise.all([import('@hackbuild/avatar'), import('@hackbuild/avatar/three'), import('@hackbuild/avatar/vrm')])
    await core.load()
  },
  net: [
    [
      { t: 1, inputs: {}, controls: { url: BOXY } },
      { t: 1.05, inputs: {}, controls: { url: BOXY }, net: [{ respond: 0, status: 200, file: 'public/samples/avatar-demo.vrm' }] },
      ...run(1.1, 1 / 60, 3, { inputs: {}, controls: { url: BOXY } }),
      ...run(1.2, 1 / 30, 3, { inputs: {}, controls: { url: BOXY, expression: 'happy', amount: 0.5 } }),
      ...run(1.3, 0.05, 2, { inputs: { expression: 'aa', amount: 2 }, controls: { url: BOXY, expression: 'happy' } }),
      ...run(1.4, 1 / 60, 2, { inputs: { expression: '', amount: -1 }, controls: { url: BOXY, expression: 'blink' } }),
      ...run(1.5, 1 / 60, 2, { inputs: {}, controls: { url: BOXY, expression: 'blinkLeft', amount: '0.3', hide: 'hat' } }),
      ...run(1.6, 1 / 60, 2, { inputs: {}, controls: { url: BOXY, expression: 'nope', hide: ' Antenna , HAT,' } }),
      ...run(1.7, 0.2, 2, { inputs: {}, controls: { url: BOXY, hide: '' } }),
    ],
    [
      // A URL that fails, then Boxy wired over the control; another source while it loads.
      { t: 1, inputs: {}, controls: { url: 'https://models.test/gone.vrm' } },
      { t: 1.1, inputs: {}, controls: { url: 'https://models.test/gone.vrm' }, net: [{ respond: 0, status: 404, body: 'Not found' }] },
      { t: 1.2, inputs: {}, controls: { url: 'https://models.test/gone.vrm' } },
      { t: 1.3, inputs: { url: BOXY }, controls: { url: 'https://models.test/gone.vrm' } },
      { t: 1.4, inputs: { url: 'https://models.test/other.vrm' }, controls: {} },
      { t: 1.5, inputs: { url: 'https://models.test/other.vrm' }, controls: {}, net: [{ respond: 1, status: 200, file: 'public/samples/avatar-demo.vrm' }] },
      { t: 1.6, inputs: { url: 'https://models.test/other.vrm' }, controls: {}, net: [{ respond: 2, status: 200, file: 'public/samples/avatar-demo.vrm' }] },
      ...run(1.7, 1 / 60, 3, { inputs: { url: 'https://models.test/other.vrm' }, controls: {} }),
      { t: 1.8, inputs: { url: 'https://models.test/other.vrm' }, controls: {}, stop: true },
      ...run(1.9, 1 / 60, 2, { inputs: { url: 'https://models.test/other.vrm' }, controls: {} }),
    ],
    // Eyes, springs that meet colliders and limits, constraints that carry them to the body.
    load(richBoxy(), [
      ...run(1.3, 1 / 60, 12, { inputs: {}, controls: { url: RICH } }),
      ...run(1.6, 0.05, 6, { inputs: {}, controls: { url: RICH, expression: 'lookLeft' } }),
      ...run(2, 0.1, 10, { inputs: {}, controls: { url: RICH, expression: 'lookUp', amount: 0.5 } }),
    ]),
    load(richBoxy({ lookAt: 'expression' }), run(1.3, 1 / 60, 2, { inputs: {}, controls: { url: RICH, expression: 'lookUp' } })),
    // Two bones that follow each other, and one that follows nothing.
    load(richBoxy({ edit: (json, node) => { json.nodes[node('tail2')].extensions = { VRMC_node_constraint: { specVersion: '1.0', constraint: { rotation: { source: node('leftUpperArm') } } } } } })),
    load(richBoxy({ edit: (json, node) => { json.nodes[node('leftHand')].extensions = { VRMC_node_constraint: { specVersion: '1.0', constraint: { roll: {} } } } } })),
    // Toon materials: their outlines and moving textures, faces that recolour and slide them.
    load(toonBoxy(), [
      ...run(1.3, 0.05, 2, { inputs: {}, controls: { url: RICH } }),
      ...run(1.4, 0.05, 3, { inputs: {}, controls: { url: RICH, expression: 'angry', amount: 0.5 } }),
      ...run(1.6, 0.05, 2, { inputs: {}, controls: { url: RICH, expression: 'relaxed' } }),
      ...run(1.7, 0.05, 2, { inputs: {}, controls: { url: RICH, expression: 'relaxed', amount: 0 } }),
    ]),
    // A VRM 0.x: turned round, its body-aligned skeleton beside it, its faces and springs its own.
    load(oldBoxy(), [
      ...run(1.3, 0.05, 6, { inputs: {}, controls: { url: RICH } }),
      ...run(1.7, 0.05, 3, { inputs: {}, controls: { url: RICH, expression: 'angry', amount: 0.7 } }),
      ...run(2, 0.05, 2, { inputs: {}, controls: { url: RICH, expression: 'lookUp', amount: 0.5, hide: 'hat' } }),
      ...run(2.2, 0.1, 6, { inputs: {}, controls: { url: RICH, expression: 'happy' } }),
      { t: 3, inputs: {}, controls: { url: RICH }, stop: true },
    ]),
    load(oldBoxy({ lookAt: 'BlendShape', licence: 'Other' }), run(1.3, 1 / 60, 2, { inputs: {}, controls: { url: RICH, expression: 'lookUp' } })),
    load(oldBoxy({ licence: 'Redistribution_Prohibited' })),
    load(oldBoxy({ licence: '' })),
    // A VRM with its files beside it.
    besideIt(richBoxy({ edit: painted }), 'https://models.test/bots/rich.gltf'),
    // A Mixamo-style GLB: its bones found by name, a skeleton in the body's frame over them, its
    // faces from its morph targets' names, its own clips.
    load(plainBoxy({ clips: true }), [
      ...run(1.3, 1 / 60, 2, { inputs: {}, controls: { url: RICH, expression: 'happy' } }),
      ...run(1.4, 1 / 60, 2, { inputs: {}, controls: { url: RICH, expression: 'blinkLeft', amount: 0.5 } }),
      ...run(1.5, 1 / 60, 2, { inputs: {}, controls: { url: RICH, expression: 'Smile', hide: 'hat, eyes' } }),
      { t: 1.6, inputs: {}, controls: { url: RICH }, stop: true },
    ]),
    // The same in centimetres, with eyes that face front and a face of ARKit's shapes, several to one.
    load(plainBoxy({ centimetres: true, face: true }), [
      ...run(1.3, 1 / 60, 2, { inputs: {}, controls: { url: RICH, expression: 'happy', amount: 0.75 } }),
      ...run(1.4, 1 / 60, 2, { inputs: {}, controls: { url: RICH, expression: 'relaxed' } }),
    ]),
    // Its files beside it; a rig of plain nodes, no skin.
    besideIt(plainBoxy({ edit: painted }), 'https://models.test/bots/boxy.gltf'),
    load(plainBoxy({
      edit: (json) => {
        delete json.skins
        for (const n of json.nodes) delete n.skin
      },
    })),
    // No feet: not a body.
    load(plainBoxy({
      edit: (json, node) => {
        json.nodes[node('mixamorig:LeftFoot')].name = 'Peg'
        json.nodes[node('mixamorig:RightFoot')].name = 'Wheel'
      },
    })),
    // An FBX in centimetres, as text: arms lowered in it lifted, its Phong and Lambert materials made
    // standard ones, the cape it stores hidden, its pictures landing after it.
    load(new TextEncoder().encode(asciiFbx(fbxBoxy())), [
      { t: 1.3, inputs: {}, controls: { url: RICH, expression: 'happy' }, net: [{ imageLoad: 2, size: [2, 2] }] },
      { t: 1.4, inputs: {}, controls: { url: RICH, expression: 'lookUp' }, net: [{ imageLoad: 1, size: [1, 1] }, { imageFail: 3 }] },
      ...run(1.5, 1 / 60, 2, { inputs: {}, controls: { url: RICH, expression: 'blinkLeft', hide: 'hat' } }),
    ]),
    // The same as a binary file, let go of before its pictures land; then one without feet.
    [
      ...load(binaryFbx(fbxBoxy())),
      { t: 1.3, inputs: {}, controls: { url: '' } },
      { t: 1.4, inputs: {}, controls: { url: '' }, net: [{ imageLoad: 1, size: [1, 1] }] },
      { t: 1.5, inputs: {}, controls: { url: 'https://models.test/peg.fbx' } },
      { t: 1.6, inputs: {}, controls: { url: 'https://models.test/peg.fbx' }, net: [{ respond: 1, status: 200, bytes: [...binaryFbx(fbxBoxy({ feet: false }))] }] },
      { t: 1.7, inputs: {}, controls: { url: 'https://models.test/peg.fbx' } },
    ],
  ],
})
