#!/usr/bin/env node
/**
 * Writes public/samples/avatar-demo.vrm: "Boxy", a small original VRM 1.0 character for the Avatar
 * node's examples and checks. A blocky humanoid on a full VRM skeleton (T pose, facing +Z, feet on
 * the floor), with face morphs for happy, the five vowels and each eye's blink, a Hat part to hide, and
 * a springy antenna (VRMC_springBone). Made here rather than downloaded, so LATCH ships no
 * third-party model; its metadata says CC0. Run: node scripts/make-avatar-demo.mjs
 */
import { writeFileSync } from 'node:fs'
import { buildBoxy } from './avatar-glb.mjs'

const glb = buildBoxy({ variant: 'vrm' })
writeFileSync(new URL('../public/samples/avatar-demo.vrm', import.meta.url), glb)
console.log(`public/samples/avatar-demo.vrm: ${glb.length} bytes`)
