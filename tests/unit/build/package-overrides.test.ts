import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * npm refuses to install (EOVERRIDE) when an override of a direct dependency differs from that
 * dependency's own range, and Dependabot's grouped PRs bump the dependency alone. A literal-range
 * override (npm can't resolve a `$` reference to a scoped package) must match. (@mlc-ai/web-llm had
 * one until @hackbuild/chat 0.1.4 took any web-llm from 0.2.84.)
 */
describe('package.json overrides', () => {
  const pkg = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')) as {
    dependencies: Record<string, string>
    devDependencies?: Record<string, string>
    overrides: Record<string, unknown>
  }
  it('pins each direct dependency it overrides to the same range', () => {
    for (const [name, value] of Object.entries(pkg.overrides)) {
      if (typeof value !== 'string' || value.startsWith('$')) continue
      const own = pkg.dependencies[name] ?? pkg.devDependencies?.[name]
      if (own) expect(value, name).toBe(own)
    }
  })
})
