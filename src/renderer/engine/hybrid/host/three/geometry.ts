/** Geometries for the core's: three.js builds one made from parameters, and holds the others' arrays. */
import * as THREE from 'three'
import { curveOf } from '@/registry/3d/line-3d/curve'
import type { Numbers, Props } from './values'

/** An attribute as described: its array too when it's short, else only in `buffers`. */
interface Described {
  itemSize: number
  count: number
  normalized: boolean
  array: Numbers | { length: number }
  /** The array's class when it isn't a Float32Array (a model's). */
  type?: string
}

/** A particle in three.quarks' buffer for billboards: each attribute's place in its twelve numbers. */
const PARTICLE = { offset: 0, rotation: 3, size: 4, uvTile: 7, color: 8 }
const PARTICLE_STRIDE = 12

/** The largest whole number of each class, which a normalized attribute's 1 is. */
const ONE: Record<string, number> = { Int8Array: 127, Uint8Array: 255, Int16Array: 32767, Uint16Array: 65535 }

type Constructor = new (...args: unknown[]) => THREE.BufferGeometry
const three = THREE as unknown as Record<string, Constructor>

export function buildGeometry(kind: string, p: Props): THREE.BufferGeometry {
  const geometry = p.parameters ? fromParameters(kind, p) : kind === 'InstancedBufferGeometry' ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry()
  if (!p.parameters) Object.assign(geometry, { type: kind })
  if (Array.isArray(p.applied)) geometry.applyMatrix4(new THREE.Matrix4().fromArray(p.applied as number[]))
  writeGeometry(geometry, p)
  return geometry
}

/** `parameters` are the constructor's arguments, in its order. */
function fromParameters(kind: string, p: Props): THREE.BufferGeometry {
  const { points, ...rest } = p.parameters as { points?: number[][] } & Props
  if (kind === 'TubeGeometry') {
    const { tubularSegments, radius, radialSegments, closed } = rest as Record<string, number> & { closed: boolean }
    const { points: through, smooth, closed: loop } = p.curve as { points: number[][]; smooth: boolean; closed: boolean }
    return new THREE.TubeGeometry(curveOf(through.map((x) => new THREE.Vector3(...x)), smooth, loop), tubularSegments, radius, radialSegments, closed)
  }
  if (kind === 'LatheGeometry') return new three[kind]((points ?? []).map((x) => new THREE.Vector2(...x)), ...Object.values(rest))
  return new three[kind](...Object.values(rest))
}

export function writeGeometry(g: THREE.BufferGeometry, p: Props): void {
  const buffers = (p.buffers ?? {}) as Record<string, Numbers> & { morph?: Record<string, Numbers[]> }
  if (p.attributes) {
    const attributes = p.attributes as Record<string, Described>
    if ('offset' in attributes) writeParticles(g, attributes, buffers)
    else for (const [name, a] of Object.entries(attributes)) writeAttribute(g, name, a, buffers[name])
  }
  const index = buffers.index ?? (Array.isArray(p.index) ? p.index : undefined)
  if (index) g.setIndex(new THREE.BufferAttribute(p.indexType === 'Uint16Array' ? Uint16Array.from(index) : Uint32Array.from(index), 1))
  if (Array.isArray(p.drawRange)) g.setDrawRange(p.drawRange[0] as number, p.drawRange[1] as number)
  if (Array.isArray(p.groups)) {
    g.clearGroups()
    for (const [start, count, material] of p.groups as number[][]) g.addGroup(start, count, material)
  }
  if (p.morphAttributes) {
    for (const [name, targets] of Object.entries(p.morphAttributes as Record<string, Described[]>)) {
      g.morphAttributes[name as 'position'] = targets.map((a, i) => plain(a, buffers.morph?.[name]?.[i])) as THREE.BufferAttribute[]
    }
  }
  if (p.morphTargetsRelative !== undefined) g.morphTargetsRelative = p.morphTargetsRelative as boolean
  if (p.instanceCount !== undefined) (g as THREE.InstancedBufferGeometry).instanceCount = p.instanceCount as number
}

const valuesOf = (a: Described, kept: Numbers | undefined): Numbers =>
  kept ?? (Array.isArray(a.array) ? a.array : new Float32Array(a.array.length))

function plain(a: Described, kept: Numbers | undefined): THREE.BufferAttribute {
  const values = valuesOf(a, kept)
  if (a.type && a.type in ONE) {
    const Typed = (globalThis as unknown as Record<string, { from(v: Iterable<number>, f?: (x: number) => number): THREE.TypedArray }>)[a.type]
    const one = a.normalized ? ONE[a.type] : 1
    return new THREE.BufferAttribute(Typed.from(values, (x) => Math.round(x * one)), a.itemSize, a.normalized)
  }
  return new THREE.BufferAttribute(values instanceof Float32Array ? values : Float32Array.from(values), a.itemSize, a.normalized)
}

function writeAttribute(g: THREE.BufferGeometry, name: string, a: Described, kept: Numbers | undefined): void {
  const values = valuesOf(a, kept)
  const old = g.getAttribute(name) as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined
  if (old && old.array.length === values.length && old.itemSize === a.itemSize) {
    old.array.set(values)
    if (old instanceof THREE.InterleavedBufferAttribute) old.data.needsUpdate = true
    else old.needsUpdate = true
    return
  }
  // Points 3D's positions, a fourth number after each three.
  const stride = values.length / a.count
  if (a.count > 0 && stride !== a.itemSize && Number.isInteger(stride)) {
    const buffer = new THREE.InterleavedBuffer(Float32Array.from(values), stride).setUsage(THREE.DynamicDrawUsage)
    g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, a.itemSize, 0))
  } else g.setAttribute(name, plain(a, kept))
}

/** A batch of particles: a square's attributes, and one buffer of every particle's. */
function writeParticles(g: THREE.BufferGeometry, attributes: Record<string, Described>, buffers: Record<string, Numbers>): void {
  const old = g.getAttribute('offset') as THREE.InterleavedBufferAttribute | undefined
  if (old) {
    if (buffers.instance) old.array.set(buffers.instance)
    old.data.needsUpdate = true
    return
  }
  const values = buffers.instance ?? new Float32Array(attributes.offset.count * PARTICLE_STRIDE)
  const buffer = new THREE.InstancedInterleavedBuffer(Float32Array.from(values), PARTICLE_STRIDE, 1).setUsage(THREE.DynamicDrawUsage)
  for (const [name, a] of Object.entries(attributes)) {
    if (name in PARTICLE) g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, a.itemSize, PARTICLE[name as keyof typeof PARTICLE]))
    else g.setAttribute(name, plain(a, undefined))
  }
}
