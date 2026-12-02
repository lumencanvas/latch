#!/usr/bin/env node
/**
 * Builds public/samples/robot.glb: ARBOR's placeholder body (the maintainer's pink and black robot),
 * which is the Quaternius Universal Animation Library mannequin (CC0) coloured per vertex. ARBOR
 * keeps it as `bodyData` JSON in its single HTML file; this rebuilds it exactly as ARBOR's own loader
 * does (nodes, a skinned mesh with base64 arrays, int16 clip quaternions, pelvis travel) and writes
 * it as a GLB with its clips.
 *
 *   node scripts/make-robot-sample.mjs "~/Downloads/arbor (3).html" [public/samples/robot.glb]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'

// GLTFExporter reads Blobs through FileReader, which Node lacks.
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((b) => { this.result = b; this.onloadend?.() })
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((b) => { this.result = `data:${blob.type};base64,${Buffer.from(b).toString('base64')}`; this.onloadend?.() })
  }
}

const DARK = '#2b2b2e'
const PINK = '#fe0386'

/** ARBOR's `Rt`: a base64 string's bytes as the given typed array. */
const arr = (b64, T) => {
  const u = new Uint8Array(Buffer.from(b64, 'base64'))
  return new T(u.buffer, u.byteOffset, u.byteLength / T.BYTES_PER_ELEMENT)
}

export function readBodyData(html) {
  const m = /<script id="bodyData" type="application\/json">([\s\S]*?)<\/script>/.exec(html)
  if (!m) throw new Error('no bodyData in that file')
  return JSON.parse(m[1])
}

/** The robot as a three.js scene with its clips, as ARBOR builds it. */
export function buildRobot(B) {
  const nodes = B.nodes.map((r) => {
    const o = r.b ? new THREE.Bone() : new THREE.Group()
    o.name = r.n || 'node'
    o.position.fromArray(r.t)
    o.quaternion.fromArray(r.q)
    o.scale.fromArray(r.s)
    return o
  })
  B.nodes.forEach((r, i) => { if (r.p >= 0) nodes[r.p].add(nodes[i]) })
  const root = nodes[0]
  root.name = 'Robot'
  const I = B.mesh
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(arr(I.pos, Float32Array)), 3))
  g.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(arr(I.nor, Int8Array)), 3, true))
  g.setAttribute('skinIndex', new THREE.BufferAttribute(Uint16Array.from(arr(I.si, Uint8Array)), 4))
  g.setAttribute('skinWeight', new THREE.BufferAttribute(Uint8Array.from(arr(I.sw, Uint8Array)), 4, true))
  const mi = arr(I.mi, Uint8Array)
  const colors = new Float32Array(I.n * 3)
  const c = [new THREE.Color(DARK), new THREE.Color(PINK)]
  for (let v = 0; v < I.n; v++) c[mi[v] ? 1 : 0].toArray(colors, v * 3)
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  g.setIndex(new THREE.BufferAttribute(Uint16Array.from(arr(I.idx, Uint16Array)), 1))
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ name: 'Robot', vertexColors: true, roughness: 0.62, metalness: 0.05 }))
  mesh.name = 'RobotBody'
  mesh.position.fromArray(I.meshT)
  mesh.quaternion.fromArray(I.meshQ)
  mesh.scale.fromArray(I.meshS)
  ;(I.meshParent >= 0 ? nodes[I.meshParent] : root).add(mesh)
  const inv = arr(I.inv, Float32Array)
  const inverses = I.bones.map((_, k) => new THREE.Matrix4().fromArray(inv, k * 16))
  root.updateMatrixWorld(true)
  mesh.bind(new THREE.Skeleton(I.bones.map((k) => nodes[k]), inverses), new THREE.Matrix4().fromArray(I.bind))

  const bones = B.boneNodes.map((k) => nodes[k])
  const clips = []
  for (const [name, l] of Object.entries(B.clips)) {
    if (/^A_TPose$/.test(name)) continue // a reference pose, not a motion
    const q = arr(l.q, Int16Array)
    const hp = arr(l.hp, Float32Array)
    const times = new Float32Array(l.frames)
    for (let f = 0; f < l.frames; f++) times[f] = Math.min(l.dur, f / B.fps)
    const tracks = bones.map((b, k) => {
      const v = new Float32Array(l.frames * 4)
      for (let f = 0; f < l.frames; f++) for (let a = 0; a < 4; a++) v[f * 4 + a] = q[(f * bones.length + k) * 4 + a] / 32767
      return new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, v)
    })
    tracks.push(new THREE.VectorKeyframeTrack('pelvis.position', times, Float32Array.from(hp)))
    clips.push(new THREE.AnimationClip(name.replace(/_Loop$/, '').replace(/_/g, ' '), l.dur, tracks))
  }
  return { root, clips, credit: B.credit }
}

export async function robotGlb(html) {
  const { root, clips } = buildRobot(readBodyData(html))
  const scene = new THREE.Scene()
  scene.add(root)
  const glb = await new GLTFExporter().parseAsync(scene, { binary: true, animations: clips })
  return new Uint8Array(glb)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const src = process.argv[2]
  const out = process.argv[3] ?? 'public/samples/robot.glb'
  if (!src) throw new Error('usage: make-robot-sample.mjs <arbor (3).html> [out.glb]')
  const bytes = await robotGlb(readFileSync(src.replace(/^~/, process.env.HOME), 'utf8'))
  writeFileSync(out, bytes)
  console.log(`${out}: ${(bytes.length / 1e6).toFixed(2)} MB`)
}
