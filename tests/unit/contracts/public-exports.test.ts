import { describe, it, expect, beforeAll } from 'vitest'
import { PUBLIC_EXPORT_CONTRACT } from '../../contracts/public-exports'

/**
 * Must-not-break export-list gate (POLICIES_2026-06-28 §1): every named export in the checked-in
 * contract (`tests/contracts/public-exports.ts`) still resolves from its module.
 *
 * Import thunks are static `import()` literals (not `import(variable)`) so Vite resolves the
 * aliases at analysis time.
 */

// The TypeScript engine's package pulls in Tone.js + three on first import, which can exceed the
// default 5s timeout; the cost is paid once (module cache).
const IMPORT_TIMEOUT = 30_000
const LOADERS: Record<string, () => Promise<Record<string, unknown>>> = {
  '@latch/engine-ts': () => import('@latch/engine-ts'),
  '@/engine/defineNode': () => import('@/engine/defineNode'),
  '@/engine/defineCategory': () => import('@/engine/defineCategory'),
  '@/engine/nodeState': () => import('@/engine/nodeState'),
  '@/services/emulation/emulators': () => import('@/services/emulation/emulators'),
  '@/utils/easings': () => import('@/utils/easings'),
  '@/utils/noise': () => import('@/utils/noise'),
  '@/utils/euclidean': () => import('@/utils/euclidean'),
  '@/utils/colorRamp': () => import('@/utils/colorRamp'),
  '@/registry/components': () => import('@/registry/components'),
}

describe('public-export contract (POLICIES §1)', () => {
  // Pay the first import once, with room for a busy machine (a full run under load took >30 s for
  // the executors alone); each test below then reads the module cache.
  beforeAll(async () => {
    await Promise.all(Object.values(LOADERS).map((load) => load()))
  }, 180_000)

  it('covers every contract module with a loader', () => {
    // Guards against adding a module to the fixture without wiring its import.
    const fixtureModules = PUBLIC_EXPORT_CONTRACT.map((c) => c.module).sort()
    const loaderModules = Object.keys(LOADERS).sort()
    expect(loaderModules).toEqual(fixtureModules)
  })

  for (const { module, exports } of PUBLIC_EXPORT_CONTRACT) {
    describe(module, () => {
      it.each(exports)(
        'exports "%s"',
        async (name) => {
          const mod = await LOADERS[module]()
          expect(mod, `${module} failed to load`).toBeDefined()
          expect(
            name in mod && mod[name] !== undefined,
            `Public export "${name}" no longer resolves from "${module}". ` +
              `If this removal is intentional, update tests/contracts/public-exports.ts.`,
          ).toBe(true)
        },
        IMPORT_TIMEOUT,
      )
    })
  }
})
