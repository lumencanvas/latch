/**
 * What an engine needs of the app around it. It's handed this when it's made and imports no store, so
 * it can run a flow in anything that has these. The app's own is `stores/engineApp.ts`.
 */
import type { NodeDefinition } from './nodeDefinition'

type Runtime = ReturnType<typeof import('@/stores/runtime').useRuntimeStore>
type Flows = ReturnType<typeof import('@/stores/flows').useFlowsStore>

export interface EngineApp {
  /** Whether the flow plays, and where each frame's outputs, times and errors go. */
  readonly runtime: Pick<
    Runtime,
    | 'isRunning' | 'isPaused' | 'start' | 'stop' | 'pause' | 'resume'
    | 'nodeMetrics' | 'getNodeMetrics' | 'gcNodeMetrics' | 'updateFps' | 'addError'
  >
  /** The flows: the open one, the subflows it runs, and what a node writes back to itself. */
  readonly flows: Pick<Flows, 'activeFlow' | 'getFlowById' | 'updateNodeData' | 'updateNodeDataInFlow'>
  /** A node type's definition. */
  definition(type: string): NodeDefinition | undefined
}
