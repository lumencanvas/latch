#!/usr/bin/env node
/**
 * Writes public/samples/avatar-demo.vrm: "Boxy", a small original VRM 1.0 character for the Avatar
 * node's examples and checks. A blocky humanoid on a full VRM skeleton (T pose, facing +Z, feet on
 * the floor), with face morphs for happy, the five vowels and each eye's blink, a Hat part to hide, and
 * a springy antenna (VRMC_springBone). Made here rather than downloaded, so LATCH ships no
 * third-party model; its metadata says CC0. Run: node scripts/make-avatar-demo.mjs
 */
import { writeFileSync } from 'node:fs'

const chunks = []
let offset = 0
const views = []
const accessors = []
const FLOAT = 5126, USHORT = 5123
const SIZE = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }
function add(array, { type, componentType, target, minmax }) {
  const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
  const pad = (4 - (offset % 4)) % 4
  if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad }
  views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) })
  chunks.push(bytes)
  offset += bytes.length
  const size = SIZE[type]
  const acc = { bufferView: views.length - 1, componentType, count: array.length / size, type }
  if (minmax) {
    acc.min = []; acc.max = []
    for (let c = 0; c < size; c++) {
      let lo = Infinity, hi = -Infinity
      for (let i = c; i < array.length; i += size) { lo = Math.min(lo, array[i]); hi = Math.max(hi, array[i]) }
      acc.min.push(lo); acc.max.push(hi)
    }
  }
  accessors.push(acc)
  return accessors.length - 1
}

// The skeleton, in metres, bind pose = T pose. [VRM bone name, parent, world position]
const BONES = [
  ['hips', null, [0, 0.92, 0]],
  ['spine', 'hips', [0, 1.02, 0]],
  ['chest', 'spine', [0, 1.17, 0]],
  ['neck', 'chest', [0, 1.38, 0]],
  ['head', 'neck', [0, 1.46, 0]],
  ['leftUpperArm', 'chest', [0.2, 1.36, 0]],
  ['leftLowerArm', 'leftUpperArm', [0.46, 1.36, 0]],
  ['leftHand', 'leftLowerArm', [0.7, 1.36, 0]],
  ['rightUpperArm', 'chest', [-0.2, 1.36, 0]],
  ['rightLowerArm', 'rightUpperArm', [-0.46, 1.36, 0]],
  ['rightHand', 'rightLowerArm', [-0.7, 1.36, 0]],
  ['leftUpperLeg', 'hips', [0.1, 0.88, 0]],
  ['leftLowerLeg', 'leftUpperLeg', [0.1, 0.48, 0]],
  ['leftFoot', 'leftLowerLeg', [0.1, 0.08, 0]],
  ['rightUpperLeg', 'hips', [-0.1, 0.88, 0]],
  ['rightLowerLeg', 'rightUpperLeg', [-0.1, 0.48, 0]],
  ['rightFoot', 'rightLowerLeg', [-0.1, 0.08, 0]],
  ['antenna1', 'head', [0, 1.73, 0]],
  ['antenna2', 'antenna1', [0, 1.84, 0]],
  ['antennaTip', 'antenna2', [0, 1.95, 0]],
]
const boneIndex = Object.fromEntries(BONES.map(([n], i) => [n, i]))
const HUMAN = BONES.filter(([n]) => !n.startsWith('antenna')).map(([n]) => n)

// Parts: [material, bone, centre, size, morph] — boxes, each moving with one bone.
const L = (x) => x, R = (x) => -x
const PARTS = [
  ['Body', 'hips', [0, 0.95, 0], [0.3, 0.14, 0.18]],
  ['Body', 'spine', [0, 1.09, 0], [0.28, 0.14, 0.17]],
  ['Body', 'chest', [0, 1.27, 0], [0.34, 0.22, 0.2]],
  ['Body', 'neck', [0, 1.42, 0], [0.08, 0.08, 0.08]],
  ...[L, R].flatMap((s) => {
    const side = s === L ? 'left' : 'right'
    return [
      ['Body', `${side}UpperArm`, [s(0.33), 1.36, 0], [0.24, 0.08, 0.08]],
      ['Body', `${side}LowerArm`, [s(0.58), 1.36, 0], [0.22, 0.07, 0.07]],
      ['Skin', `${side}Hand`, [s(0.76), 1.36, 0], [0.1, 0.06, 0.08]],
      ['Body', `${side}UpperLeg`, [s(0.1), 0.68, 0], [0.1, 0.38, 0.1]],
      ['Body', `${side}LowerLeg`, [s(0.1), 0.28, 0], [0.09, 0.38, 0.09]],
      ['Shoes', `${side}Foot`, [s(0.1), 0.03, 0.04], [0.1, 0.06, 0.2]],
    ]
  }),
  ['Skin', 'head', [0, 1.58, 0], [0.26, 0.24, 0.24]],
  ['Eyes', 'head', [0.06, 1.61, 0.121], [0.05, 0.05, 0.01], 'blink'],
  ['Eyes', 'head', [-0.06, 1.61, 0.121], [0.05, 0.05, 0.01], 'blink'],
  ['Mouth', 'head', [0, 1.52, 0.121], [0.09, 0.02, 0.01], 'mouth'],
  ['Hat', 'head', [0, 1.715, 0], [0.3, 0.035, 0.28]],
  ['Antenna', 'antenna1', [0, 1.79, 0], [0.02, 0.11, 0.02]],
  ['Antenna', 'antenna2', [0, 1.89, 0], [0.02, 0.1, 0.02]],
  ['Antenna', 'antenna2', [0, 1.955, 0], [0.05, 0.05, 0.05]],
]
const MATERIALS = { Body: [0.16, 0.62, 0.6], Skin: [0.98, 0.84, 0.7], Shoes: [0.2, 0.2, 0.24], Eyes: [0.08, 0.08, 0.1], Mouth: [0.75, 0.25, 0.3], Hat: [0.95, 0.42, 0.2], Antenna: [0.95, 0.8, 0.2] }
const MATERIAL_NAMES = Object.keys(MATERIALS)
// Morph targets of the face meshes, in order: the mouth open, smiling, round and wide; the eyes
// closing together and one at a time (its left eye is at +X).
const TARGETS = { Mouth: ['A', 'Smile', 'O', 'E'], Eyes: ['Blink', 'BlinkL', 'BlinkR'] }

const FACES = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]
function box(centre, size) {
  const pos = [], nrm = [], idx = []
  for (const [nx, ny, nz] of FACES) {
    const u = Math.abs(ny) === 1 ? [1, 0, 0] : [0, 1, 0]
    const v = [ny * u[2] - nz * u[1], nz * u[0] - nx * u[2], nx * u[1] - ny * u[0]]
    const base = pos.length / 3
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [nx + a * u[0] + b * v[0], ny + a * u[1] + b * v[1], nz + a * u[2] + b * v[2]]
      pos.push(centre[0] + (p[0] * size[0]) / 2, centre[1] + (p[1] * size[1]) / 2, centre[2] + (p[2] * size[2]) / 2)
      nrm.push(nx, ny, nz)
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  return { pos, nrm, idx }
}

// One mesh per part, named like it (as VRM files have Body, Face, Hair…), so the wardrobe sees the parts.
const meshes = MATERIAL_NAMES.map((mat, m) => {
  const pos = [], nrm = [], idx = [], joints = [], weights = []
  const names = TARGETS[mat] ?? []
  const deltas = names.map(() => [])
  for (const [pm, bone, centre, size, morph] of PARTS) {
    if (pm !== mat) continue
    const b = box(centre, size)
    const base = pos.length / 3
    pos.push(...b.pos); nrm.push(...b.nrm); idx.push(...b.idx.map((i) => i + base))
    for (let i = 0; i < b.pos.length / 3; i++) {
      joints.push(boneIndex[bone], 0, 0, 0)
      weights.push(1, 0, 0, 0)
      const y = b.pos[i * 3 + 1] - centre[1]
      const x = b.pos[i * 3] - centre[0]
      // Mouth: A opens downwards; Smile is wider with the corners up; O is narrow and open; E wide
      // and flat. Eyes: each closes to a line, together (Blink) or alone (BlinkL, BlinkR).
      if (morph === 'mouth') {
        deltas[0].push(0, y < 0 ? -0.035 : 0, 0)
        deltas[1].push(Math.sign(x) * 0.02, 0.008, 0)
        deltas[2].push(-Math.sign(x) * 0.025, y < 0 ? -0.02 : 0.006, 0)
        deltas[3].push(Math.sign(x) * 0.03, y < 0 ? 0.004 : -0.004, 0)
      }
      if (morph === 'blink') {
        const close = -y * 0.85
        deltas[0].push(0, close, 0)
        deltas[1].push(0, centre[0] > 0 ? close : 0, 0)
        deltas[2].push(0, centre[0] < 0 ? close : 0, 0)
      }
    }
  }
  const primitive = {
    attributes: {
      POSITION: add(new Float32Array(pos), { type: 'VEC3', componentType: FLOAT, target: 34962, minmax: true }),
      NORMAL: add(new Float32Array(nrm), { type: 'VEC3', componentType: FLOAT, target: 34962 }),
      JOINTS_0: add(new Uint16Array(joints), { type: 'VEC4', componentType: USHORT, target: 34962 }),
      WEIGHTS_0: add(new Float32Array(weights), { type: 'VEC4', componentType: FLOAT, target: 34962 }),
    },
    indices: add(new Uint16Array(idx), { type: 'SCALAR', componentType: USHORT, target: 34963 }),
    material: m,
    ...(names.length ? { targets: deltas.map((d) => ({ POSITION: add(new Float32Array(d), { type: 'VEC3', componentType: FLOAT, target: 34962, minmax: true }) })) } : {}),
  }
  return { name: mat, primitives: [primitive], ...(names.length ? { weights: names.map(() => 0), extras: { targetNames: names } } : {}) }
})

// Joint nodes carry local translations; the inverse bind matrices undo each joint's world position.
const nodes = BONES.map(([name, parent, world]) => {
  const p = parent ? BONES[boneIndex[parent]][2] : [0, 0, 0]
  return { name, translation: world.map((c, i) => +(c - p[i]).toFixed(4)) }
})
BONES.forEach(([, parent], i) => {
  if (!parent) return
  const n = nodes[boneIndex[parent]]
  ;(n.children ??= []).push(i)
})
const ibm = new Float32Array(BONES.flatMap(([, , [x, y, z]]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1]))
const IBM = add(ibm, { type: 'MAT4', componentType: FLOAT })
const meshNode = {}
MATERIAL_NAMES.forEach((name, i) => { meshNode[name] = nodes.length; nodes.push({ name, mesh: i, skin: 0 }) })
const ROOT = nodes.length
nodes.push({ name: 'Boxy', children: [boneIndex.hips, ...Object.values(meshNode)] })

const bind = (...binds) => ({ morphTargetBinds: binds.map(([mesh, index, weight = 1]) => ({ node: meshNode[mesh], index, weight })), isBinary: false })
const spring = { hitRadius: 0.02, stiffness: 0.5, gravityPower: 0.05, gravityDir: [0, -1, 0], dragForce: 0.25 }
const json = {
  asset: { version: '2.0', generator: 'LATCH scripts/make-avatar-demo.mjs' },
  extensionsUsed: ['VRMC_vrm', 'VRMC_springBone'],
  scene: 0,
  scenes: [{ name: 'Boxy', nodes: [ROOT] }],
  nodes,
  meshes,
  skins: [{ name: 'Boxy', joints: BONES.map((_, i) => i), inverseBindMatrices: IBM, skeleton: boneIndex.hips }],
  materials: MATERIAL_NAMES.map((name) => ({ name, pbrMetallicRoughness: { baseColorFactor: [...MATERIALS[name], 1], metallicFactor: 0, roughnessFactor: 0.75 } })),
  extensions: {
    VRMC_vrm: {
      specVersion: '1.0',
      meta: {
        name: 'Boxy',
        version: '1',
        authors: ['LATCH'],
        copyrightInformation: 'Made for LATCH; dedicated to the public domain (CC0 1.0)',
        licenseUrl: 'https://vrm.dev/licenses/1.0/',
        avatarPermission: 'everyone',
        allowExcessivelyViolentUsage: false,
        allowExcessivelySexualUsage: false,
        commercialUsage: 'corporation',
        allowPoliticalOrReligiousUsage: true,
        allowAntisocialOrHateUsage: false,
        creditNotation: 'unnecessary',
        allowRedistribution: true,
        modification: 'allowModificationRedistribution',
        otherLicenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
      },
      humanoid: { humanBones: Object.fromEntries(HUMAN.map((n) => [n, { node: boneIndex[n] }])) },
      expressions: {
        preset: {
          happy: bind(['Mouth', 1]),
          aa: bind(['Mouth', 0]),
          ih: bind(['Mouth', 3, 0.6], ['Mouth', 0, 0.25]),
          ou: bind(['Mouth', 2]),
          ee: bind(['Mouth', 3]),
          oh: bind(['Mouth', 2, 0.6], ['Mouth', 0, 0.5]),
          blink: bind(['Eyes', 0]),
          blinkLeft: bind(['Eyes', 1]),
          blinkRight: bind(['Eyes', 2]),
        },
      },
    },
    VRMC_springBone: {
      specVersion: '1.0',
      springs: [{ name: 'Antenna', joints: [{ node: boneIndex.antenna1, ...spring }, { node: boneIndex.antenna2, ...spring }, { node: boneIndex.antennaTip, ...spring }] }],
    },
  },
}

const bin = Buffer.concat(chunks)
json.buffers = [{ byteLength: bin.length }]
json.bufferViews = views
json.accessors = accessors
const pad4 = (b, fill) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]) : b)
const jsonChunk = pad4(Buffer.from(JSON.stringify(json)), 0x20)
const binChunk = pad4(bin, 0)
const header = Buffer.alloc(12)
header.writeUInt32LE(0x46546c67, 0) // glTF
header.writeUInt32LE(2, 4)
header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8)
const chunkHead = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b }
const glb = Buffer.concat([header, chunkHead(jsonChunk.length, 0x4e4f534a), jsonChunk, chunkHead(binChunk.length, 0x004e4942), binChunk])
writeFileSync(new URL('../public/samples/avatar-demo.vrm', import.meta.url), glb)
console.log(`public/samples/avatar-demo.vrm: ${glb.length} bytes`)
