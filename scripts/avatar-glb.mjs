/**
 * "Boxy", the small original character LATCH ships (scripts/make-avatar-demo.mjs writes the VRM to
 * public/samples/avatar-demo.vrm). The same body as a plain Mixamo-style GLB, for tests of rigs that
 * aren't VRM: each bone's +Y along its limb, a roll on the spine chain, centimetres under an Armature
 * scaled 0.01, mixamorig:* names, no VRM extension. Pure: returns the GLB bytes.
 */

const qAxis = (ax, deg) => { const h = (deg * Math.PI) / 360, s = Math.sin(h); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(h)] }
const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]
const qConj = (q) => [-q[0], -q[1], -q[2], q[3]]
const qRot = (q, v) => qMul(qMul(q, [v[0], v[1], v[2], 0]), qConj(q)).slice(0, 3)
/** Inverse of translate(p) · rotate(q) · scale(s), column-major. */
function inverseRigid(q, p, invScale) {
  const [x, y, z, w] = q
  const R = [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ]
  const A = [0, 1, 2].map((r) => [0, 1, 2].map((c) => invScale * R[c][r])) // (1/s) Rᵀ
  const t = [0, 1, 2].map((r) => -(A[r][0] * p[0] + A[r][1] * p[1] + A[r][2] * p[2]))
  return [A[0][0], A[1][0], A[2][0], 0, A[0][1], A[1][1], A[2][1], 0, A[0][2], A[1][2], A[2][2], 0, t[0], t[1], t[2], 1]
}
const MIXAMO = {
  hips: 'Hips', spine: 'Spine', chest: 'Spine1', neck: 'Neck', head: 'Head',
  leftUpperArm: 'LeftArm', leftLowerArm: 'LeftForeArm', leftHand: 'LeftHand',
  rightUpperArm: 'RightArm', rightLowerArm: 'RightForeArm', rightHand: 'RightHand',
  leftUpperLeg: 'LeftUpLeg', leftLowerLeg: 'LeftLeg', leftFoot: 'LeftFoot',
  rightUpperLeg: 'RightUpLeg', rightLowerLeg: 'RightLeg', rightFoot: 'RightFoot',
  antenna1: 'Antenna1', antenna2: 'Antenna2', antennaTip: 'AntennaTip',
}

/** @param {{ variant?: 'vrm' | 'vrm0' | 'mixamo', clips?: boolean }} [opts] */
export function buildBoxy({ variant = 'vrm', clips = false } = {}) {
  const mixamo = variant === 'mixamo'
  // VRM 0.x models face −Z in the file (their left at −X): the same body turned 180° about Y.
  const vrm0 = variant === 'vrm0'
  const turn = (arr) => (vrm0 ? arr.map((v, i) => (i % 3 === 1 ? v : -v)) : arr)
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
  const TARGETS = { Mouth: ['A', 'Smile', 'O', 'E'], Eyes: mixamo ? ['Blink', 'Blink_L', 'Blink_R'] : ['Blink', 'BlinkL', 'BlinkR'] }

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
        POSITION: add(new Float32Array(turn(pos)), { type: 'VEC3', componentType: FLOAT, target: 34962, minmax: true }),
        NORMAL: add(new Float32Array(turn(nrm)), { type: 'VEC3', componentType: FLOAT, target: 34962 }),
        JOINTS_0: add(new Uint16Array(joints), { type: 'VEC4', componentType: USHORT, target: 34962 }),
        WEIGHTS_0: add(new Float32Array(weights), { type: 'VEC4', componentType: FLOAT, target: 34962 }),
      },
      indices: add(new Uint16Array(idx), { type: 'SCALAR', componentType: USHORT, target: 34963 }),
      material: m,
      ...(names.length ? { targets: deltas.map((d) => ({ POSITION: add(new Float32Array(turn(d)), { type: 'VEC3', componentType: FLOAT, target: 34962, minmax: true }) })) } : {}),
    }
    return { name: mat, primitives: [primitive], ...(names.length ? { weights: names.map(() => 0), extras: { targetNames: names } } : {}) }
  })

  // Joint nodes carry local transforms; the inverse bind matrices undo each joint's world transform.
  // VRM: bones aligned with the body (identity rotations), metres. Mixamo-style: each bone's +Y runs
  // along its limb, in centimetres under an Armature scaled 0.01, named mixamorig:*.
  const worldRot = (n) => (!mixamo ? [0, 0, 0, 1]
    : /^left(Upper|Lower)Arm$|^leftHand$/.test(n) ? qAxis([0, 0, 1], -90)
    : /^right(Upper|Lower)Arm$|^rightHand$/.test(n) ? qAxis([0, 0, 1], 90)
    : /(Upper|Lower)Leg$/.test(n) ? qAxis([0, 0, 1], 180)
    : /Foot$/.test(n) ? qAxis([1, 0, 0], 90)
    // A roll about the spine, as exported rigs often have: these bones' X isn't the body's sideways axis.
    : /^(spine|chest|neck|head)$/.test(n) ? qAxis([0, 1, 0], 90)
    : [0, 0, 0, 1])
  const unit = mixamo ? 100 : 1
  const nodes = BONES.map(([name, parent, world]) => {
    const p = parent ? BONES[boneIndex[parent]][2] : [0, 0, 0]
    const pq = parent ? worldRot(parent) : [0, 0, 0, 1]
    const t = qRot(qConj(pq), world.map((c, i) => c - p[i])).map((c) => +(c * unit).toFixed(4))
    const r = qMul(qConj(pq), worldRot(name))
    const node = { name: mixamo ? `mixamorig:${MIXAMO[name]}` : name, translation: turn(t) }
    if (r[3] < 0.999999) node.rotation = r.map((c) => +c.toFixed(7))
    return node
  })
  BONES.forEach(([, parent], i) => {
    if (!parent) return
    const n = nodes[boneIndex[parent]]
    ;(n.children ??= []).push(i)
  })
  const ibm = new Float32Array(BONES.flatMap(([name, , p]) => inverseRigid(worldRot(name), turn(p), unit)))
  const IBM = add(ibm, { type: 'MAT4', componentType: FLOAT })
  const meshNode = {}
  MATERIAL_NAMES.forEach((name, i) => { meshNode[name] = nodes.length; nodes.push({ name, mesh: i, skin: 0 }) })
  let skeletonRoot = boneIndex.hips
  if (mixamo) {
    skeletonRoot = nodes.length
    nodes.push({ name: 'Armature', scale: [0.01, 0.01, 0.01], children: [boneIndex.hips] })
  }
  const ROOT = nodes.length
  nodes.push({ name: 'Boxy', children: [skeletonRoot, ...Object.values(meshNode)] })

  // Clips (tests of an avatar's own animations): world-space turns of the arms, keyed on the raw bones.
  const animations = []
  if (clips) {
    const key = (name, deltas) => {
      const parent = BONES[boneIndex[name]][1]
      const pq = worldRot(parent)
      const times = [0, 0.5, 1]
      const input = add(new Float32Array(times), { type: 'SCALAR', componentType: FLOAT, minmax: true })
      const output = add(new Float32Array(times.flatMap((t) => qMul(qConj(pq), qMul(deltas(t), worldRot(name))))), { type: 'VEC4', componentType: FLOAT })
      return { input, output, node: boneIndex[name] }
    }
    const clip = (clipName, tracks) => {
      const samplers = []
      const channels = []
      for (const [bone, deltas] of tracks) {
        const k = key(bone, deltas)
        samplers.push({ input: k.input, output: k.output, interpolation: 'LINEAR' })
        channels.push({ sampler: samplers.length - 1, target: { node: k.node, path: 'rotation' } })
      }
      animations.push({ name: clipName, samplers, channels })
    }
    // Raise: the right arm (along −X) turns about Z by −90° to point up. Hands down: both arms down.
    clip('Raise', [['rightUpperArm', (t) => qAxis([0, 0, 1], -90 * t)]])
    clip('Hands down', [['rightUpperArm', (t) => qAxis([0, 0, 1], 75 * t)], ['leftUpperArm', (t) => qAxis([0, 0, 1], -75 * t)]])
  }

  const bind = (...binds) => ({ morphTargetBinds: binds.map(([mesh, index, weight = 1]) => ({ node: meshNode[mesh], index, weight })), isBinary: false })
  const spring = { hitRadius: 0.02, stiffness: 0.5, gravityPower: 0.05, gravityDir: [0, -1, 0], dragForce: 0.25 }
  const json = {
    asset: { version: '2.0', generator: 'LATCH scripts/make-avatar-demo.mjs' },
    ...(mixamo ? {} : { extensionsUsed: vrm0 ? ['VRM'] : ['VRMC_vrm', 'VRMC_springBone'] }),
    scene: 0,
    scenes: [{ name: 'Boxy', nodes: [ROOT] }],
    nodes,
    meshes,
    skins: [{ name: 'Boxy', joints: BONES.map((_, i) => i), inverseBindMatrices: IBM, skeleton: boneIndex.hips }],
    ...(animations.length ? { animations } : {}),
    materials: MATERIAL_NAMES.map((name) => ({ name, pbrMetallicRoughness: { baseColorFactor: [...MATERIALS[name], 1], metallicFactor: 0, roughnessFactor: 0.75 } })),
    extensions: mixamo ? undefined : vrm0 ? {
      VRM: {
        exporterVersion: 'LATCH scripts/avatar-glb.mjs',
        specVersion: '0.0',
        meta: {
          title: 'Boxy', version: '1', author: 'LATCH', contactInformation: '', reference: '',
          allowedUserName: 'Everyone', violentUssageName: 'Disallow', sexualUssageName: 'Disallow',
          commercialUssageName: 'Allow', otherPermissionUrl: '', licenseName: 'CC0', otherLicenseUrl: '',
        },
        humanoid: { humanBones: HUMAN.map((bone) => ({ bone, node: boneIndex[bone], useDefaultValues: true })) },
        blendShapeMaster: {
          blendShapeGroups: [
            ['Joy', 'joy', [['Mouth', 1]]], ['A', 'a', [['Mouth', 0]]], ['U', 'u', [['Mouth', 2]]], ['E', 'e', [['Mouth', 3]]],
            ['Blink', 'blink', [['Eyes', 0]]], ['Blink_L', 'blink_l', [['Eyes', 1]]], ['Blink_R', 'blink_r', [['Eyes', 2]]],
          ].map(([name, presetName, binds]) => ({ name, presetName, binds: binds.map(([mesh, index]) => ({ mesh: MATERIAL_NAMES.indexOf(mesh), index, weight: 100 })), materialValues: [] })),
        },
        firstPerson: { firstPersonBone: boneIndex.head, firstPersonBoneOffset: { x: 0, y: 0.06, z: 0 }, meshAnnotations: [], lookAtTypeName: 'Bone' },
        secondaryAnimation: { boneGroups: [], colliderGroups: [] },
        materialProperties: [],
      },
    } : {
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
  return glb
}
