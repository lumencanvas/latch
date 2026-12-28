/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'
import { png } from '../../../../../tests/helpers/png'
import { packedGltf } from '../../../../../tests/helpers/packedGltf'
import { draco, dracoGltf } from '../../../../../tests/helpers/dracoGltf'
import { prepareDraco } from '../../../../../tests/helpers/fakeWorker'
import { asciiFbx, binaryFbx } from '../../../../../tests/helpers/fbx'
import { fbx, OBJ, usda, usdz } from '../../../../../tests/helpers/modelFiles'

/**
 * A glTF's binary data, written as it's laid out: each part at the next multiple of 4 (a glTF
 * buffer view's alignment), little-endian.
 */
class Bytes {
  private parts: Array<{ at: number; bytes: Uint8Array }> = []
  length = 0
  add(kind: 'f32' | 'u8' | 'i8' | 'u16' | 'i16' | 'u32', values: number[]): { byteOffset: number; byteLength: number } {
    const size = { f32: 4, u32: 4, u16: 2, i16: 2, u8: 1, i8: 1 }[kind]
    const bytes = new Uint8Array(values.length * size)
    const v = new DataView(bytes.buffer)
    values.forEach((x, i) => {
      if (kind === 'f32') v.setFloat32(i * size, x, true)
      else if (kind === 'u32') v.setUint32(i * size, x, true)
      else if (kind === 'u16') v.setUint16(i * size, x, true)
      else if (kind === 'i16') v.setInt16(i * size, x, true)
      else if (kind === 'u8') v.setUint8(i, x)
      else v.setInt8(i, x)
    })
    const at = this.length
    this.parts.push({ at, bytes })
    this.length = Math.ceil((at + bytes.length) / 4) * 4
    return { byteOffset: at, byteLength: bytes.length }
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.length)
    for (const p of this.parts) out.set(p.bytes, p.at)
    return out
  }
}

const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const ascii = (s: string) => [...new TextEncoder().encode(s)]

/**
 * `kit.gltf`: one of most of what the loader reads, its data in a `data:` URI. Accessors typed and
 * normalized, interleaved, sparse (over data and over zeros), with no data (zeros); a mesh with no
 * normals and vertex colours (its material cloned for both), an interleaved one, a strip (indexed
 * as triangles), an unlit fan, every line mode and points (a group of four), a custom attribute, a
 * primitive another mesh shares; names repeated, written with dots and spaces, and reserved by a
 * second scene; a node by matrix, cameras (one sharing a node with a mesh), a mesh used twice,
 * unknown extensions and extras; clips that step, a cubic spline, a normalized rotation, weights on
 * a mesh with none, and one with no name.
 */
function kit(): string {
  const b = new Bytes()
  const quad = b.add('f32', [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0])
  const idx = b.add('u8', [0, 1, 2, 0, 2, 3])
  const inter = b.add('f32', [0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0.5, 0.5])
  const colors = b.add('u8', [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 10, 20, 30, 40])
  const uvs = b.add('u16', [0, 0, 65535, 0, 65535, 65535, 0, 32768])
  const sparseIdx = b.add('u8', [1, 3])
  const sparseVal = b.add('f32', [2, -2, 0.5, -3, 3, -0.25])
  const times = b.add('f32', [0, 0.5, 1])
  const steps = b.add('f32', [0, 0, 0, 0, 1, 0, 0.5, 0.25, -1])
  const cubic = b.add('f32', [
    0, 0, 0, 0, 0, 0, 0, 1, 0.1, 0, 0, 0,
    0, 0.2, 0, 0, 0, 0.7071067690849304, 0, 0.7071067690849304, 0, -0.1, 0, 0.3,
    0.2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0,
  ])
  const shorts = b.add('i16', [0, 0, 0, 32767, 0, 0, 23170, 23170, 0, 0, 32767, 0])
  const line = b.add('f32', [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0.5])
  const data = b.bytes()
  const view = (v: { byteOffset: number; byteLength: number }, extra: Record<string, unknown> = {}) => ({ buffer: 0, ...v, ...extra })
  const json = {
    asset: { version: '2.0', generator: 'LATCH gltf-loader vectors' },
    extensionsUsed: ['KHR_materials_unlit', 'EXT_unknown'],
    scene: 0,
    scenes: [
      { name: 'My Scene', nodes: [0, 9], extras: { mood: 'sunny' } },
      { name: 'Other', nodes: [11] },
    ],
    nodes: [
      { name: 'Root', translation: [0, 1, 0], extras: { tag: 'root' }, children: [1, 2, 3, 4, 5, 6, 7, 8] },
      { name: 'Dup', mesh: 0, matrix: [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1] },
      { name: 'Dup', mesh: 1, rotation: [0, 0.7071067690849304, 0, 0.7071067690849304], scale: [1, 2, 3] },
      { mesh: 2 },
      { name: 'Lit.Node 1', mesh: 3 },
      { name: 'Wire', mesh: 4 },
      { name: 'Cam', camera: 0 },
      { name: 'Ortho', camera: 1, mesh: 5 },
      { mesh: 1, translation: [0, 0, -2] },
      { name: 'Extra', extensions: { EXT_unknown: { a: 1 } }, children: [10] },
      { mesh: 6 },
      { name: 'Sh', mesh: 7 },
    ],
    cameras: [
      { name: 'Lens', type: 'perspective', perspective: { yfov: 0.8, aspectRatio: 1.5, znear: 0.1, zfar: 50 } },
      { type: 'orthographic', orthographic: { xmag: 2, ymag: 1, znear: 0.01, zfar: 10 } },
    ],
    meshes: [
      { name: 'Quad', primitives: [{ attributes: { POSITION: 0, COLOR_0: 4, TEXCOORD_0: 5 }, indices: 1, material: 0 }] },
      { name: 'Tri', primitives: [{ attributes: { POSITION: 2, NORMAL: 3 }, material: 1, mode: 4 }] },
      { name: 'Strip', primitives: [{ attributes: { POSITION: 0, NORMAL: 7 }, mode: 5 }] },
      { name: 'Fan', primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 6, material: 2 }] },
      {
        name: 'Wire',
        primitives: [
          { attributes: { POSITION: 12 }, mode: 1, material: 1 },
          { attributes: { POSITION: 12 }, mode: 3 },
          { attributes: { POSITION: 12 }, mode: 2, material: 1 },
          { attributes: { POSITION: 12 }, mode: 0, material: 0 },
        ],
      },
      { name: 'Dented', primitives: [{ attributes: { POSITION: 6, NORMAL: 7 } }], extras: { dents: 2 } },
      { primitives: [{ attributes: { POSITION: 13, _CUSTOM: 0 }, material: 1 }] },
      { name: 'Shared', primitives: [{ attributes: { POSITION: 2, NORMAL: 3 }, material: 1, mode: 4 }] },
    ],
    materials: [
      {
        name: 'Paint',
        pbrMetallicRoughness: { baseColorFactor: [0.8, 0.2, 0.1, 0.5], metallicFactor: 0.3, roughnessFactor: 0.6 },
        alphaMode: 'BLEND',
        doubleSided: true,
        emissiveFactor: [0.1, 0.2, 0.3],
      },
      { name: 'Cut', alphaMode: 'MASK', alphaCutoff: 0.3, extras: { note: 'x' } },
      { name: 'Flat', extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorFactor: [0.2, 0.4, 0.6, 1] } },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, -1, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5121, count: 6, type: 'SCALAR' },
      { bufferView: 2, byteOffset: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, byteOffset: 12, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 3, componentType: 5121, normalized: true, count: 4, type: 'VEC4' },
      { bufferView: 4, componentType: 5123, normalized: true, count: 4, type: 'VEC2' },
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', sparse: { count: 2, indices: { bufferView: 5, componentType: 5121 }, values: { bufferView: 6 } } },
      { componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 7, componentType: 5126, count: 3, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 8, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 9, componentType: 5126, count: 9, type: 'VEC4' },
      { bufferView: 10, componentType: 5122, normalized: true, count: 3, type: 'VEC4' },
      { bufferView: 11, componentType: 5126, count: 4, type: 'VEC3' },
      { componentType: 5126, count: 4, type: 'VEC3', sparse: { count: 2, indices: { bufferView: 5, componentType: 5121 }, values: { bufferView: 6 } } },
    ],
    bufferViews: [
      view(quad), view(idx), view(inter, { byteStride: 24 }), view(colors), view(uvs), view(sparseIdx), view(sparseVal),
      view(times), view(steps), view(cubic), view(shorts), view(line),
    ],
    buffers: [{ byteLength: data.length, uri: `data:application/octet-stream;base64,${base64(data)}` }],
    animations: [
      {
        name: 'Hop',
        samplers: [
          { input: 8, output: 9, interpolation: 'STEP' },
          { input: 8, output: 10, interpolation: 'CUBICSPLINE' },
          { input: 8, output: 11, interpolation: 'LINEAR' },
          { input: 8, output: 8 },
        ],
        channels: [
          { sampler: 0, target: { node: 0, path: 'translation' } },
          { sampler: 1, target: { node: 1, path: 'rotation' } },
          { sampler: 2, target: { node: 4, path: 'rotation' } },
          { sampler: 3, target: { node: 3, path: 'weights' } },
          { sampler: 0, target: { path: 'translation' } },
        ],
      },
      { samplers: [{ input: 8, output: 9 }], channels: [{ sampler: 0, target: { node: 5, path: 'scale' } }] },
    ],
  }
  return JSON.stringify(json)
}

/**
 * `pair.glb`: a binary glTF, its first buffer the file's own and its second fetched (`extra.bin`,
 * beside it), a mesh of each.
 */
function pair(): { glb: number[]; bin: number[] } {
  const own = new Bytes()
  own.add('f32', [0, 0, 0, 1, 0, 0, 0, 1, 0])
  const extra = new Bytes()
  extra.add('f32', [0, 0, 1, 1, 0, 1, 0, 1, 1])
  const json = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: 'Own', mesh: 0 }, { name: 'Fetched', mesh: 1 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }, { primitives: [{ attributes: { POSITION: 1 } }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
    ],
    bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 1, byteLength: 36 }],
    buffers: [{ byteLength: 36 }, { byteLength: 36, uri: 'extra.bin' }],
  }
  return { glb: glb(JSON.stringify(json), own.bytes()), bin: [...extra.bytes()] }
}

/** A 2 × 2 picture: red, green / blue, white (half transparent). */
const checker = () => png(2, 2, [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 128])
/** A 4 × 2 JPEG (macOS `sips`, quality 90). */
const JPEG = Uint8Array.from(atob('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAABKADAAQAAAABAAAAAgAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAgAEAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAQEBAQEBAgEBAgMCAgIDBAMDAwMEBQQEBAQEBQYFBQUFBQUGBgYGBgYGBgcHBwcHBwgICAgICQkJCQkJCQkJCf/bAEMBAQEBAgICBAICBAkGBQYJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCf/dAAQAAf/aAAwDAQACEQMRAD8A/H3/AILnftY/tTfsb/8ABRDxP8KP2QviX4q+FXhaW0tLx9G8H6zfaHp7XIVrUTNa6fNBCZPs9vDDvK7vLijTO1FA/ID/AIew/wDBU3/o5b4q/wDhZa5/8mV9/wD/AAcv/wDKU/xH/wBgy1/9G3FfgDX+n30bP+TdZB/2B4b/ANMwP6F4D/5EeC/69U//AEhH/9k='), (c) => c.charCodeAt(0))

/** A quad with two sets of UVs, as each textured mesh uses. */
function quadParts(b: Bytes) {
  return {
    pos: b.add('f32', [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
    uv0: b.add('f32', [0, 1, 1, 1, 1, 0, 0, 0]),
    uv1: b.add('f32', [0, 0, 1, 0, 1, 1, 0, 1]),
    idx: b.add('u16', [0, 1, 2, 0, 2, 3]),
  }
}

/**
 * `painted.gltf`: textures every way three's loader reads them. Pictures written into the file
 * (`data:`, one that isn't a picture), cut from its buffer (`bufferView` + `mimeType`), and beside
 * it (a JPEG, and one that's missing); samplers (filters, wraps) and none; a picture under two
 * samplers (a clone) and twice under one (shared); every map (metalness and roughness one texture,
 * normal scaled, occlusion's strength, emissive on the second UVs); texture transforms (moved and
 * scaled; turned on the second UVs); an unlit material's map; a material whose pictures all fail;
 * names from the texture, the picture, a URI; extras. Meshes named alike, so the names show the
 * order textured and plain meshes finish in.
 */
function painted(): string {
  const b = new Bytes()
  const q = quadParts(b)
  const pic = checker()
  const inBuffer = b.add('u8', [...pic])
  const data = b.bytes()
  const view = (v: { byteOffset: number; byteLength: number }) => ({ buffer: 0, ...v })
  const prim = (material: number) => ({ attributes: { POSITION: 0, TEXCOORD_0: 1, TEXCOORD_1: 2 }, indices: 3, material })
  return JSON.stringify({
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_texture_transform', 'KHR_materials_unlit'],
    scenes: [{ nodes: [0, 1, 2, 3, 4, 5] }],
    nodes: [0, 1, 2, 3, 4, 5].map((mesh) => ({ name: `Node${mesh}`, mesh, translation: [mesh * 2.5, 0, 0] })),
    meshes: [0, 5, 1, 2, 3, 4].map((material) => ({ name: 'Panel', primitives: [prim(material)] })),
    materials: [
      {
        name: 'Painted',
        pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } },
        normalTexture: { index: 2, scale: 0.5 },
        occlusionTexture: { index: 3, strength: 0.7 },
        emissiveTexture: { index: 2, texCoord: 1 },
        emissiveFactor: [1, 1, 1],
      },
      { name: 'Moved', pbrMetallicRoughness: { baseColorTexture: { index: 6, extensions: { KHR_texture_transform: { offset: [0.5, 0], scale: [2, 2] } } } } },
      { name: 'Lost', pbrMetallicRoughness: { baseColorTexture: { index: 4 } }, normalTexture: { index: 5 } },
      { name: 'Flat', extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorTexture: { index: 3 } } },
      { name: 'Turned', pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { rotation: 0.3, texCoord: 1 } } } } },
      { name: 'Plain', pbrMetallicRoughness: { baseColorFactor: [0.2, 0.6, 0.3, 1] } },
    ],
    textures: [
      { source: 0, sampler: 0, name: 'Checker tex' },
      { source: 0, sampler: 1 },
      { source: 1 },
      { source: 2 },
      { source: 3 },
      { source: 4 },
      { source: 0, sampler: 0 },
    ],
    samplers: [{ magFilter: 9728, minFilter: 9984, wrapS: 33071, wrapT: 33648 }, {}],
    images: [
      { uri: `data:image/png;base64,${base64(pic)}`, name: 'checker', extras: { painter: 'grid' } },
      { bufferView: 4, mimeType: 'image/png' },
      { uri: 'pics/wood.jpg' },
      { uri: 'pics/missing.png' },
      { uri: `data:image/png;base64,${base64(Uint8Array.from(ascii('not a picture')))}` },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, -1, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 2, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 3, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: [view(q.pos), view(q.uv0), view(q.uv1), view(q.idx), view(inBuffer)],
    buffers: [{ byteLength: data.length, uri: `data:application/octet-stream;base64,${base64(data)}` }],
  })
}

/**
 * `beside.gltf`: a mesh with a picture beside the file, then one whose buffer is beside it: which
 * three fetches first.
 */
function beside(): { gltf: string; bin: number[] } {
  const b = new Bytes()
  const q = quadParts(b)
  const view = (v: { byteOffset: number; byteLength: number }) => ({ buffer: 0, ...v })
  return {
    gltf: JSON.stringify({
      asset: { version: '2.0' },
      scenes: [{ nodes: [0, 1] }],
      nodes: [{ mesh: 0 }, { mesh: 1 }],
      meshes: [
        { primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 3, material: 0 }] },
        { primitives: [{ attributes: { POSITION: 0 }, material: 1 }] },
      ],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }, { emissiveTexture: { index: 1 } }],
      textures: [{ source: 0 }, { source: 1 }],
      images: [{ uri: 'pics/a.png' }, { uri: 'pics/b.png' }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, -1, 0], max: [1, 1, 0] },
        { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
        { bufferView: 2, componentType: 5126, count: 4, type: 'VEC2' },
        { bufferView: 3, componentType: 5123, count: 6, type: 'SCALAR' },
      ],
      bufferViews: [view(q.pos), view(q.uv0), view(q.uv1), view(q.idx)],
      buffers: [{ byteLength: b.length, uri: 'beside.bin' }],
    }),
    bin: [...b.bytes()],
  }
}

/**
 * `boxed.glb`: a binary glTF whose picture is in its own chunk, and a texture transform it
 * doesn't declare (ignored: three loads the extension only when the file lists it).
 */
function boxed(): number[] {
  const b = new Bytes()
  const q = quadParts(b)
  const pic = b.add('u8', [...png(1, 2, [10, 20, 30, 255, 200, 100, 50, 255])])
  return glb(
    JSON.stringify({
      asset: { version: '2.0' },
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 3, material: 0 }] }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { scale: [3, 3] } } } } }],
      textures: [{ source: 0 }],
      images: [{ bufferView: 4, mimeType: 'image/png', name: 'Boxed' }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, -1, 0], max: [1, 1, 0] },
        { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
        { bufferView: 2, componentType: 5126, count: 4, type: 'VEC2' },
        { bufferView: 3, componentType: 5123, count: 6, type: 'SCALAR' },
      ],
      bufferViews: [q.pos, q.uv0, q.uv1, q.idx, pic].map((v) => ({ buffer: 0, ...v })),
      buffers: [{ byteLength: b.length }],
    }),
    b.bytes(),
  )
}

/** A GLB container: the 12-byte header, the JSON chunk (padded with spaces), the BIN chunk. */
function glb(json: string | null, bin: Uint8Array | null, version = 2): number[] {
  const chunks: number[] = []
  const u32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24]
  if (json !== null) {
    const text = ascii(json)
    while (text.length % 4) text.push(0x20)
    chunks.push(...u32(text.length), ...u32(0x4e4f534a), ...text)
  }
  if (bin) chunks.push(...u32(bin.length), ...u32(0x004e4942), ...bin)
  return [...ascii('glTF'), ...u32(version), ...u32(12 + chunks.length), ...chunks]
}

const triangle = (extra: Record<string, unknown> = {}) => {
  const b = new Bytes()
  b.add('f32', [0, 0, 0, 1, 0, 0, 0, 1, 0])
  return JSON.stringify({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Tri', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: `data:application/octet-stream;base64,${base64(b.bytes())}` }],
    ...extra,
  })
}

/**
 * `morphs.gltf`: morph targets each way three reads them. A target without one kind the others
 * have takes the base attribute in its place; colour targets; names (`extras.targetNames`) and
 * starting weights on one mesh, neither on the other; two primitives (a group of meshes), the
 * second with targets of its own. Node weights over the mesh's (more of them than targets), and
 * a weights animation on the group's meshes.
 */
const morphs = () => {
  const b = new Bytes()
  b.add('f32', [0, 0, 0, 1, 0, 0, 0, 1, 0]) // 0: positions
  b.add('f32', [0, 0, 1, 0, 0, 1, 0, 0, 1]) // 1: normals
  b.add('f32', [0, 0.5, 0, 0.25, 0, 0, 0, 0, -1]) // 2: position offsets
  b.add('f32', [0, 1, 0, 1, 0, 0, 0, 0, 1]) // 3: normal offsets
  b.add('f32', [1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]) // 4: colours
  b.add('f32', [0, 0, 0.5, 0, 0.5, 0, 0, 0, 0, 0, 0, 0]) // 5: colour offsets
  b.add('f32', [0, 1]) // 6: key times
  b.add('f32', [0.2, 0.9]) // 7: weights at them
  const v3 = (i: number) => ({ bufferView: i, componentType: 5126, count: 3, type: 'VEC3' })
  return JSON.stringify({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0, 1, 2] }],
    nodes: [
      { name: 'Face', mesh: 0 },
      { name: 'Plain', mesh: 1, translation: [2, 0, 0], weights: [0.1, 0.2, 0.3, 0.4] },
      { name: 'Pair', mesh: 2, translation: [4, 0, 0], weights: [0.75] },
    ],
    meshes: [
      {
        name: 'Face',
        weights: [0.25, 0.5],
        extras: { targetNames: ['smile', 'frown'] },
        primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, targets: [{ POSITION: 2 }, { NORMAL: 3 }] }],
      },
      { primitives: [{ attributes: { POSITION: 0, COLOR_0: 4 }, targets: [{ COLOR_0: 5 }, { POSITION: 2, COLOR_0: 5 }, { POSITION: 2 }] }] },
      {
        name: 'Pair',
        weights: [1],
        primitives: [
          { attributes: { POSITION: 0 }, targets: [{ POSITION: 2 }] },
          { attributes: { POSITION: 0, NORMAL: 1 }, targets: [{ NORMAL: 3, POSITION: 2 }], mode: 4 },
        ],
      },
    ],
    animations: [{ name: 'Blink', samplers: [{ input: 6, output: 7 }], channels: [{ sampler: 0, target: { node: 2, path: 'weights' } }] }],
    accessors: [
      v3(0),
      v3(1),
      v3(2),
      v3(3),
      { bufferView: 4, componentType: 5126, count: 3, type: 'VEC4' },
      { bufferView: 5, componentType: 5126, count: 3, type: 'VEC4' },
      { bufferView: 6, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 7, componentType: 5126, count: 2, type: 'SCALAR' },
    ],
    bufferViews: [36, 36, 36, 36, 48, 48, 8, 8].map((byteLength, i, all) => ({ buffer: 0, byteOffset: all.slice(0, i).reduce((x, y) => x + y, 0), byteLength })),
    buffers: [{ byteLength: b.bytes().length, uri: `data:application/octet-stream;base64,${base64(b.bytes())}` }],
  })
}

/** A quad per material, for the material extensions: each with its numbers, some with textures. */
function finishes(): string {
  const b = new Bytes()
  const q = quadParts(b)
  const data = b.bytes()
  const picture = (rgba: [number, number, number, number]) => ({ uri: `data:image/png;base64,${base64(png(1, 1, rgba))}` })
  const x = (extensions: Record<string, unknown>, rest: Record<string, unknown> = {}) => ({ extensions, ...rest })
  const materials = [
    x({ KHR_materials_clearcoat: { clearcoatFactor: 0.8, clearcoatRoughnessFactor: 0.1, clearcoatTexture: { index: 0 }, clearcoatRoughnessTexture: { index: 1 }, clearcoatNormalTexture: { index: 0, scale: 0.5 } } }, { name: 'Lacquer', extras: { coat: 2 } }),
    x({ KHR_materials_clearcoat: {} }),
    x({ KHR_materials_diffuse_roughness: { diffuseRoughnessFactor: 0.6, diffuseRoughnessTexture: { index: 1 } }, KHR_materials_dispersion: { dispersion: 0.2 } }),
    x({ KHR_materials_diffuse_roughness: {}, KHR_materials_dispersion: {} }),
    x({ KHR_materials_sheen: { sheenColorFactor: [0.9, 0.1, 0.2], sheenRoughnessFactor: 0.4, sheenColorTexture: { index: 0 }, sheenRoughnessTexture: { index: 1, texCoord: 1 } } }),
    x({ KHR_materials_sheen: {} }),
    x({ KHR_materials_transmission: { transmissionFactor: 1, transmissionTexture: { index: 0 } }, KHR_materials_volume: { thicknessFactor: 0.3, thicknessTexture: { index: 1 }, attenuationDistance: 2, attenuationColor: [0.5, 1, 0.8] }, KHR_materials_ior: { ior: 1.33 } }),
    x({ KHR_materials_transmission: {}, KHR_materials_volume: {}, KHR_materials_ior: {} }),
    x({ KHR_materials_ior: { ior: 0 } }),
    x({ KHR_materials_ior: { ior: 1.8 }, KHR_materials_specular: { specularFactor: 0.4, specularColorFactor: [1, 0.5, 0.25], specularTexture: { index: 0 }, specularColorTexture: { index: 1 } } }),
    x({ KHR_materials_specular: {} }),
    x({ KHR_materials_iridescence: { iridescenceFactor: 0.7, iridescenceIor: 1.6, iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 500, iridescenceTexture: { index: 0 }, iridescenceThicknessTexture: { index: 1 } } }),
    x({ KHR_materials_iridescence: {} }),
    x({ KHR_materials_anisotropy: { anisotropyStrength: 0.6, anisotropyRotation: 1.2, anisotropyTexture: { index: 0 } } }),
    x({ KHR_materials_anisotropy: {} }),
    x({ EXT_materials_bump: { bumpFactor: 0.3, bumpTexture: { index: 1 } } }),
    x({ EXT_materials_bump: {} }),
    x({ KHR_materials_emissive_strength: { emissiveStrength: 5 } }, { emissiveFactor: [1, 0.5, 0] }),
    x({ KHR_materials_emissive_strength: {} }),
    x({ KHR_materials_unlit: {}, KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatTexture: { index: 0 } } }),
    x({ EXT_who: { a: 1 }, KHR_materials_sheen: { sheenColorFactor: [1, 1, 1] } }, { alphaMode: 'BLEND', doubleSided: true, normalTexture: { index: 0, scale: 2 } }),
  ]
  return JSON.stringify({
    asset: { version: '2.0' },
    extensionsUsed: ['EXT_who', 'KHR_materials_unlit'],
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: materials.map((_, material) => ({ attributes: { POSITION: 0, TEXCOORD_0: 1, TEXCOORD_1: 2 }, indices: 3, material })) }],
    materials,
    textures: [
      { source: 0 },
      // A WebP asked for in place of the plain picture; a Basis one passed over for it.
      { source: 0, name: 'Swapped', extensions: { EXT_texture_webp: { source: 1 } } },
      { source: 0, extensions: { KHR_texture_basisu: { source: 1 } } },
    ],
    images: [picture([200, 100, 50, 255]), picture([10, 20, 30, 255])],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 2, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 3, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: [q.pos, q.uv0, q.uv1, q.idx].map((v) => ({ buffer: 0, ...v })),
    buffers: [{ byteLength: data.length, uri: `data:application/octet-stream;base64,${base64(data)}` }],
  })
}

/** Lights: each kind, one with nothing given, one that two nodes share, one on a mesh's own node. */
const lit = (lights?: unknown[], nodes?: unknown[]) =>
  triangle({
    extensions: {
      KHR_lights_punctual: {
        lights: lights ?? [
          { type: 'directional', name: 'Sun', color: [1, 0.9, 0.8], intensity: 3, extras: { hour: 9 } },
          { type: 'point', range: 12, intensity: 40 },
          { type: 'spot', name: 'Sun', spot: { innerConeAngle: 0.2, outerConeAngle: 0.5 }, range: 5 },
          { type: 'spot' },
          { type: 'directional', color: [0, 0, 1], intensity: 0 },
        ],
      },
    },
    scenes: [{ nodes: (nodes ?? [0, 1, 2, 3, 4, 5, 6]).map((_, i) => i) }],
    nodes: nodes ?? [
      { name: 'Key', translation: [1, 2, 3], rotation: [0, 0.7071068, 0, 0.7071068], extensions: { KHR_lights_punctual: { light: 0 } } },
      { extensions: { KHR_lights_punctual: { light: 1 } }, translation: [0, 4, 0] },
      { name: 'Lamp', mesh: 0, extensions: { KHR_lights_punctual: { light: 2 } } },
      { name: 'Again', extensions: { KHR_lights_punctual: { light: 0 } } },
      { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1], extensions: { KHR_lights_punctual: { light: 3 } } },
      { extensions: { KHR_lights_punctual: { light: 4 }, EXT_who: { b: 2 } } },
      { name: 'Unlit', extensions: { KHR_lights_punctual: {} } },
    ],
  })

/**
 * `copies.gltf`: nodes whose mesh is drawn many times (`EXT_mesh_gpu_instancing`). Copies placed by all three
 * of its attributes (a turn in normalized shorts), coloured in bytes with an alpha and numbered by an attribute
 * of the file's own; a mesh of two parts that two nodes share, one placed by a turn alone; moved and scaled
 * from one interleaved buffer, with colours in it too, on a mesh with morph targets. Drawn once all the same:
 * a mesh of lines, and one with no attributes given. The last has fewer turns than places.
 */
function copies(edit: (json: { nodes: Array<Record<string, unknown>> }) => void = () => {}): string {
  const b = new Bytes()
  const q = quadParts(b)
  const half = Math.round(Math.SQRT1_2 * 32767)
  const views = [
    q.pos,
    q.uv0,
    q.idx,
    b.add('f32', [0, 0, 0, 2, 0.1, 0, 0, 3, -1]), // 3: places
    b.add('i16', [0, 0, 0, 32767, 0, half, 0, half, half, 0, 0, -half]), // 4: turns
    b.add('f32', [1, 1, 1, 0.5, 2, 0.3, -1, 1, 1]), // 5: sizes
    b.add('u8', [255, 0, 0, 255, 0, 128, 64, 10, 1, 2, 3, 4]), // 6: colours
    b.add('u16', [7, 8, 9]), // 7: numbers
    b.add('f32', [0, 0, 1, 1, 2, 3, 0.1, 0.2, 0.3, 4, 0, 1, 0.5, 0.5, 0.5, 1, 0.9, 0.8]), // 8: place, size, colour
    b.add('f32', [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), // 9: normals
  ]
  const data = b.bytes()
  const accessor = (bufferView: number, componentType: number, count: number, type: string, more = {}) => ({ bufferView, componentType, count, type, ...more })
  const many = (attributes?: Record<string, number>) => ({ extensions: { EXT_mesh_gpu_instancing: attributes ? { attributes } : {} } })
  const quad = { attributes: { POSITION: 0, NORMAL: 12, TEXCOORD_0: 1 }, indices: 2 }
  const json = {
    asset: { version: '2.0' },
    extensionsUsed: ['EXT_mesh_gpu_instancing'],
    extensionsRequired: ['EXT_mesh_gpu_instancing'],
    scenes: [{ nodes: [0, 1, 2, 3, 4, 5, 6] }],
    nodes: [
      { name: 'Herd', mesh: 0, translation: [0, 1, 0], extras: { kind: 'sheep' }, children: [7], ...many({ TRANSLATION: 3, ROTATION: 4, SCALE: 5, _COLOR_0: 6, _NUMBER: 7 }) },
      { name: 'Pair', mesh: 1, ...many({ TRANSLATION: 3 }) },
      { mesh: 1, ...many({ ROTATION: 4 }) },
      { name: 'Mixed', mesh: 2, weights: [0.75], ...many({ SCALE: 9, TRANSLATION: 8, _COLOR_0: 10 }) },
      { name: 'Lines', mesh: 3, ...many({ TRANSLATION: 3 }) },
      { name: 'Once', mesh: 0, ...many() },
      { name: 'Short', mesh: 0, ...many({ TRANSLATION: 3, ROTATION: 11 }) },
      { name: 'Child', mesh: 0 },
    ],
    meshes: [
      { name: 'Quad', primitives: [{ ...quad, material: 0 }], extras: { sides: 4 } },
      { name: 'Two', primitives: [{ ...quad, material: 1 }, { attributes: { POSITION: 0 }, mode: 5 }] },
      { name: 'Soft', weights: [0.5], primitives: [{ ...quad, targets: [{ POSITION: 0 }] }] },
      { name: 'Edge', primitives: [{ attributes: { POSITION: 0 }, mode: 3 }] },
    ],
    materials: [{ name: 'Wool', normalTexture: { index: 0, scale: 0.5 } }, { name: 'Tin' }],
    textures: [{ source: 0 }],
    images: [{ uri: `data:image/png;base64,${base64(png(1, 1, [128, 128, 255, 255]))}` }],
    accessors: [
      accessor(0, 5126, 4, 'VEC3'),
      accessor(1, 5126, 4, 'VEC2'),
      accessor(2, 5123, 6, 'SCALAR'),
      accessor(3, 5126, 3, 'VEC3'),
      accessor(4, 5122, 3, 'VEC4', { normalized: true }),
      accessor(5, 5126, 3, 'VEC3'),
      accessor(6, 5121, 3, 'VEC4', { normalized: true }),
      accessor(7, 5123, 3, 'SCALAR'),
      accessor(8, 5126, 2, 'VEC3'),
      accessor(8, 5126, 2, 'VEC3', { byteOffset: 12 }),
      accessor(8, 5126, 2, 'VEC3', { byteOffset: 24 }),
      accessor(4, 5122, 2, 'VEC4', { normalized: true }),
      accessor(9, 5126, 4, 'VEC3'),
    ],
    bufferViews: views.map((v, i) => ({ buffer: 0, ...v, ...(i === 8 ? { byteStride: 36 } : {}) })),
    buffers: [{ byteLength: data.length, uri: `data:application/octet-stream;base64,${base64(data)}` }],
  }
  edit(json as never)
  return JSON.stringify(json)
}

const site = (path: string) => `/samples/${path}`

/** Frames from `t`: the URL typed (fetch `n` out), then answered with `answer`. */
/** A change to the Draco file's first primitive. */
const ofCard = (change: (primitive: { mode?: number; attributes: Record<string, number> }) => void) => (json: Record<string, unknown>) =>
  change((json.meshes as Array<{ primitives: never[] }>)[0].primitives[0])

const load = (t: number, url: string, n: number, answer: Record<string, unknown>, controls: Record<string, unknown> = {}): Step[] => [
  { t, inputs: {}, controls: { url, ...controls } },
  { t: t + 0.1, inputs: {}, controls: { url, ...controls }, net: [{ respond: n, status: 200, ...answer } as never] },
]

export default defineVectors({
  prepare: prepareDraco,
  net: [
    // The clip demo, as the Animated Model example loads it: loading, then the model and its
    // clips; placed by its inputs (a string, a null falling back to the control) and scaled; the
    // same URL again (no second fetch); a 404 (kept, not fetched again); no URL; the same model
    // again but failing; a file that isn't JSON; a glTF 1.0; a GLB that is version 1.
    [
      ...load(1, site('clip-demo.gltf'), 0, { file: 'public/samples/clip-demo.gltf' }),
      { t: 1.2, inputs: { posX: 1, posY: '2', posZ: null }, controls: { url: site('clip-demo.gltf'), posZ: -1, scale: 2 } },
      { t: 1.3, inputs: { url: site('clip-demo.gltf') }, controls: { url: 'ignored' } },
      { t: 1.4, inputs: {}, controls: { url: site('none.glb') } },
      { t: 1.5, inputs: {}, controls: { url: site('none.glb') }, net: [{ respond: 1, status: 404, body: 'Not found' }] },
      { t: 1.6, inputs: {}, controls: { url: site('none.glb') } },
      { t: 1.7, inputs: { url: '' }, controls: { url: '' } },
      { t: 1.8, inputs: {}, controls: { url: site('clip-demo.gltf') } },
      { t: 1.9, inputs: {}, controls: { url: site('clip-demo.gltf') }, net: [{ fail: 2, error: 'Failed to fetch' }] },
      ...load(2, 'https://models.test/hello.gltf', 3, { body: 'hello' }),
      ...load(2.5, 'https://models.test/old.gltf', 4, { body: '{"asset":{"version":"1.0"}}' }),
      ...load(3, 'https://models.test/old.glb', 5, { bytes: glb('{}', null, 1) }),
      ...load(3.5, 'https://models.test/nojson.glb', 6, { bytes: glb(null, new Uint8Array([1, 2, 3, 4])) }),
    ],
    // The robot (a skinned model, its numbers quantized), then the kit of everything else.
    [
      ...load(1, site('robot.glb'), 0, { file: 'public/samples/robot.glb' }),
      ...load(2, 'https://models.test/kit.gltf', 1, { body: kit(), contentType: 'model/gltf+json' }),
      { t: 2.2, inputs: {}, controls: { url: 'https://models.test/kit.gltf', format: 'gltf', scale: 0.5 } },
    ],
    // Buffers packed with meshopt, by both of its names; then broken ones: a vertex view's header, a
    // triangle view's, and one cut short.
    [
      ...load(1, 'https://models.test/packed.gltf', 0, { body: packedGltf() }),
      ...load(2, 'https://models.test/packed-khr.gltf', 1, { body: packedGltf({ extension: 'KHR_meshopt_compression' }) }),
      ...load(3, 'https://models.test/vertices.gltf', 2, { body: packedGltf({ spoil: (b, i) => { if (i === 0) b[0] = 0 } }) }),
      ...load(4, 'https://models.test/triangles.gltf', 3, { body: packedGltf({ spoil: (b, i) => { if (i === 4) b[0] = 0 } }) }),
      ...load(5, 'https://models.test/tail.gltf', 4, { body: packedGltf({ spoil: (b, i) => { if (i === 9) b.fill(255, 1) } }) }),
    ],
    // Meshes packed with Draco: the lot; then a strip. Then what goes wrong: one that isn't Draco, one
    // cut short, a cloud of points (glTF's decoder reads none), one whose file doesn't say it uses
    // Draco, and an attribute the mesh itself doesn't name.
    [
      ...load(1, 'https://models.test/draco.gltf', 0, { body: dracoGltf() }),
      { t: 1.2, inputs: {}, controls: { url: 'https://models.test/draco.gltf' } },
      ...load(2, 'https://models.test/strip.gltf', 1, { body: dracoGltf({ edit: ofCard((p) => { p.mode = 5 }) }) }),
      ...load(3, 'https://models.test/not-draco.gltf', 2, { body: dracoGltf({ spoil: (b) => b.fill(0, 0, 5) }) }),
      ...load(4, 'https://models.test/short.gltf', 3, { body: dracoGltf({ spoil: (b) => b.slice(0, 60) }) }),
      ...load(5, 'https://models.test/cloud.gltf', 4, { body: dracoGltf({ spoil: () => draco([{ kind: 'POSITION', id: 0, size: 3, values: new Float32Array(9) }]) }) }),
      ...load(6, 'https://models.test/unsaid.gltf', 5, { body: dracoGltf({ edit: (json) => { delete json.extensionsUsed } }) }),
      ...load(7, 'https://models.test/unnamed.gltf', 6, { body: dracoGltf({ edit: ofCard((p) => { delete p.attributes.NORMAL }) }) }),
    ],
    // The materials' extensions, each with everything given and with nothing; a texture that is a
    // WebP, and one only a Basis decoder could read. Then the lights; one of no kind three has; one
    // the file doesn't have.
    [
      ...load(1, 'https://models.test/finishes.gltf', 0, { body: finishes() }),
      ...[1.2, 1.3, 1.4].map((t) => ({ t, inputs: {}, controls: { url: 'https://models.test/finishes.gltf' } })),
      ...load(2, 'https://models.test/lit.gltf', 1, { body: lit() }),
      { t: 2.2, inputs: {}, controls: { url: 'https://models.test/lit.gltf' } },
      ...load(3, 'https://models.test/area.gltf', 2, { body: lit([{ type: 'area' }], [{ extensions: { KHR_lights_punctual: { light: 0 } } }]) }),
      ...load(4, 'https://models.test/dark.gltf', 3, { body: lit([], [{ extensions: { KHR_lights_punctual: { light: 3 } } }]) }),
    ],
    // One mesh drawn many times; then copies of a mesh that isn't there, and an accessor that isn't.
    [
      ...load(1, 'https://models.test/copies.gltf', 0, { body: copies() }),
      { t: 1.2, inputs: {}, controls: { url: 'https://models.test/copies.gltf' } },
      { t: 1.3, inputs: {}, controls: { url: 'https://models.test/copies.gltf', scale: 0.5 } },
      ...load(2, 'https://models.test/no-mesh.gltf', 1, { body: copies(({ nodes }) => { nodes[0].mesh = 9 }) }),
      ...load(3, 'https://models.test/no-places.gltf', 2, { body: copies(({ nodes }) => { nodes[0].extensions = { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 99 } } } }) }),
    ],
    // A VRM read as a plain glTF (its extensions aren't three's): a skinned body with morph
    // targets for its face, then morph targets each way.
    [
      ...load(1, site('avatar-demo.vrm'), 0, { file: 'public/samples/avatar-demo.vrm' }, { format: 'gltf' }),
      ...load(2, 'https://models.test/morphs.gltf', 1, { body: morphs(), contentType: 'model/gltf+json' }),
    ],
    // A GLB with a buffer of its own and one beside it (fetched once the GLB is read), then one
    // whose second buffer is missing; a 201 (not ok to three); a mode three doesn't draw; an
    // extension it doesn't know that the file requires; a glTF with no asset.
    [
      { t: 1, inputs: {}, controls: { url: 'https://models.test/dir/pair.glb' } },
      { t: 1.1, inputs: {}, controls: { url: 'https://models.test/dir/pair.glb' }, net: [{ respond: 0, status: 200, bytes: pair().glb }] },
      { t: 1.2, inputs: {}, controls: { url: 'https://models.test/dir/pair.glb' }, net: [{ respond: 1, status: 200, bytes: pair().bin }] },
      { t: 1.3, inputs: {}, controls: { url: 'https://models.test/dir/pair.glb' } },
      { t: 1.4, inputs: {}, controls: { url: 'https://models.test/lost/pair.glb' } },
      { t: 1.5, inputs: {}, controls: { url: 'https://models.test/lost/pair.glb' }, net: [{ respond: 2, status: 200, bytes: pair().glb }] },
      { t: 1.6, inputs: {}, controls: { url: 'https://models.test/lost/pair.glb' }, net: [{ respond: 3, status: 404, body: '' }] },
      { t: 1.7, inputs: {}, controls: { url: 'https://models.test/lost/pair.glb' } },
      ...load(2, 'https://models.test/created.gltf', 4, { body: triangle() }).map((s, i) => (i ? { ...s, net: [{ respond: 4, status: 201, body: triangle() }] } : s)),
      ...load(2.5, 'https://models.test/fanfare.gltf', 5, { body: triangle({ meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 7 }] }] }) }),
      ...load(3, 'https://models.test/required.gltf', 6, { body: triangle({ extensionsUsed: ['EXT_who'], extensionsRequired: ['EXT_who'] }) }),
      ...load(3.5, 'https://models.test/assetless.gltf', 7, { body: '{"scenes":[]}' }),
    ],
    // Textures: the painted file, its pictures beside it answered (the JPEG, a 404) a frame
    // apart, then the model; a GLB with its picture inside; a file whose buffer and pictures are
    // beside it, a picture answered with the buffer and one after.
    [
      ...load(1, 'https://models.test/art/painted.gltf', 0, { body: painted() }),
      { t: 1.2, inputs: {}, controls: { url: 'https://models.test/art/painted.gltf' }, net: [{ respond: 1, status: 200, bytes: [...JPEG], contentType: 'image/jpeg' }] },
      { t: 1.3, inputs: {}, controls: { url: 'https://models.test/art/painted.gltf' }, net: [{ respond: 2, status: 404, body: 'Not found' }] },
      { t: 1.4, inputs: {}, controls: { url: 'https://models.test/art/painted.gltf' } },
      { t: 1.5, inputs: {}, controls: { url: 'https://models.test/art/painted.gltf' } },
      ...load(2, 'https://models.test/boxed.glb', 3, { bytes: boxed() }),
      { t: 2.2, inputs: {}, controls: { url: 'https://models.test/boxed.glb' } },
      { t: 2.3, inputs: {}, controls: { url: 'https://models.test/boxed.glb' } },
      ...load(2.5, 'https://models.test/beside.gltf', 4, { body: beside().gltf }),
      { t: 2.7, inputs: {}, controls: { url: 'https://models.test/beside.gltf' }, net: [{ respond: 7, status: 200, bytes: [...checker()] }, { respond: 5, status: 200, bytes: beside().bin }] },
      { t: 2.8, inputs: {}, controls: { url: 'https://models.test/beside.gltf' }, net: [{ respond: 6, status: 200, bytes: [...png(1, 1, [9, 8, 7, 255])] }] },
      { t: 2.9, inputs: {}, controls: { url: 'https://models.test/beside.gltf' } },
      { t: 3, inputs: {}, controls: { url: 'https://models.test/beside.gltf' } },
    ],
    // Stopped while loading: the load lands after Stop (dropped), and the node, running again,
    // waits on the same fetch (three's loader asks once per URL in flight), then has the model.
    [
      { t: 1, inputs: {}, controls: { url: 'https://models.test/stop.gltf' } },
      { t: 1.1, inputs: {}, controls: { url: 'https://models.test/stop.gltf' }, stop: true },
      { t: 1.2, inputs: {}, controls: { url: 'https://models.test/stop.gltf' }, net: [{ respond: 0, status: 200, body: triangle() }] },
      { t: 1.3, inputs: {}, controls: { url: 'https://models.test/stop.gltf' } },
      // A model swapped for another while the first still loads: the first, landing, is dropped.
      { t: 1.4, inputs: {}, controls: { url: 'https://models.test/a.gltf' } },
      { t: 1.5, inputs: {}, controls: { url: 'https://models.test/b.gltf' } },
      { t: 1.6, inputs: {}, controls: { url: 'https://models.test/b.gltf' }, net: [{ respond: 1, status: 200, body: triangle() }] },
      { t: 1.7, inputs: {}, controls: { url: 'https://models.test/b.gltf' }, net: [{ respond: 2, status: 200, body: triangle({ nodes: [{ name: 'Bee', mesh: 0 }] }) }] },
      // A format chosen: the same URL as another format is another load.
      { t: 1.8, inputs: {}, controls: { url: 'https://models.test/b.gltf', format: 'gltf' } },
      { t: 1.9, inputs: {}, controls: { url: 'https://models.test/b.gltf', format: 'auto' } },
    ],
    // An OBJ; one that isn't there; one asked for as another format.
    [
      ...load(1, 'https://models.test/kit.obj', 0, { body: OBJ }),
      ...load(1.5, 'https://models.test/none.obj', 1, { status: 404, body: '' }),
      ...load(2, 'https://models.test/kit.txt', 2, { body: OBJ }, { format: 'obj' }),
    ],
    // An FBX as text: there before its pictures, which land after (one of them in the file), and
    // one fails; swapped for another while it's still loading its own; then a file that isn't one.
    [
      ...load(1, 'https://models.test/art/kit.fbx', 0, { body: asciiFbx(fbx()) }),
      { t: 1.2, inputs: {}, controls: { url: 'https://models.test/art/kit.fbx' }, net: [{ imageLoad: 1, size: [2, 2] }] },
      { t: 1.3, inputs: {}, controls: { url: 'https://models.test/art/kit.fbx' }, net: [{ imageFail: 2 }, { imageLoad: 3, size: [2, 2] }] },
      { t: 1.4, inputs: {}, controls: { url: 'https://models.test/art/kit.fbx' } },
      ...load(2, 'https://models.test/not.fbx', 1, { body: 'Kaydara? no' }),
      ...load(2.5, 'https://models.test/old.fbx', 2, { body: '; FBX 6.1.0 project file\nFBXHeaderExtension:  {\n\tFBXVersion: 6100\n}\n' }),
    ],
    // The same as a binary file, its arrays compressed; its node stopped before the pictures land.
    [
      ...load(1, 'https://models.test/kit.fbx', 0, { bytes: [...binaryFbx(fbx())] }),
      { t: 1.2, inputs: {}, controls: { url: 'https://models.test/kit.fbx' }, net: [{ imageLoad: 2, size: [4, 4] }] },
      { t: 1.3, inputs: {}, controls: { url: '' } },
      { t: 1.4, inputs: {}, controls: { url: '' }, net: [{ imageLoad: 1, size: [2, 2] }, { imageLoad: 3, size: [2, 2] }] },
    ],
    // A USD stage waits for its pictures: one lands, one doesn't. The same in a package, its
    // picture inside. Then a package whose first file isn't a stage.
    [
      ...load(1, 'https://models.test/set/stage.usda', 0, { body: usda({ paint: './art/paint.png', missing: 'art/bumps.png' }) }),
      { t: 1.2, inputs: {}, controls: { url: 'https://models.test/set/stage.usda' }, net: [{ imageLoad: 1, size: [2, 2] }] },
      { t: 1.3, inputs: {}, controls: { url: 'https://models.test/set/stage.usda' }, net: [{ imageFail: 2 }] },
      { t: 1.4, inputs: {}, controls: { url: 'https://models.test/set/stage.usda' } },
      ...load(2, 'https://models.test/stage.usdz', 1, { bytes: [...usdz()] }),
      { t: 2.2, inputs: {}, controls: { url: 'https://models.test/stage.usdz' }, net: [{ imageFail: 4 }, { imageLoad: 3, size: [2, 2] }] },
      { t: 2.3, inputs: {}, controls: { url: 'https://models.test/stage.usdz' } },
      ...load(2.5, 'https://models.test/empty.usdz', 2, { bytes: [0x50, 0x4b, 5, 6, ...new Array<number>(18).fill(0)] }),
    ],
  ],
})
