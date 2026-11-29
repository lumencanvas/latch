import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Guards the three.js line (node parity plan, E1: r184 -> r187). `three` and `@types/three`
 * stay in lockstep (the types minor tracks the three minor). The window is pinned on both sides:
 * every `@hackbuild/motion` package needs three >= 0.186.1, and `@hackbuild/cameras` needs < 0.188,
 * so moving past r187 waits until those allow it. Earlier history: r162 -> r184 (Phase 3b) needed
 * only type-level casts for stricter @types/three signatures.
 */

const root = resolve(__dirname, '../../..')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
}

describe('three.js line (E1)', () => {
  it('declares three r187 (>= 0.186.1 for @hackbuild/motion, < 0.188 for @hackbuild/cameras)', () => {
    expect(pkg.dependencies['three']).toMatch(/^\^0\.187\./)
  })

  it('keeps @types/three in lockstep on the r187 line', () => {
    expect(pkg.devDependencies['@types/three']).toMatch(/^\^?0\.187\./)
  })
})
