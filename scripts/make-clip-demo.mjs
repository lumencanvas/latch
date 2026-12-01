#!/usr/bin/env node
/**
 * Writes public/samples/clip-demo.gltf: a small original animated model for the Clip Player example
 * (two boxes, Body and Hat, with clips Bounce, Spin and Nod). Made here rather than downloaded, so
 * LATCH ships no third-party model. Run: node scripts/make-clip-demo.mjs
 */
import { writeFileSync } from 'node:fs'

const chunks = []
let offset = 0
const views = []
const accessors = []
function add(array, { type, componentType, target, minmax }) {
  const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
  const pad = (4 - (offset % 4)) % 4
  if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad }
  views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) })
  chunks.push(bytes)
  offset += bytes.length
  const size = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type]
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
const FLOAT = 5126, USHORT = 5123

// A unit box: 6 faces × 4 corners, outward normals.
const pos = [], nrm = [], idx = []
const faces = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]
for (const [nx, ny, nz] of faces) {
  const u = Math.abs(ny) === 1 ? [1, 0, 0] : [0, 1, 0]
  const v = [ny * u[2] - nz * u[1], nz * u[0] - nx * u[2], nx * u[1] - ny * u[0]]
  const base = pos.length / 3
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    pos.push((nx + a * u[0] + b * v[0]) / 2, (ny + a * u[1] + b * v[1]) / 2, (nz + a * u[2] + b * v[2]) / 2)
    nrm.push(nx, ny, nz)
  }
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
}
const POS = add(new Float32Array(pos), { type: 'VEC3', componentType: FLOAT, target: 34962, minmax: true })
const NRM = add(new Float32Array(nrm), { type: 'VEC3', componentType: FLOAT, target: 34962 })
const IDX = add(new Uint16Array(idx), { type: 'SCALAR', componentType: USHORT, target: 34963 })

const q = (axis, deg) => {
  const h = (deg * Math.PI) / 360
  const s = Math.sin(h)
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(h)]
}
function channel(node, path, times, values, type) {
  const input = add(new Float32Array(times), { type: 'SCALAR', componentType: FLOAT, minmax: true })
  const output = add(new Float32Array(values.flat()), { type, componentType: FLOAT })
  return { node, path, input, output }
}
function clip(name, chans) {
  return { name, samplers: chans.map((c) => ({ input: c.input, output: c.output, interpolation: 'LINEAR' })), channels: chans.map((c, i) => ({ sampler: i, target: { node: c.node, path: c.path } })) }
}
const BODY = 0, HAT = 1
const animations = [
  clip('Bounce', [
    channel(BODY, 'translation', [0, 0.2, 0.4, 0.6, 0.8], [[0, 0.5, 0], [0, 0.45, 0], [0, 1.3, 0], [0, 0.55, 0], [0, 0.5, 0]], 'VEC3'),
    channel(BODY, 'scale', [0, 0.2, 0.4, 0.6, 0.8], [[1, 1, 1], [1.2, 0.8, 1.2], [0.9, 1.1, 0.9], [1.15, 0.85, 1.15], [1, 1, 1]], 'VEC3'),
  ]),
  clip('Spin', [channel(BODY, 'rotation', [0, 0.5, 1, 1.5, 2], [0, 90, 180, 270, 360].map((d) => q([0, 1, 0], d)), 'VEC4')]),
  clip('Nod', [channel(HAT, 'rotation', [0, 0.3, 0.6, 0.9, 1.2], [0, 25, 0, -25, 0].map((d) => q([1, 0, 0], d)), 'VEC4')]),
]

const buffer = Buffer.concat(chunks)
const gltf = {
  asset: { version: '2.0', generator: 'LATCH scripts/make-clip-demo.mjs' },
  scene: 0,
  scenes: [{ name: 'Clip demo', nodes: [BODY] }],
  nodes: [
    { name: 'Body', mesh: 0, translation: [0, 0.5, 0], children: [HAT] },
    { name: 'Hat', mesh: 1, translation: [0, 0.7, 0], scale: [0.6, 0.4, 0.6] },
  ],
  meshes: [
    { name: 'Body', primitives: [{ attributes: { POSITION: POS, NORMAL: NRM }, indices: IDX, material: 0 }] },
    { name: 'Hat', primitives: [{ attributes: { POSITION: POS, NORMAL: NRM }, indices: IDX, material: 1 }] },
  ],
  materials: [
    { name: 'Coral', pbrMetallicRoughness: { baseColorFactor: [1, 0.42, 0.33, 1], metallicFactor: 0, roughnessFactor: 0.55 } },
    { name: 'Teal', pbrMetallicRoughness: { baseColorFactor: [0.2, 0.75, 0.7, 1], metallicFactor: 0, roughnessFactor: 0.5 } },
  ],
  animations,
  accessors,
  bufferViews: views,
  buffers: [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString('base64')}` }],
}
writeFileSync(new URL('../public/samples/clip-demo.gltf', import.meta.url), JSON.stringify(gltf))
console.log(`clip-demo.gltf: ${animations.map((a) => a.name).join(', ')}; ${buffer.length} bytes of data`)
