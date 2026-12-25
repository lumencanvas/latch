import { watch, onMounted, onUnmounted } from 'vue'
import type { Node, Edge } from '@vue-flow/core'
import { useFlowsStore } from '@/stores/flows'
import { useRuntimeStore } from '@/stores/runtime'
import { getExecutionEngine } from '@/engine/ExecutionEngine'
import { builtinExecutors } from '@/engine/executors'
import { deferredNodeIds } from '@/registry/nodeRegistry'
import { collectedLifecycles } from '@/engine/nodeState'
import { audioManager } from '@/services/audio/AudioManager'
import { hostsSubflow } from '@/engine/expandGraph'

/**
 * What of a graph the engine runs, for the watch that hands edits to it: each node's id, type and
 * data, each wire's ends. Not the rest of the objects: Vue Flow writes onto the store's own nodes
 * and edges as it draws them (an edge's sourceX/Y and targetX/Y, a node's dimensions), so a deep
 * watch over them ran again for each edge drawn, and past a hundred in one render Vue stopped it
 * ("Maximum recursive updates exceeded in component <App>": Merry Main Street, opened while a flow
 * played). It also handed every drag to the engine.
 */
export function whatRuns(nodes: readonly Node[] | undefined, edges: readonly Edge[] | undefined): unknown[] {
  return [
    nodes?.map((n) => [n.id, n.type, n.data]),
    edges?.map((e) => [e.id, e.source, e.sourceHandle, e.target, e.targetHandle]),
  ]
}

/**
 * Composable for integrating the execution engine with the editor
 */
export function useExecutionEngine() {
  const flowsStore = useFlowsStore()
  const runtimeStore = useRuntimeStore()
  const engine = getExecutionEngine()

  /**
   * Register all built-in executors
   */
  function registerBuiltinExecutors() {
    for (const [nodeType, executor] of Object.entries(builtinExecutors)) {
      // A spec's `deferred` applies to built-in nodes as it does to custom ones.
      engine.registerExecutor(nodeType, executor, { deferred: deferredNodeIds.has(nodeType) })
    }
    // Drain all defineNodeState lifecycles generically (the live array is captured
    // by reference, so executors that register state on import are all covered).
    engine.registerLifecycles(collectedLifecycles())
  }

  /**
   * Update engine graph when flow changes
   */
  function syncGraph() {
    if (flowsStore.activeFlow) {
      engine.updateGraph(flowsStore.activeFlow.nodes, flowsStore.activeFlow.edges)
    }
  }

  /**
   * Start execution
   */
  async function start() {
    // Initialize audio system (requires user gesture - play button click satisfies this)
    try {
      await audioManager.initialize()
    } catch (error) {
      console.warn('[ExecutionEngine] Failed to initialize audio:', error)
    }

    syncGraph()
    engine.start()
  }

  /**
   * Stop execution
   */
  function stop() {
    engine.stop()
  }

  /**
   * Pause execution
   */
  function pause() {
    engine.pause()
  }

  /**
   * Resume execution
   */
  function resume() {
    engine.resume()
  }

  /**
   * Toggle play/pause
   */
  function toggle() {
    if (runtimeStore.isStopped) {
      start()
    } else if (runtimeStore.isRunning) {
      pause()
    } else {
      resume()
    }
  }

  /**
   * Get output value from a node
   */
  function getOutputValue(nodeId: string, portId: string): unknown {
    return engine.getOutputValue(nodeId, portId)
  }

  // Setup
  onMounted(() => {
    registerBuiltinExecutors()
  })

  /** The subflows the active flow runs (nested ones too): editing one changes what runs. */
  function referencedSubflows(): unknown[] {
    const seen = new Set<string>()
    const out: unknown[] = []
    const visit = (nodes: Array<{ data?: Record<string, unknown> }> | undefined) => {
      for (const n of nodes ?? []) {
        const id = hostsSubflow(n.data?.nodeType) ? n.data?.subflowId : undefined
        if (typeof id !== 'string' || seen.has(id)) continue
        seen.add(id)
        const sub = flowsStore.getFlowById(id)
        if (!sub) continue
        out.push(whatRuns(sub.nodes, sub.edges), sub.subflowInputs, sub.subflowOutputs)
        visit(sub.nodes)
      }
    }
    visit(flowsStore.activeFlow?.nodes)
    return out
  }

  // Watch for flow changes (and changes inside the subflows it runs) and sync to engine
  watch(
    () => [whatRuns(flowsStore.activeFlow?.nodes, flowsStore.activeFlow?.edges), ...referencedSubflows()],
    () => {
      if (runtimeStore.isRunning || runtimeStore.isPaused) {
        syncGraph()
      }
    },
    { deep: true }
  )

  // A flow marked "keep running when hidden" holds the engine awake while it plays (E10);
  // otherwise a hidden window pauses it to save power.
  let releaseBackground: (() => void) | null = null
  watch(
    () => !runtimeStore.isStopped && flowsStore.activeFlow?.runInBackground === true,
    (wanted) => {
      if (wanted && !releaseBackground) releaseBackground = engine.keepAwake('flow: keep running when hidden')
      else if (!wanted && releaseBackground) {
        releaseBackground()
        releaseBackground = null
      }
    },
    { immediate: true }
  )

  // Cleanup
  onUnmounted(() => {
    releaseBackground?.()
    releaseBackground = null
    stop()
  })

  return {
    start,
    stop,
    pause,
    resume,
    toggle,
    syncGraph,
    getOutputValue,
    engine,
  }
}
