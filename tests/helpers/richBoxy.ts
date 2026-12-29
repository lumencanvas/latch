/**
 * Boxy (scripts/avatar-glb.mjs) with what the VRMs people make carry and Boxy doesn't: parts that
 * share vertex buffers and draw some of each, eyes that look, springs with colliders, a centre and
 * limits, and bones that follow others. Nothing in an
 * Avatar's scenario moves the body, so the springs do: gravity swings the tail, the constraints
 * carry that to the spine and arms, and those move the antenna and the braid.
 *
 * Built by editing the file's JSON; `edit` changes it further.
 */
import { buildBoxy } from '../../scripts/avatar-glb.mjs'

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- a glTF's JSON, edited freely */
export type Gltf = Record<string, any>

const JSON_CHUNK = 0x4e4f534a

/** A GLB's JSON changed by `edit`, its binary as it was. */
export function editGlb(glb: Uint8Array, edit: (json: Gltf) => void): Uint8Array {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength)
  const length = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))) as Gltf
  edit(json)
  const text = new TextEncoder().encode(JSON.stringify(json))
  const padded = Math.ceil(text.length / 4) * 4
  const rest = glb.subarray(20 + length)
  const out = new Uint8Array(20 + padded + rest.length).fill(0x20)
  out.set(glb.subarray(0, 12))
  const head = new DataView(out.buffer)
  head.setUint32(8, out.length, true)
  head.setUint32(12, padded, true)
  head.setUint32(16, JSON_CHUNK, true)
  out.set(text, 20)
  out.set(rest, 20 + padded)
  return out
}

/** The parts' vertices as exporters leave them, so `removeUnnecessaryVertices` has work to do. */
function shareVertices(json: Gltf): void {
  const { meshes, accessors, bufferViews } = json as { meshes: Gltf[]; accessors: Gltf[]; bufferViews: Gltf[] }
  const primitive = (name: string) => meshes.find((m) => m.name === name)!.primitives[0] as Gltf
  const accessor = (a: Gltf) => accessors.push(a) - 1
  /** The first `count` of a list of indices, from `from`. */
  const some = (indices: number, from: number, count: number) =>
    accessor({ ...accessors[indices], byteOffset: from * 2, count })
  // The body in two parts over the same vertices, as VRoid's materials divide one mesh.
  const body = primitive('Body')
  const half = Math.floor(accessors[body.indices].count / 12) * 6
  meshes.find((m) => m.name === 'Body')!.primitives = [
    { ...body, indices: some(body.indices, 0, half) },
    { ...body, indices: some(body.indices, half, accessors[body.indices].count - half), material: 1 },
  ]
  // One eye drawn, so one of its morph targets moves nothing; a mouth none of whose does.
  const eyes = primitive('Eyes')
  eyes.indices = some(eyes.indices, 0, 36)
  const mouth = primitive('Mouth')
  mouth.indices = some(mouth.indices, 0, 6)
  mouth.targets = mouth.targets.map((t: Gltf) => ({ POSITION: accessor({ ...accessors[t.POSITION], bufferView: undefined }) }))
  // The hat's attributes interleaved (every other vertex of its lists), its index over 8 of 12.
  const hat = primitive('Hat')
  for (const [name, a] of Object.entries(hat.attributes as Record<string, number>)) {
    const view = bufferViews[accessors[a].bufferView]
    view.byteStride = (view.byteLength / accessors[a].count) * 2
    hat.attributes[name] = accessor({ ...accessors[a], count: accessors[a].count / 2 })
  }
  hat.indices = some(hat.indices, 0, 12)
}

const DOWN = { hitRadius: 0.02, stiffness: 0.3, gravityPower: 0.4, gravityDir: [0, -1, 0], dragForce: 0.2 }

export interface RichBoxy {
  /** How its eyes look: by their bones, or by expressions. */
  lookAt?: 'bone' | 'expression'
  edit?: (json: Gltf, node: (name: string) => number) => void
}

/** The bytes of a `.vrm` (1.0). */
export function richBoxy({ lookAt = 'bone', edit }: RichBoxy = {}): Uint8Array {
  return editGlb(buildBoxy({ variant: 'vrm' }), (json) => {
    const nodes = json.nodes as Gltf[]
    const node = (name: string) => nodes.findIndex((n) => n.name === name)
    const add = (parent: string, name: string, translation: number[], more: Gltf = {}) => {
      nodes.push({ name, translation, ...more })
      ;(nodes[node(parent)].children ??= []).push(nodes.length - 1)
    }
    add('head', 'leftEye', [0.06, 0.15, 0.1], { rotation: [0, 0.6, 0, 0.8] })
    add('head', 'rightEye', [-0.06, 0.15, 0.1])
    // A tail that hangs behind, a braid at the side, and a twist bone in the sleeve.
    add('hips', 'tail1', [0, 0, -0.1], { rotation: [0.6, 0, 0, 0.8] })
    add('tail1', 'tail2', [0, 0.02, -0.2])
    add('tail2', 'tailTip', [0, 0, -0.2])
    add('head', 'braid1', [0.14, 0.1, 0])
    add('braid1', 'braid2', [0, -0.15, 0], { scale: [1, 1.5, 1] })
    add('braid2', 'braid3', [0.02, -0.15, 0.01])
    add('braid3', 'braidTip', [0, -0.1, 0])
    add('leftUpperArm', 'leftTwist', [0.13, 0, 0])

    shareVertices(json)

    json.extensionsUsed.push('VRMC_node_constraint', 'VRMC_springBone_extended_collider', 'VRMC_springBone_limit')
    const vrm = json.extensions.VRMC_vrm
    Object.assign(vrm.humanoid.humanBones, { leftEye: { node: node('leftEye') }, rightEye: { node: node('rightEye') } })
    vrm.lookAt = {
      type: lookAt,
      offsetFromHeadBone: [0, 0.1, 0],
      rangeMapHorizontalInner: { inputMaxValue: 60, outputScale: 12 },
      rangeMapHorizontalOuter: { inputMaxValue: 0, outputScale: 8 },
      rangeMapVerticalUp: { inputMaxValue: 45 },
    }
    Object.assign(vrm.expressions.preset, {
      lookLeft: { morphTargetBinds: [{ node: node('Eyes'), index: 1, weight: 0.25 }] },
      lookUp: { morphTargetBinds: [{ node: node('Eyes'), index: 0, weight: 0.25 }], overrideMouth: 'blend' },
    })

    const extended = (shape: Gltf) => ({ VRMC_springBone_extended_collider: { specVersion: '1.0', shape } })
    const limit = (l: Gltf, specVersion = '1.0') => ({ VRMC_springBone_limit: { specVersion, limit: l } })
    json.extensions.VRMC_springBone = {
      specVersion: '1.0',
      colliders: [
        { node: node('head'), shape: { sphere: { offset: [0.02, 0.4, 0], radius: 0.06 } } },
        { node: node('chest'), shape: { capsule: { offset: [0.1, 0, 0], radius: 0.12, tail: [0.16, 0.2, 0.02] } } },
        { node: node('hips'), shape: { sphere: { radius: 9 } }, extensions: extended({ plane: { offset: [0, -0.1, 0], normal: [0, 0.8, -0.6] } }) },
        { node: node('head'), shape: { sphere: {} }, extensions: extended({ sphere: { offset: [0.14, 0, 0], radius: 0.3, inside: true } }) },
        { node: node('head'), shape: { sphere: {} }, extensions: extended({ capsule: { offset: [0.14, 0.1, 0], tail: [0.14, -0.4, 0], radius: 0.06, inside: true } }) },
        // One of a version it doesn't know: its plain shape. One with no shape, and one on no node.
        { node: node('tail1'), shape: { sphere: { offset: [0, 0, 0.1], radius: 0.05 } }, extensions: { VRMC_springBone_extended_collider: { specVersion: '2.0', shape: {} } } },
        { node: node('head'), shape: {} },
        { node: 999, shape: { sphere: { radius: 1 } } },
      ],
      colliderGroups: [{ name: 'Head', colliders: [0, 6, 7] }, { name: 'Body', colliders: [1, 2, 5] }, { colliders: [3, 4, 3] }],
      springs: [
        {
          name: 'Antenna',
          center: node('chest'),
          colliderGroups: [0],
          joints: [
            { node: node('antenna1'), ...DOWN, gravityDir: [1, 0, 0.2], extensions: limit({ cone: { angle: 0.5 } }) },
            { node: node('antenna2'), ...DOWN, gravityDir: [1, 0, 0.2], extensions: limit({ hinge: { angle: 0.4, rotation: [0, 0.6, 0, 0.8] } }, '1.0-draft') },
            { node: node('antennaTip') },
          ],
        },
        {
          name: 'Tail',
          colliderGroups: [1, 9],
          joints: [{ node: node('tail1'), ...DOWN }, { node: node('tail2'), ...DOWN, extensions: limit({ spherical: { pitch: 0.3, yaw: 0.2 } }) }, { node: node('tailTip') }],
        },
        {
          name: 'Braid',
          center: node('tail1'),
          colliderGroups: [2, 1],
          joints: [
            { node: node('braid1'), hitRadius: 0.01 },
            { node: node('braid2'), ...DOWN, gravityDir: [1, 0, 0], extensions: limit({ hinge: {} }, '3.0') },
            { node: node('braid3'), ...DOWN, gravityDir: [-1, 0, 0.5], extensions: limit({ cone: {} }) },
            { node: node('braidTip') },
          ],
        },
        { name: 'Nothing' },
      ],
    }

    const follow = (name: string, constraint: Gltf, specVersion = '1.0') => {
      nodes[node(name)].extensions = { VRMC_node_constraint: { specVersion, constraint } }
    }
    follow('spine', { aim: { source: node('tailTip'), aimAxis: 'NegativeZ', weight: 0.3 } })
    follow('leftUpperArm', { rotation: { source: node('tail2'), weight: 0.6 } })
    follow('leftTwist', { roll: { source: node('leftUpperArm'), rollAxis: 'Y' } }, '1.0-beta')
    follow('rightUpperArm', { roll: { source: node('tail1'), weight: 0.5 } })
    follow('rightLowerArm', { aim: { source: node('antennaTip') } })
    follow('rightHand', { rotation: { source: node('tail1') } }, '9')
    edit?.(json, node)
  })
}
