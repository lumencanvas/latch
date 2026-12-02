#!/usr/bin/env node
/**
 * Writes public/samples/wave.bvh: "Wave", a small original looping motion (right arm up and waving)
 * for the Motion node's examples and checks. Made here, so LATCH ships no third-party motion; CC0.
 * Run: node scripts/make-motion-demo.mjs
 */
import { writeFileSync } from 'node:fs'
import { buildWaveBvh } from './motion-bvh.mjs'

const text = buildWaveBvh()
writeFileSync(new URL('../public/samples/wave.bvh', import.meta.url), text)
console.log(`public/samples/wave.bvh: ${text.length} bytes`)
