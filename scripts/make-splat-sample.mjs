#!/usr/bin/env node
/**
 * Makes `public/samples/galaxy.spz`, the Gaussian Splat sample: a spiral galaxy of about 31,000
 * splats (a warm core, two blue arms with pink star-forming knots, dark dust lanes along their
 * inner edges, faint glow, older stars between the arms), written by Spark's own SPZ encoder.
 * Seeded, so every run writes the same file. It is LATCH's own (MIT).
 *
 * Like most scans it is stored with y pointing down, so it stands right with Gaussian Splat's
 * Flip Upright on (the default). The disk lies flat (in x and z), about 2 units across.
 *
 *   node scripts/make-splat-sample.mjs
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { PackedSplats, writeSpz } from '@sparkjsdev/spark'

const OUT = fileURLToPath(new URL('../public/samples/galaxy.spz', import.meta.url))

// mulberry32: a small seeded generator, so the file is the same each run.
let seed = 0x1a7c4
function rand() {
  seed = (seed + 0x6d2b79f5) | 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const range = (a, b) => a + (b - a) * rand()
function gauss() {
  const u = 1 - rand()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand())
}
/** Colours as display (sRGB) values 0–1, which is how splats store them. */
const rgb = (hex) => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255]
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)

const splats = new PackedSplats()
const centre = new THREE.Vector3()
const scales = new THREE.Vector3()
const turn = new THREE.Quaternion()
const color = new THREE.Color()
/** One splat; y is negated here, so the stored file is y-down like a scan. */
function splat(x, y, z, sx, sy, sz, opacity, [r, g, b]) {
  centre.set(x, -y, z)
  scales.set(sx, sy, sz)
  color.setRGB(r, g, b)
  splats.pushSplat(centre, scales, turn, opacity, color)
}

const R0 = 0.12 // where the arms leave the core
const PITCH = Math.tan((14 * Math.PI) / 180) // a logarithmic spiral's pitch
/** A point on arm `arm` (0 or 1) at radius r, pushed `across` sideways and `up` off the disk. */
function onArm(arm, r, across, up, shift = 0) {
  const a = arm * Math.PI + Math.log(r / R0) / PITCH + shift
  const rr = r + across
  return [rr * Math.cos(a), up, rr * Math.sin(a)]
}
const armRadius = () => R0 + (1 - R0) * Math.pow(rand(), 0.8)

// The core: a warm, slightly flattened bulge.
for (let i = 0; i < 5000; i++) {
  const r = Math.abs(gauss()) * 0.11
  const t = rand() * Math.PI * 2
  const p = Math.acos(range(-1, 1))
  const s = range(0.006, 0.018)
  splat(
    r * Math.sin(p) * Math.cos(t),
    r * Math.cos(p) * 0.6,
    r * Math.sin(p) * Math.sin(t),
    s,
    s,
    s,
    range(0.55, 0.9),
    mix(rgb(0xfff4e0), rgb(0xffcf7a), Math.min(1, r / 0.2))
  )
}

// The arms' young stars, blue-white, the arms widening outward.
for (let i = 0; i < 16000; i++) {
  const r = armRadius()
  const [x, y, z] = onArm(i & 1, r, gauss() * (0.03 + 0.06 * r), gauss() * 0.012 * (1.2 - r))
  const s = range(0.004, 0.011)
  splat(x, y, z, s, s, s, range(0.65, 1), mix(rgb(0xdce8ff), rgb(0x8fb3ff), rand()))
}

// Star-forming knots: small pink clusters along the arms.
for (let c = 0; c < 130; c++) {
  const arm = c & 1
  const r = R0 + 0.15 + 0.75 * rand()
  const [cx, cy, cz] = onArm(arm, r, gauss() * 0.03, gauss() * 0.006)
  for (let i = 0; i < 12; i++) {
    const s = range(0.005, 0.014)
    splat(
      cx + gauss() * 0.012,
      cy + gauss() * 0.004,
      cz + gauss() * 0.012,
      s,
      s * 0.7,
      s,
      range(0.5, 0.8),
      mix(rgb(0xff5c8a), rgb(0xffa0c4), rand())
    )
  }
}

// Dust lanes: dark, flat splats along the arms' inner edges, which hide the glow behind them.
for (let i = 0; i < 3000; i++) {
  const r = R0 + 0.05 + (0.95 - R0) * rand()
  const [x, y, z] = onArm(i & 1, r, gauss() * 0.02, gauss() * 0.004, -0.18)
  const s = range(0.014, 0.03)
  splat(x, y, z, s, s * 0.2, s, range(0.25, 0.45), mix(rgb(0x1a0f0a), rgb(0x3a2418), rand()))
}

// Glow: large faint splats that make the arms read as gas, not only stars.
for (let i = 0; i < 2500; i++) {
  const r = armRadius()
  const [x, y, z] = onArm(i & 1, r, gauss() * (0.04 + 0.05 * r), gauss() * 0.01)
  const s = range(0.035, 0.075)
  splat(x, y, z, s, s * 0.25, s, range(0.05, 0.1), mix(rgb(0x6f86ff), rgb(0xb07cff), rand()))
}

// Older stars between the arms: a pale, even disk.
for (let i = 0; i < 3000; i++) {
  const r = R0 + -Math.log(1 - rand() * 0.95) * 0.3
  const a = rand() * Math.PI * 2
  const s = range(0.004, 0.009)
  splat(r * Math.cos(a), gauss() * 0.015, r * Math.sin(a), s, s, s, range(0.35, 0.6), rgb(0xffe6b0))
}

const { fileBytes } = await writeSpz(splats, { maxSh: 0 })
writeFileSync(OUT, fileBytes)
console.log(`${OUT}: ${splats.numSplats} splats, ${fileBytes.length} bytes`)
