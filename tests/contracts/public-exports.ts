/**
 * Must-not-break public-export contract (POLICIES_2026-06-28 §1).
 *
 * A *checked-in fixture*, not a test: the named exports something outside the module's own tests
 * depends on. `tests/unit/contracts/public-exports.test.ts` asserts every name still resolves.
 * Adding or removing an entry is a deliberate, reviewed change.
 *
 * What a unit test imports by name guards itself, so it isn't listed.
 */

export interface ExportContract {
  /** Module specifier exactly as a public consumer imports it. */
  module: string
  /** Named exports that MUST resolve (be defined) from `module`. */
  exports: string[]
}

export const PUBLIC_EXPORT_CONTRACT: ExportContract[] = [
  // The TypeScript engine's nodes: what an engine takes from the package.
  { module: '@latch/engine-ts', exports: ['nodes', 'executors'] },
  // What a node, a category and per-node state are declared with.
  { module: '@/engine/defineNode', exports: ['defineNode', 'defineNodes'] },
  { module: '@/engine/defineCategory', exports: ['defineCategory'] },
  { module: '@/engine/nodeState', exports: ['defineNodeState', 'defineLifecycle'] },
  // EmulatorNode.vue registers its emulator with these.
  { module: '@/services/emulation/emulators', exports: ['registerEmulatorNode', 'unregisterEmulator', 'getEmulatorLoader'] },
  // The preview components draw with these.
  { module: '@/utils/easings', exports: ['EASINGS'] },
  { module: '@/utils/noise', exports: ['fbmNoise'] },
  { module: '@/utils/euclidean', exports: ['bjorklund'] },
  { module: '@/utils/colorRamp', exports: ['PALETTES', 'sampleStops'] },
  // The custom-node id list the flows store depends on.
  { module: '@/registry/components', exports: ['CUSTOM_NODE_TYPE_IDS'] },
]
