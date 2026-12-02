import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * npm refuses to install (EOVERRIDE) when an override of a direct dependency differs from that
 * dependency's own range. @mlc-ai/web-llm is overridden by a literal range (npm can't resolve a `$`
 * reference to a scoped package), so a version bump of one without the other would break every
 * install: Dependabot's grouped PRs bump the dependency alone.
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
    expect(pkg.overrides['@mlc-ai/web-llm']).toBe(pkg.dependencies['@mlc-ai/web-llm'])
  })
})
