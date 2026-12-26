/**
 * What each Workstation the Rust core plays is playing. Export WAV is a button of the page's, so
 * it reads a core's node's band here; a TypeScript one's is the manager's own.
 */
import { defineNodeState } from '@/engine/nodeState'
import type { WorkstationConfig } from './workstationManager'

export const playedByCore = defineNodeState<WorkstationConfig>({ label: 'workstation-played-by-core' })
