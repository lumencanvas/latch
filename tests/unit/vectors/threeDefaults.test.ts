/**
 * The three.js kinds a native 3D node builds, as threeDescribe.ts writes a fresh one: the table
 * native/crates/latch-core/src/three/defaults.json, which latch-core starts each object from, so
 * what a native object writes (its keys, their order, their values) is three.js's own. Checked
 * against three.js as installed; `LATCH_WRITE_THREE_DEFAULTS=1` writes the table instead (after a
 * three.js update, then review the diff).
 */
import fs from 'node:fs'
import path from 'node:path'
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
  // Parametric geometries: their parameters' order.
  BoxGeometry: () => new THREE.BoxGeometry(),
  SphereGeometry: () => new THREE.SphereGeometry(),
  PlaneGeometry: () => new THREE.PlaneGeometry(),
  CylinderGeometry: () => new THREE.CylinderGeometry(),
  ConeGeometry: () => new THREE.ConeGeometry(),
  TorusGeometry: () => new THREE.TorusGeometry(),
  OctahedronGeometry: () => new THREE.OctahedronGeometry(),
  TetrahedronGeometry: () => new THREE.TetrahedronGeometry(),
  // Instances 3D's (its copies are set by the node).
  InstancedMesh: () => new THREE.InstancedMesh(undefined, undefined, 0),
  // Material 3D's maps (a texture read back into a canvas).
  CanvasTexture: () => new THREE.CanvasTexture(),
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

describe('three.js defaults for the native 3D nodes', () => {
  it('match three.js as installed', () => {
    const now = `${JSON.stringify(table(), null, 1)}\n`
    if (process.env.LATCH_WRITE_THREE_DEFAULTS) fs.writeFileSync(TABLE, now)
    expect(fs.readFileSync(TABLE, 'utf8')).toBe(now)
  })
})
