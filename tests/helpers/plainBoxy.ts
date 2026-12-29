/**
 * Boxy as characters that aren't VRMs come (scripts/avatar-glb.mjs's Mixamo-style GLB), varied: in
 * centimetres, with eyes and ARKit's face shapes, or as a `.gltf` with its files beside it.
 */
import { buildBoxy } from '../../scripts/avatar-glb.mjs'
import { editGlb, type Gltf } from './richBoxy'

export interface PlainBoxy {
  /** Its own clips. */
  clips?: boolean
  /** Its nodes and vertices in centimetres, under nothing that scales them. */
  centimetres?: boolean
  /** Eye bones, and its face's morph targets by ARKit's names. */
  face?: boolean
  edit?: (json: Gltf, node: (name: string) => number) => void
}

/** The chunks of a GLB: its JSON, and where its binary starts. */
function chunks(glb: Uint8Array): { json: Gltf; at: number } {
  const length = new DataView(glb.buffer, glb.byteOffset, glb.byteLength).getUint32(12, true)
  return { json: JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))) as Gltf, at: 28 + length }
}

/** Metres in the file made centimetres: the vertices, and what the skin's bind matrices undo. */
function inCentimetres(glb: Uint8Array): Uint8Array {
  const out = glb.slice()
  const { json, at } = chunks(out)
  const view = new DataView(out.buffer)
  const scale = (accessor: number, by: (component: number) => number) => {
    const { bufferView, count, type } = json.accessors[accessor]
    const size = type === 'MAT4' ? 16 : 3
    for (let i = 0; i < count * size; i++) {
      const p = at + json.bufferViews[bufferView].byteOffset + i * 4
      view.setFloat32(p, view.getFloat32(p, true) * by(i % size), true)
    }
  }
  for (const { primitives } of json.meshes as Gltf[]) {
    for (const { attributes, targets = [] } of primitives as Gltf[]) {
      for (const a of [attributes.POSITION, ...targets.map((t: Gltf) => t.POSITION)]) scale(a, () => 100)
    }
  }
  for (const { inverseBindMatrices } of json.skins as Gltf[]) scale(inverseBindMatrices, (c) => (c < 12 ? 0.01 : 1))
  return out
}

/** The bytes of a `.glb`. */
export function plainBoxy({ clips = false, centimetres = false, face = false, edit }: PlainBoxy = {}): Uint8Array {
  const glb = editGlb(buildBoxy({ variant: 'mixamo', clips }), (json) => {
    const nodes = json.nodes as Gltf[]
    const node = (name: string) => nodes.findIndex((n) => n.name === name)
    if (centimetres) nodes[node('Armature')].scale = [1, 1, 1]
    if (face) {
      const eye = (name: string, z: number) => {
        // (the head's X points back along the body's Z: a roll on the spine)
        nodes.push({ name: `mixamorig:${name}`, translation: [-10, 15, z], rotation: [0, 0.6, 0, 0.8] })
        ;(nodes[node('mixamorig:Head')].children ??= []).push(nodes.length - 1)
      }
      eye('LeftEye', 6)
      eye('RightEye', -6)
      const mesh = (name: string) => (json.meshes as Gltf[]).find((m) => m.name === name)!
      mesh('Mouth').extras.targetNames = ['mouthSmileLeft', 'mouthSmileRight', 'cheekSquintLeft', 'cheekSquintRight']
      mesh('Eyes').extras.targetNames = ['eyeSquintLeft', 'eyeSquintRight', 'eyeBlinkLeft']
    }
    edit?.(json, node)
  })
  return centimetres ? inCentimetres(glb) : glb
}

/** A GLB as a `.gltf` whose binary is the file `uri` beside it. */
export function apart(glb: Uint8Array, uri: string): { gltf: Uint8Array; bin: Uint8Array } {
  const { json, at } = chunks(glb)
  json.buffers[0].uri = uri
  return { gltf: new TextEncoder().encode(JSON.stringify(json)), bin: glb.slice(at) }
}
