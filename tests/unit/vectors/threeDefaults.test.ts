/**
 * The three.js kinds a native 3D node builds, as threeDescribe.ts writes a fresh one: the table
 * native/crates/latch-core/src/three/defaults.json, which latch-core starts each object from, so
 * what a native object writes (its keys, their order, their values) is three.js's own. Checked
 * against three.js as installed; `LATCH_WRITE_THREE_DEFAULTS=1` writes the table instead (after a
 * three.js update, then review the diff).
 */
import fs from 'node:fs'
import path from 'node:path'
import { MToonMaterial } from '@pixiv/three-vrm'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { ThreeIds, describeThree } from '../../helpers/threeDescribe'
import { encodeValue } from '../../helpers/vectorRecorder'

const TABLE = path.resolve(__dirname, '../../../native/crates/latch-core/src/three/defaults.json')

const KINDS: Record<string, () => object> = {
  Object3D: () => new THREE.Object3D(),
  Group: () => new THREE.Group(),
  Scene: () => new THREE.Scene(),
  Mesh: () => new THREE.Mesh(),
  SkinnedMesh: () => new THREE.SkinnedMesh(),
  Bone: () => new THREE.Bone(),
  Points: () => new THREE.Points(),
  Line: () => new THREE.Line(),
  LineLoop: () => new THREE.LineLoop(),
  LineSegments: () => new THREE.LineSegments(),
  AmbientLight: () => new THREE.AmbientLight(),
  DirectionalLight: () => new THREE.DirectionalLight(),
  PointLight: () => new THREE.PointLight(),
  SpotLight: () => new THREE.SpotLight(),
  HemisphereLight: () => new THREE.HemisphereLight(),
  PerspectiveCamera: () => new THREE.PerspectiveCamera(),
  OrthographicCamera: () => new THREE.OrthographicCamera(),
  MeshStandardMaterial: () => new THREE.MeshStandardMaterial(),
  MeshPhysicalMaterial: () => new THREE.MeshPhysicalMaterial(),
  MeshBasicMaterial: () => new THREE.MeshBasicMaterial(),
  MeshPhongMaterial: () => new THREE.MeshPhongMaterial(),
  MeshLambertMaterial: () => new THREE.MeshLambertMaterial(),
  MeshNormalMaterial: () => new THREE.MeshNormalMaterial(),
  MeshToonMaterial: () => new THREE.MeshToonMaterial(),
  PointsMaterial: () => new THREE.PointsMaterial(),
  LineBasicMaterial: () => new THREE.LineBasicMaterial(),
  // Particles 3D's batches (three.quarks' SpriteBatch draws with one).
  ShaderMaterial: () => new THREE.ShaderMaterial(),
  // An avatar's (three-vrm's MToon).
  MToonMaterial: () => new MToonMaterial(),
  // Parametric geometries: their parameters' order.
  BoxGeometry: () => new THREE.BoxGeometry(),
  SphereGeometry: () => new THREE.SphereGeometry(),
  PlaneGeometry: () => new THREE.PlaneGeometry(),
  CylinderGeometry: () => new THREE.CylinderGeometry(),
  ConeGeometry: () => new THREE.ConeGeometry(),
  TorusGeometry: () => new THREE.TorusGeometry(),
  OctahedronGeometry: () => new THREE.OctahedronGeometry(),
  TetrahedronGeometry: () => new THREE.TetrahedronGeometry(),
  // Lathe 3D's and Line 3D's (a tube).
  LatheGeometry: () => new THREE.LatheGeometry(),
  TubeGeometry: () => new THREE.TubeGeometry(),
  // Instances 3D's (its copies are set by the node).
  InstancedMesh: () => new THREE.InstancedMesh(undefined, undefined, 0),
  // Material 3D's maps (a texture read back into a canvas).
  CanvasTexture: () => new THREE.CanvasTexture(),
  // Material 3D's and Depth to 3D's maps of a camera (`convertToThreeTexture` of its `<video>`:
  // the slot's filters and colour space are the node's, set after).
  VideoTexture: () => {
    const t = new THREE.VideoTexture(document.createElement('video'))
    t.image = null
    return t
  },
  // Particles 3D's sprite where no canvas can draw one (its batches' `map` uniform).
  DataTexture: () => new THREE.DataTexture(),
  // 3D Model's maps (a glTF's pictures, as its loader makes them of their bitmaps).
  Texture: () => new THREE.Texture(),
  // Environment 3D's light: a PMREM's texture (a CubeTexture) as `fromScene` makes it, 256 a side.
  PMREMTexture: () => {
    const g = new THREE.PMREMGenerator(null as unknown as THREE.WebGLRenderer) as THREE.PMREMGenerator & {
      _setSize(size: number): void
      _allocateTarget(): THREE.WebGLCubeRenderTarget
    }
    g._setSize(256)
    return g._allocateTarget().texture
  },
}

/** A fresh one of each, described, without its number or the geometry and material a mesh makes. */
function table(): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [kind, make] of Object.entries(KINDS)) {
    const d = describeThree(make(), new ThreeIds(), (x) => encodeValue(x))
    delete d.id
    delete d.geometry
    delete d.material
    out[kind] = d
  }
  return out
}

/** How many doubles apart two numbers are. */
function ulps(a: number, b: number): number {
  const bits = new BigInt64Array(new Float64Array([a, b]).buffer)
  // Two's complement order for negatives, so the count runs straight through zero.
  const ordered = (x: bigint) => (x < 0n ? -0x8000000000000000n - x : x)
  const d = ordered(bits[0]) - ordered(bits[1])
  return Number(d < 0n ? -d : d)
}

/**
 * `a` and `b` alike, numbers within 4 ulps: a default colour is linearised through `Math.pow`,
 * which V8 takes from the platform's libm, so Linux and macOS differ there by an ulp (the replay
 * allows the 3D nodes the same).
 */
function alike(a: unknown, b: unknown, at: string): string | null {
  if (typeof a === 'number' && typeof b === 'number') return a === b || ulps(a, b) <= 4 ? null : `${at}: ${a} vs ${b}`
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${at}: ${a.length} items vs ${b.length}`
    for (let i = 0; i < a.length; i++) {
      const d = alike(a[i], b[i], `${at}[${i}]`)
      if (d) return d
    }
    return null
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    if (ka.join() !== kb.join()) return `${at}: keys ${ka.join()} vs ${kb.join()}`
    for (const k of ka) {
      const d = alike((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`)
      if (d) return d
    }
    return null
  }
  return Object.is(a, b) ? null : `${at}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`
}

describe('three.js defaults for the native 3D nodes', () => {
  it('match three.js as installed', () => {
    const now = table()
    if (process.env.LATCH_WRITE_THREE_DEFAULTS) fs.writeFileSync(TABLE, `${JSON.stringify(now, null, 1)}\n`)
    expect(alike(JSON.parse(fs.readFileSync(TABLE, 'utf8')), JSON.parse(JSON.stringify(now)), 'defaults')).toBeNull()
  })

  it('compare numbers within 4 ulps and nothing else loosely', () => {
    expect(alike({ a: [0.1, 1] }, { a: [0.1 + Number.EPSILON / 16, 1] }, '')).toBeNull()
    expect(alike(1, 1 + 8 * Number.EPSILON, 'x')).toBe('x: 1 vs 1.0000000000000018')
    expect(alike(-0, 0, 'z')).toBeNull()
    expect(alike({ a: 1 }, { b: 1 }, 'o')).toBe('o: keys a vs b')
    expect(alike(['1'], [1], 'v')).toBe('v[0]: "1" vs 1')
  })
})
