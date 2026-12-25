/**
 * Which engine runs the frames, for the status bar: the Rust core once it has attached, the
 * TypeScript engine until then, without it, or after it failed (HybridEngine sets these).
 */
import { ref } from 'vue'

export type EngineInUse = 'ts' | 'rust'

/** The engine running the frames now. */
export const engineInUse = ref<EngineInUse>('ts')

/** How many node types the core runs itself (0 until it has loaded). */
export const coreTypeCount = ref(0)
