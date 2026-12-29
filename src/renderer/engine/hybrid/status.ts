/**
 * Which engine runs the frames, for the status bar: the Rust core once it has attached, the
 * TypeScript engine until then, without it, or after it failed (HybridEngine sets these).
 */
import { ref, shallowRef } from 'vue'

export type EngineInUse = 'ts' | 'rust'

/** The engine running the frames now. */
export const engineInUse = ref<EngineInUse>('ts')

/** The node types the core can run itself (none until it has loaded). */
export const coreTypes = shallowRef<ReadonlySet<string>>(new Set())
