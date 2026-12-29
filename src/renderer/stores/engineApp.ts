import type { EngineApp } from '@/engine/app'
import { useFlowsStore } from './flows'
import { useNodesStore } from './nodes'
import { useRuntimeStore } from './runtime'

/** What this app gives its engine: the stores. */
export function engineApp(): EngineApp {
  const runtime = useRuntimeStore()
  const nodes = useNodesStore()
  return {
    runtime,
    get flows() { return useFlowsStore() },
    definition: (type) => nodes.getDefinition(type),
  }
}
