/**
 * The vendored Cubism Web Framework is compiled as upstream compiles it: class fields assigned in
 * the constructor, not defined before it (its folder's tsconfig.json). LATCH's own ES2022 default
 * would define every declared field, resetting what a base constructor set in a subclass.
 */
import { describe, it, expect, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
// The Framework reads Core's constants as its modules load: a stand-in Core for that.
vi.hoisted(() => {
  ;(globalThis as Record<string, unknown>).Live2DCubismCore = new Proxy({}, { get: () => 0 })
})
import { CubismShaderSet } from '@/vendor/cubism-framework/rendering/cubismshader_webgl'

const dir = 'src/renderer/vendor/cubism-framework'
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((n) =>
    statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]
  )

describe('vendored Cubism Web Framework', () => {
  it('declares fields without defining them (upstream: useDefineForClassFields false)', () => {
    // `shaderProgram: WebGLProgram;` and no constructor: defined, it would be an own property.
    expect(Object.prototype.hasOwnProperty.call(new CubismShaderSet(), 'shaderProgram')).toBe(false)
  })

  it('is upstream with one line added to each file', () => {
    const files = walk(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    expect(files.length).toBe(46)
    for (const f of files) {
      const text = readFileSync(f, 'utf8')
      expect(text.startsWith('// @ts-nocheck\n'), f).toBe(true)
      expect(text.indexOf('@ts-nocheck', '// @ts-nocheck'.length), f).toBe(-1)
    }
  })
})
