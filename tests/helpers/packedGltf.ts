/** A glTF whose buffers are packed with meshopt, as gltfpack writes them: every mode and filter. */
import { MeshoptEncoder } from 'meshoptimizer/encoder'

await MeshoptEncoder.ready

const SIDE = 9
const EXTENSION = 'EXT_meshopt_compression'

interface View {
  data: Uint8Array
  count: number
  stride: number
  mode: 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES'
  filter?: 'OCTAHEDRAL' | 'QUATERNION' | 'EXPONENTIAL' | 'COLOR'
}

export interface PackedGltf {
  /** The extension's name (glTF's own one is `KHR_meshopt_compression`). */
  extension?: string
  /** Changes a packed view's bytes, to break them. */
  spoil?: (packed: Uint8Array, view: number) => void
}

/** The `.gltf`'s text, its buffer written into it. */
export function packedGltf({ extension = EXTENSION, spoil }: PackedGltf = {}): string {
  const n = SIDE * SIDE
  const grid = Array.from({ length: n }, (_, i) => [(i % SIDE) / (SIDE - 1), Math.floor(i / SIDE) / (SIDE - 1)])
  const triangles: number[] = []
  for (let y = 0; y + 1 < SIDE; y++) for (let x = 0; x + 1 < SIDE; x++) {
    const a = y * SIDE + x
    triangles.push(a, a + 1, a + SIDE, a + SIDE, a + 1, a + SIDE + 1)
  }
  const outline = Array.from({ length: SIDE }, (_, i) => i).flatMap((i) => [i, n - 1 - i])
  const bytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
  const positions = new Float32Array(grid.flatMap(([u, v]) => [u * 2 - 1, v * 2 - 1, Math.sin(u * 5) * Math.cos(v * 3) * 0.4]))
  const normals = new Float32Array(grid.flatMap(([u, v]) => {
    const [x, y, z] = [Math.sin(u * 4) - 0.5, Math.cos(v * 7) * 0.8, 0.6 - u]
    const l = Math.hypot(x, y, z)
    return [x / l, y / l, z / l, 1]
  }))
  const turns = new Float32Array([0, 0.3, -0.8, 1.4, 2.9].flatMap((a) => [Math.sin(a / 2) * 0.6, Math.sin(a / 2) * 0.8, 0, Math.cos(a / 2)]))
  const colours = new Float32Array(grid.flatMap(([u, v]) => [u, v, 1 - u * v, 1]))
  const views: View[] = [
    { data: MeshoptEncoder.encodeFilterExp(positions, n, 12, 15), count: n, stride: 12, mode: 'ATTRIBUTES', filter: 'EXPONENTIAL' },
    { data: MeshoptEncoder.encodeFilterOct(normals, n, 4, 8), count: n, stride: 4, mode: 'ATTRIBUTES', filter: 'OCTAHEDRAL' },
    { data: MeshoptEncoder.encodeFilterOct(normals, n, 8, 12), count: n, stride: 8, mode: 'ATTRIBUTES', filter: 'OCTAHEDRAL' },
    { data: MeshoptEncoder.encodeFilterColor(colours, n, 4, 8), count: n, stride: 4, mode: 'ATTRIBUTES', filter: 'COLOR' },
    { data: bytes(new Uint16Array(triangles)), count: triangles.length, stride: 2, mode: 'TRIANGLES' },
    { data: bytes(new Uint32Array(triangles)), count: triangles.length, stride: 4, mode: 'TRIANGLES' },
    { data: bytes(new Uint16Array(outline)), count: outline.length, stride: 2, mode: 'INDICES' },
    { data: MeshoptEncoder.encodeFilterQuat(turns, 5, 8, 14), count: 5, stride: 8, mode: 'ATTRIBUTES', filter: 'QUATERNION' },
    { data: bytes(new Float32Array([0, 0.5, 1, 1.5, 2])), count: 5, stride: 4, mode: 'ATTRIBUTES' },
    { data: bytes(positions), count: n, stride: 12, mode: 'ATTRIBUTES' },
  ]
  const parts = views.map((v, i) => {
    const packed = MeshoptEncoder.encodeGltfBuffer(v.data, v.count, v.stride, v.mode)
    spoil?.(packed, i)
    return packed
  })
  const at = (i: number) => parts.slice(0, i).reduce((sum, p) => sum + p.length, 0)
  const own = new Uint8Array(at(parts.length))
  parts.forEach((p, i) => own.set(p, at(i)))
  const accessor = (bufferView: number, componentType: number, count: number, type: string, more = {}) => ({ bufferView, componentType, count, type, ...more })
  return JSON.stringify({
    asset: { version: '2.0' },
    extensionsUsed: [extension, 'KHR_mesh_quantization'],
    extensionsRequired: [extension, 'KHR_mesh_quantization'],
    scenes: [{ nodes: [0, 1, 2] }],
    nodes: [{ name: 'Sheet', mesh: 0 }, { name: 'Outline', mesh: 1 }, { name: 'Plain', mesh: 2 }],
    meshes: [
      { primitives: [{ attributes: { NORMAL: 1, POSITION: 0, COLOR_0: 3 }, indices: 4 }] },
      { primitives: [{ attributes: { POSITION: 0 }, indices: 6, mode: 1 }] },
      { primitives: [{ attributes: { POSITION: 9, NORMAL: 2 }, indices: 5 }] },
    ],
    animations: [{ name: 'Turn', samplers: [{ input: 8, output: 7 }], channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }] }],
    accessors: [
      accessor(0, 5126, n, 'VEC3'), accessor(1, 5120, n, 'VEC3', { normalized: true }), accessor(2, 5122, n, 'VEC3', { normalized: true }), accessor(3, 5121, n, 'VEC4', { normalized: true }),
      accessor(4, 5123, triangles.length, 'SCALAR'), accessor(5, 5125, triangles.length, 'SCALAR'), accessor(6, 5123, outline.length, 'SCALAR'),
      accessor(7, 5122, 5, 'VEC4', { normalized: true }), accessor(8, 5126, 5, 'SCALAR', { min: [0], max: [2] }), accessor(9, 5126, n, 'VEC3'),
    ],
    bufferViews: views.map((v, i) => ({
      buffer: 1,
      byteLength: v.data.length,
      ...(v.mode === 'ATTRIBUTES' && i < 4 ? { byteStride: v.stride } : {}),
      extensions: { [extension]: { buffer: 0, byteOffset: at(i), byteLength: parts[i].length, byteStride: v.stride, count: v.count, mode: v.mode, ...(v.filter ? { filter: v.filter } : {}) } },
    })),
    // The second is the room the unpacked data would take: it has no bytes, and is never asked for.
    buffers: [
      { byteLength: own.length, uri: `data:application/octet-stream;base64,${btoa(String.fromCharCode(...own))}` },
      { byteLength: 9999, extensions: { [extension]: { fallback: true } } },
    ],
  })
}
