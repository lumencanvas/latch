/**
 * A page's three.js object as the core holds one: what `write` sets, read. An object, material or
 * geometry inside it stays itself here and crosses by its number, as it does on a wire.
 */
import * as THREE from 'three'
import type { SplatMesh } from '@/services/visual/splats'
import type { Props } from './values'

export interface Read {
  kind: string
  props: Props
  children: THREE.Object3D[]
}

const OBJECT = ['name', 'visible', 'castShadow', 'receiveShadow', 'renderOrder', 'userData', 'geometry', 'material'] as const
const LIGHT = ['intensity', 'distance', 'decay', 'angle', 'penumbra'] as const
const CAMERA = ['fov', 'aspect', 'near', 'far', 'zoom', 'focus', 'filmGauge', 'filmOffset', 'left', 'right', 'top', 'bottom'] as const
const SCENE = ['environment', 'backgroundBlurriness', 'backgroundIntensity', 'environmentIntensity'] as const
const MATERIAL = new Set(['number', 'boolean', 'string'])

const rgb = (c: THREE.Color): number[] => [c.r, c.g, c.b]

function pick(from: object, names: readonly string[], into: Props): void {
  const o = from as Props
  for (const name of names) if (o[name] !== undefined) into[name] = o[name]
}

export function readObject(o: THREE.Object3D): Read {
  const p: Props = {
    position: o.position.toArray(),
    quaternion: o.quaternion.toArray(),
    rotation: [o.rotation.x, o.rotation.y, o.rotation.z],
    scale: o.scale.toArray(),
  }
  pick(o, OBJECT, p)
  const mesh = o as THREE.SkinnedMesh & THREE.InstancedMesh
  if (mesh.morphTargetInfluences) Object.assign(p, { morphTargetInfluences: [...mesh.morphTargetInfluences], morphTargetDictionary: mesh.morphTargetDictionary })
  if (mesh.isInstancedMesh) {
    Object.assign(p, { count: mesh.count, instanceMatrix: Float32Array.from(mesh.instanceMatrix.array) })
    if (mesh.instanceColor) p.instanceColor = Float32Array.from(mesh.instanceColor.array)
  }
  if (mesh.isSkinnedMesh) {
    p.bindMode = mesh.bindMode
    p.bindMatrix = [...mesh.bindMatrix.elements]
  }
  // A USD stage's root has one too, where its clips find their bones first.
  if (mesh.skeleton) p.skeleton = { bones: mesh.skeleton.bones, boneInverses: mesh.skeleton.boneInverses.map((m) => [...m.elements]) }
  const light = o as THREE.SpotLight & THREE.HemisphereLight
  if (light.isLight) {
    pick(light, LIGHT, p)
    p.color = rgb(light.color)
    if (light.groundColor) p.groundColor = rgb(light.groundColor)
    if (light.target) p.target = light.target.position.toArray()
  }
  if ((o as THREE.Camera).isCamera) pick(o, CAMERA, p)
  const scene = o as THREE.Scene
  if (scene.isScene) {
    pick(scene, SCENE, p)
    p.background = scene.background instanceof THREE.Color ? { kind: 'Color', rgb: rgb(scene.background) } : scene.background
  }
  if ('numSplats' in o) {
    const splats = o as SplatMesh
    p.splats = { count: splats.numSplats, opacity: splats.opacity, recolor: rgb(splats.recolor) }
    return { kind: 'SplatMesh', props: p, children: o.children }
  }
  return { kind: mesh.isInstancedMesh ? 'InstancedMesh' : o.type, props: p, children: o.children }
}

export function readMaterial(m: THREE.Material): Read {
  const p: Props = {}
  for (const field of Object.keys(m)) {
    // (`_alphaTest` is behind `alphaTest`, and so on)
    const name = field.replace(/^_/, '')
    const v = (m as unknown as Props)[name]
    if (name.startsWith('is') || name === 'version') continue
    if (v instanceof THREE.Color) p[name] = rgb(v)
    else if (v instanceof THREE.Vector2) p[name] = v.toArray()
    else if (v === null || v instanceof THREE.Texture || MATERIAL.has(typeof v)) p[name] = v
  }
  return { kind: m.type, props: p, children: [] }
}

/** Its attributes whole: what a ray or a box is tested against. */
export function readGeometry(g: THREE.BufferGeometry): Read {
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
  return { kind: 'BufferGeometry', props: p, children: [] }
}

/** What a geometry's contents are counted by: unchanged, its arrays needn't be read again. */
export const geometryVersion = (g: THREE.BufferGeometry): string =>
  Object.values(g.attributes).map((a) => `${a.count}:${a instanceof THREE.InterleavedBufferAttribute ? a.data.version : a.version}`).join() + `|${g.index?.version ?? ''}|${g.drawRange.start}:${g.drawRange.count}`
