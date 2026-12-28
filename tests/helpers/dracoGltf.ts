/**
 * A glTF whose meshes are packed with Draco (`KHR_draco_mesh_compression`), written by hand: nothing
 * LATCH has writes Draco. It's the format's plainest form (sequential, its values as they are), which
 * a decoder reads through the same calls as any other.
 */

/** `draco::GeometryAttribute::Type`. */
const KINDS = { POSITION: 0, NORMAL: 1, COLOR: 2, TEX_COORD: 3, GENERIC: 4 } as const

type Values = Float32Array | Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array

export interface DracoAttribute {
  kind: keyof typeof KINDS
  /** What the glTF's extension calls it by. */
  id: number
  size: number
  values: Values
}

/** `draco::DataType`, and glTF's `componentType`. */
const typeOf = (v: Values): [draco: number, gltf: number] =>
  v instanceof Float32Array ? [9, 5126]
    : v instanceof Uint32Array ? [6, 5125]
      : v instanceof Uint16Array ? [4, 5123]
        : v instanceof Int16Array ? [3, 5122]
          : v instanceof Uint8Array ? [2, 5121]
            : [1, 5120]

const varint = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...varint(n >>> 7)])
const bytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)

/** A mesh (or, with no `indices`, a cloud of points) as a Draco file. */
export function draco(attributes: DracoAttribute[], indices?: number[]): Uint8Array {
  const points = attributes[0].values.length / attributes[0].size
  const out = [...new TextEncoder().encode('DRACO'), 2, 2, indices ? 1 : 0, 0, 0, 0]
  if (indices) {
    // Its triangles as they are, a byte an index: 1 is "not compressed".
    if (points >= 256) throw new Error('more points than an index of a byte reaches')
    out.push(...varint(indices.length / 3), ...varint(points), 1, ...indices)
  } else {
    out.push(...bytes(new Uint32Array([points])))
  }
  out.push(1, ...varint(attributes.length))
  for (const a of attributes) out.push(KINDS[a.kind], typeOf(a.values)[0], a.size, 0, ...varint(a.id))
  out.push(...attributes.map(() => 0))
  for (const a of attributes) out.push(...bytes(a.values))
  return Uint8Array.from(out)
}

const f32 = (...v: number[]) => new Float32Array(v)
const u8 = (...v: number[]) => new Uint8Array(v)

const SQUARE = f32(-1, -1, 0, 1, -1, 0.25, 1, 1, 0, -1, 1, -0.5)
const SQUARE_INDEX = [0, 1, 2, 0, 2, 3]

export interface DracoGltf {
  /** Changes the first mesh's packed bytes, to break them. */
  spoil?: (packed: Uint8Array) => Uint8Array
  /** Changes the file's JSON. */
  edit?: (json: Record<string, unknown>) => void
}

/**
 * The `.gltf`'s text, its buffer written into it. "Card" has most of what a mesh can: normals, texture
 * coordinates and bytes of colour packed, a second set of texture coordinates and a morph target that
 * aren't. "Tinted" has colours of three bytes (a row of four in three) and is drawn twice from one
 * packed mesh. "Skinned" bends by a joint, its weights not adding up to 1.
 */
export function dracoGltf({ spoil, edit }: DracoGltf = {}): string {
  const card = draco([
    { kind: 'POSITION', id: 0, size: 3, values: SQUARE },
    { kind: 'NORMAL', id: 1, size: 3, values: f32(0, 0, 1, 0, 0.6, 0.8, 0, 0, 1, 0.6, 0, 0.8) },
    { kind: 'TEX_COORD', id: 2, size: 2, values: f32(0, 0, 1, 0, 1, 1, 0, 1) },
    { kind: 'COLOR', id: 300, size: 4, values: u8(255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 10, 20, 30, 40) },
  ], SQUARE_INDEX)
  const parts = [
    spoil?.(card) ?? card,
    draco([
      { kind: 'POSITION', id: 5, size: 3, values: f32(0, 0, 0, 1, 0, 0, 0, 1, 0) },
      { kind: 'COLOR', id: 6, size: 3, values: u8(255, 128, 0, 0, 64, 255, 32, 16, 8) },
    ], [0, 1, 2]),
    draco([
      { kind: 'POSITION', id: 0, size: 3, values: SQUARE },
      { kind: 'GENERIC', id: 1, size: 4, values: u8(0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0) },
      { kind: 'GENERIC', id: 2, size: 4, values: f32(0.5, 0.25, 0, 0, 1, 0, 0, 0, 0.75, 0.75, 0, 0, 0, 0, 0, 0) },
    ], SQUARE_INDEX),
    bytes(f32(0, 0, 0.5, 0, 0.5, 0.5, 0, 0.5)),
    bytes(f32(0, 0, 1, 0, 0, 0, 0, 0.5, 0, 0, 0, -1)),
  ]
  // Each part at a multiple of 4.
  const starts: number[] = []
  let length = 0
  for (const p of parts) {
    starts.push(length)
    length = Math.ceil((length + p.length) / 4) * 4
  }
  const own = new Uint8Array(length)
  parts.forEach((p, i) => own.set(p, starts[i]))
  // A packed attribute's accessor says what it is, and has no data of its own.
  const packed = (componentType: number, count: number, type: string, more = {}) => ({ componentType, count, type, ...more })
  const primitive = (bufferView: number, ids: Record<string, number>, attributes: Record<string, number>, indices: number, more = {}) =>
    ({ attributes, indices, extensions: { KHR_draco_mesh_compression: { bufferView, attributes: ids } }, ...more })
  const json: Record<string, unknown> = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_draco_mesh_compression'],
    extensionsRequired: ['KHR_draco_mesh_compression'],
    scenes: [{ nodes: [0, 1, 2, 3] }],
    nodes: [
      { name: 'Card', mesh: 0 },
      { name: 'Tinted', mesh: 1, translation: [2, 0, 0] },
      { name: 'Skinned', mesh: 2, skin: 0 },
      { name: 'Joint', children: [4] },
      { name: 'Tip', translation: [0, 1, 0] },
    ],
    skins: [{ joints: [3, 4] }],
    meshes: [
      {
        // The primitive's order isn't the packed mesh's: three takes the packed one's.
        primitives: [primitive(0, { COLOR_0: 300, TEXCOORD_0: 2, POSITION: 0, NORMAL: 1 }, { NORMAL: 1, POSITION: 0, TEXCOORD_0: 2, TEXCOORD_1: 4, COLOR_0: 3 }, 5, {
          targets: [{ POSITION: 6 }],
        })],
        weights: [0.5],
      },
      {
        name: 'Pair',
        primitives: [
          primitive(1, { POSITION: 5, COLOR_0: 6 }, { POSITION: 7, COLOR_0: 8 }, 9),
          primitive(1, { POSITION: 5, COLOR_0: 6 }, { POSITION: 7, COLOR_0: 8 }, 9, { material: 0 }),
        ],
      },
      { primitives: [primitive(2, { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 }, { POSITION: 0, JOINTS_0: 10, WEIGHTS_0: 11 }, 5)] },
    ],
    materials: [{ name: 'Matte', pbrMetallicRoughness: { baseColorFactor: [0.5, 1, 1, 1], metallicFactor: 0 } }],
    accessors: [
      packed(5126, 4, 'VEC3', { min: [-1, -1, -0.5], max: [1, 1, 0.25] }), packed(5126, 4, 'VEC3'), packed(5126, 4, 'VEC2'),
      packed(5121, 4, 'VEC4', { normalized: true }), { bufferView: 3, ...packed(5126, 4, 'VEC2') }, packed(5123, 6, 'SCALAR'),
      { bufferView: 4, ...packed(5126, 4, 'VEC3', { min: [0, 0, -1], max: [0, 0.5, 1] }) },
      packed(5126, 3, 'VEC3', { min: [0, 0, 0], max: [1, 1, 0] }), packed(5121, 3, 'VEC3', { normalized: true }), packed(5123, 3, 'SCALAR'),
      packed(5121, 4, 'VEC4'), packed(5126, 4, 'VEC4'),
    ],
    bufferViews: parts.map((p, i) => ({ buffer: 0, byteOffset: starts[i], byteLength: p.length })),
    buffers: [{ byteLength: own.length, uri: `data:application/octet-stream;base64,${btoa(String.fromCharCode(...own))}` }],
  }
  edit?.(json)
  return JSON.stringify(json)
}
