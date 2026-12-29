/**
 * A page's three.js object as the core holds one: what `write` sets, read. An object, material or
 * geometry inside it stays itself here and crosses by its number, as it does on a wire.
 */
import * as THREE from 'three'
import type { SplatMesh } from '@/services/visual/splats'
import type { Props } from './values'

/**
 * Its props as a list: a name, its value, the next name… Everything lent to code is read before the
 * code runs and after, and a material has seventy: as an object's keys, looking each up took most of
 * the time.
 */
export type Fields = unknown[]

export interface Read {
  kind: string
  fields: Fields
  children: THREE.Object3D[]
}

/** Where `name` is in `fields`, or -1. (A value may be the same text.) */
export function placeOf(name: unknown, fields: Fields): number {
  for (let i = 0; i < fields.length; i += 2) if (fields[i] === name) return i
  return -1
}

export function propsOf(fields: Fields): Props {
  const p: Props = {}
  for (let i = 0; i < fields.length; i += 2) p[fields[i] as string] = fields[i + 1]
  return p
}

const OBJECT = ['name', 'visible', 'castShadow', 'receiveShadow', 'renderOrder', 'userData', 'geometry', 'material'] as const
const LIGHT = ['intensity', 'distance', 'decay', 'angle', 'penumbra'] as const
const CAMERA = ['fov', 'aspect', 'near', 'far', 'zoom', 'focus', 'filmGauge', 'filmOffset', 'left', 'right', 'top', 'bottom'] as const
const SCENE = ['environment', 'backgroundBlurriness', 'backgroundIntensity', 'environmentIntensity'] as const
const MATERIAL = new Set(['number', 'boolean', 'string'])

const rgb = (c: THREE.Color): number[] => [c.r, c.g, c.b]

function pick(from: object, names: readonly string[], into: Fields): void {
  const o = from as Props
  for (const name of names) if (o[name] !== undefined) into.push(name, o[name])
}

export function readObject(o: THREE.Object3D): Read {
  const f: Fields = [
    'position', o.position.toArray(),
    'quaternion', o.quaternion.toArray(),
    'rotation', [o.rotation.x, o.rotation.y, o.rotation.z],
    'scale', o.scale.toArray(),
  ]
  pick(o, OBJECT, f)
  const mesh = o as THREE.SkinnedMesh & THREE.InstancedMesh
  if (mesh.morphTargetInfluences) f.push('morphTargetInfluences', [...mesh.morphTargetInfluences], 'morphTargetDictionary', mesh.morphTargetDictionary)
  if (mesh.isInstancedMesh) {
    f.push('count', mesh.count, 'instanceMatrix', Float32Array.from(mesh.instanceMatrix.array))
    if (mesh.instanceColor) f.push('instanceColor', Float32Array.from(mesh.instanceColor.array))
  }
  if (mesh.isSkinnedMesh) f.push('bindMode', mesh.bindMode, 'bindMatrix', [...mesh.bindMatrix.elements])
  // A USD stage's root has one too, where its clips find their bones first.
  if (mesh.skeleton) f.push('skeleton', { bones: mesh.skeleton.bones, boneInverses: mesh.skeleton.boneInverses.map((m) => [...m.elements]) })
  const light = o as THREE.SpotLight & THREE.HemisphereLight
  if (light.isLight) {
    pick(light, LIGHT, f)
    f.push('color', rgb(light.color))
    if (light.groundColor) f.push('groundColor', rgb(light.groundColor))
    if (light.target) f.push('target', light.target.position.toArray())
  }
  if ((o as THREE.Camera).isCamera) pick(o, CAMERA, f)
  const scene = o as THREE.Scene
  if (scene.isScene) {
    pick(scene, SCENE, f)
    f.push('background', scene.background instanceof THREE.Color ? { kind: 'Color', rgb: rgb(scene.background) } : scene.background)
  }
  if ('numSplats' in o) {
    const splats = o as SplatMesh
    f.push('splats', { count: splats.numSplats, opacity: splats.opacity, recolor: rgb(splats.recolor) })
    return { kind: 'SplatMesh', fields: f, children: o.children }
  }
  return { kind: mesh.isInstancedMesh ? 'InstancedMesh' : o.type, fields: f, children: o.children }
}

/** The prop a material's field holds (`_alphaTest` is behind `alphaTest`, and so on), or none. */
const fieldNames = new Map<string, string | undefined>()
function propOf(field: string): string | undefined {
  if (!fieldNames.has(field)) {
    const name = field.replace(/^_/, '')
    fieldNames.set(field, name.startsWith('is') || name === 'version' ? undefined : name)
  }
  return fieldNames.get(field)
}

export function readMaterial(m: THREE.Material): Read {
  const f: Fields = []
  for (const field of Object.keys(m)) {
    const name = propOf(field)
    if (name === undefined) continue
    const v = (m as unknown as Props)[name]
    if (v === null || MATERIAL.has(typeof v)) f.push(name, v)
    else if (v instanceof THREE.Color) f.push(name, rgb(v))
    else if (v instanceof THREE.Vector2) f.push(name, v.toArray())
    else if (v instanceof THREE.Texture) f.push(name, v)
  }
  return { kind: m.type, fields: f, children: [] }
}

/** Its attributes whole: what a ray or a box is tested against. */
export function readGeometry(g: THREE.BufferGeometry): { kind: string; props: Props } {
  const attributes: Props = {}
  const buffers: Props = {}
  for (const [name, a] of Object.entries(g.attributes)) {
    const values = new Float32Array(a.count * a.itemSize)
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) values[i * a.itemSize + k] = a.getComponent(i, k)
    attributes[name] = { itemSize: a.itemSize, count: a.count, normalized: a.normalized }
    buffers[name] = values
  }
  if (g.index) buffers.index = Float32Array.from(g.index.array)
  const p: Props = { attributes, buffers, drawRange: [g.drawRange.start, g.drawRange.count] }
  if (g.groups.length) p.groups = g.groups.map((x) => [x.start, x.count, x.materialIndex ?? 0])
  return { kind: 'BufferGeometry', props: p }
}

/** What a geometry's contents are counted by: unchanged, its arrays needn't be read again. */
export const geometryVersion = (g: THREE.BufferGeometry): string =>
  Object.values(g.attributes).map((a) => `${a.count}:${a instanceof THREE.InterleavedBufferAttribute ? a.data.version : a.version}`).join() + `|${g.index?.version ?? ''}|${g.drawRange.start}:${g.drawRange.count}`
