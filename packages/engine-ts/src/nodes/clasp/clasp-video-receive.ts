import { defineNode } from '@/engine/defineNode'
import { lazyClaspExecutor } from '../../executors/claspRuntime'
import declaration from '@/registry/clasp/clasp-video-receive/node'

// executors/clasp/ imports Pinia stores that transitively re-enter the nodeRegistry
// glob; a static import here would form a load-time cycle (undefined executor at glob
// time). It loads on the first call instead, and is called directly after that.
const executor = lazyClaspExecutor((m) => m.claspVideoReceiveExecutor)

export default defineNode({ ...declaration, executor })
