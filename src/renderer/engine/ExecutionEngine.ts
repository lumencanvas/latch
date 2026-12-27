import type { Node, Edge } from '@vue-flow/core'
import { useRuntimeStore } from '@/stores/runtime'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { createExecutionContext, type NodeExecutorFn } from './context'
import { buildGraphIndex, readNodeInputs } from './graphIndex'
import { getOverrides } from './overrides'
import type { ConnectionCapabilityContext } from './connection'
import { nodeTrust } from '@/services/security/trust'
import type { LifecycleHooks } from './nodeState'
import type { TickerFactory } from './hiddenTicker'
import { FrameDriver } from './frameDriver'
export { shouldRenderFrame } from './frameDriver'
import { errorChanged, reportNodeError } from './errorEvents'

/** A node's name for error events: its label, else its type. */
export function errorInfo(node: Node): { node: string; type: string } {
  const data = (node.data ?? {}) as { label?: unknown; nodeType?: unknown }
  const type = typeof data.nodeType === 'string' ? data.nodeType : String(node.type ?? '')
  return { node: typeof data.label === 'string' && data.label ? data.label : type, type }
}
// Every stateful executor category now self-registers its cleanup with the engine's
// generic lifecycle loop — via defineNodeState (auto gc/dispose) or defineLifecycle
// (audio, visual, 3d, connectivity, clasp, ai, opencv, emulation, webllm: ordering-
// sensitive / marker / asymmetric teardown, wrapped behavior-identically). The engine
// hand-wires no category: subflows run as expanded nodes (engine/expandGraph.ts).
import { expandGraph, type SubflowResolver } from './expandGraph'
import { setExpandedOrigins } from '@/services/flowOfNode'
// opencv state self-registers via defineLifecycle (asymmetric marker Set + onStart reset) — generic loop.

/**
 * Largest delta (seconds) a single frame may report. Caps the time spike that
 * would otherwise occur after the tab was backgrounded, a breakpoint paused
 * execution, or the machine slept — preventing time/LFO/physics nodes from
 * jumping forward by seconds in one frame.
 */
export const MAX_FRAME_DELTA = 0.25

/** Pure delta clamp — see {@link MAX_FRAME_DELTA}. */
export function clampDelta(deltaSeconds: number, max: number = MAX_FRAME_DELTA): number {
  return deltaSeconds > max ? max : deltaSeconds
}

/**
 * Result of executing a node
 */
export interface ExecutionResult {
  nodeId: string
  outputs: Map<string, unknown>
  error?: Error
  duration: number
}

/**
 * What one executor call came to (`callExecutor`): it ran, or a deferred node served its cached
 * outputs (in flight, or just set going), or the run it belonged to was stopped while it awaited.
 */
export type ExecutorOutcome =
  | { kind: 'ran'; outputs: Map<string, unknown> }
  | { kind: 'cached'; outputs: Map<string, unknown> }
  | { kind: 'stale'; outputs: Map<string, unknown> }

/** What a node's executor is given besides its id and definition (`ExecutionContextData`). */
export type ExecutorInput = Omit<import('./context').ExecutionContextData, 'nodeId' | 'definition'>

// The executor context (types, factory, port coercion) lives in ./context; re-exported here.
export { createExecutionContext, coerceToPortType } from './context'
export { wiredOrTyped } from './wiredOrTyped'
export type { ExecutionContext, ExecutionContextData, NodeExecutorFn } from './context'

const NO_WIRED_OUTPUTS: ReadonlySet<string> = new Set()

/** On each node a wiring loop keeps from running (graphIndex's run order leaves them out). */
const ON_A_LOOP = "Not running: it's on a wiring loop, or after one. Take out a wire of the loop, or carry the value with Send and Receive."

/** A definition's number and slider controls, by id (kept per definition: read every frame). */
const numericControls = new WeakMap<NodeDefinition, ReadonlySet<string>>()
function numericControlIds(def: NodeDefinition): ReadonlySet<string> {
  let ids = numericControls.get(def)
  if (!ids) {
    ids = new Set(def.controls.filter((c) => c.type === 'number' || c.type === 'slider').map((c) => c.id))
    numericControls.set(def, ids)
  }
  return ids
}

/**
 * A number or slider saved blank holds no number: it runs on its default, like an emptied field
 * (which is saved unset). Files and player links from 1.9–1.10.1 blanked Max Tokens this way.
 */
const isBlankNumber = (def: NodeDefinition | undefined, key: string, value: unknown): boolean =>
  typeof value === 'string' && value.trim() === '' && !!def?.controls && numericControlIds(def).has(key)

/** Built-ins' executors that aren't in the app: fetched together when a graph first needs one. */
export interface ExecutorSource {
  has(type: string): boolean
  /** The types whose executor doesn't hold the frame up. */
  readonly deferred: ReadonlySet<string>
  load(): Promise<Readonly<Record<string, NodeExecutorFn>>>
}

/** On each node whose executor couldn't be fetched. */
const NOT_FETCHED = "Not running: its TypeScript code couldn't be fetched. Check the connection, then press Stop and Play."

/**
 * Execution engine for running flow graphs
 */
export class ExecutionEngine {
  protected nodes: Node[] = []
  protected nodeById: Map<string, Node> = new Map()
  /** Where subflow instances find their subflow (the flows store, unless a test sets one). */
  protected subflowResolver: SubflowResolver = (id) => {
    // Only subflows: a crafted id naming a main flow would run that whole flow inside another.
    const f = useFlowsStore().getFlowById(id)
    return f?.isSubflow ? f : undefined
  }
  /** Expanded node id → the node in its subflow (writes back go there). */
  protected expandedOrigin: ReadonlyMap<string, { flowId: string; nodeId: string }> = new Map()
  /** target node id → the edges into it (every frame reads a node's inputs through this). */
  private edgesByTarget: Map<string, Edge[]> = new Map()
  /** Each visible instance's output ports → the expanded Subflow Output node behind each. */
  private instanceOutputs: Map<string, Map<string, string>> = new Map()
  /** Each visible instance's expanded nodes, for surfacing an error inside it on the instance. */
  private instanceMembers: Map<string, string[]> = new Map()
  private executionOrder: string[] = []
  /** source nodeId -> its output port ids that have a wire (ExecutionContext.connectedOutputs). */
  protected wiredOutputs: Map<string, Set<string>> = new Map()

  // --- Deferred (fire-and-latch) async execution (Phase 2) ---
  /**
   * Node types whose async executor should NOT block the frame: the engine kicks
   * off the work, serves the last cached outputs immediately, and applies the
   * result when it resolves. Intended for long, occasionally-triggered I/O
   * (HTTP, heavy generative inference) — NOT per-frame async nodes like MediaPipe
   * or webcam, which intentionally await their result each frame. Empty by
   * default (no behavior change until a type is opted in).
   */
  protected deferredNodeTypes: Set<string> = new Set()
  /** Deferred opt-ins for DYNAMICALLY-registered node types (custom/user nodes), kept separate
   * from the built-in `deferredNodeTypes` so `setDeferredNodeTypes` can't wipe them. Populated via
   * `registerExecutor(type, exec, { deferred })`. */
  protected dynamicDeferredNodeTypes: Set<string> = new Set()
  /** Deferred node ids with an async op currently in flight (prevents request storms). */
  protected inFlightAsync: Set<string> = new Set()
  /** Whether late async results may still be applied (false after stop()). */
  protected acceptAsyncResults: boolean = true
  protected nodeOutputs: Map<string, Map<string, unknown>> = new Map()
  protected executors: Map<string, NodeExecutorFn> = new Map()
  /** Where the rest of the built-ins' executors come from; null once they're here. */
  private source: ExecutorSource | null = null
  private fetching: Promise<void> | null = null
  /** The run in which fetching them failed: tried again in the next. */
  private fetchFailedIn = -1
  protected startTime: number = 0
  protected lastFrameTime: number = 0
  protected frameCount: number = 0
  protected runtimeStore = useRuntimeStore()
  protected nodesStore = useNodesStore()
  /**
   * Generic per-node-state lifecycles (from `defineNodeState`), drained alongside
   * the legacy hardcoded `gc*`/`disposeAll*` calls. Empty until
   * `registerLifecycles()` is called, so this is a no-op until a consumer exists.
   */
  protected lifecycles: readonly LifecycleHooks[] = []

  /** The rAF loop, FPS cap, hidden-page driving and keep-awake holds (engine/frameDriver.ts). */
  private driver = new FrameDriver({
    isRunning: () => this.runtimeStore.isRunning,
    generation: () => this.runGeneration,
    executeFrame: (gen) => this.executeFrame(gen),
    resetFrameTime: () => { this.lastFrameTime = 0 },
  })
  /**
   * Bumped by start() and stop(). A frame, a node or a deferred result from an earlier run checks it
   * and stops: without it a node still awaiting (a model, a camera frame) when Stop was pressed came
   * back to run everything after it, re-creating what Stop had just disposed (a synth kept sounding),
   * and a frame that never finished blocked every later run.
   */
  protected runGeneration = 0

  /**
   * Register a node executor. `opts.deferred` lets a DYNAMICALLY-registered node type (a custom/user
   * node loaded at runtime) opt into fire-and-latch async, as a built-in does from its `defineNode`
   * spec via `deferredNodeTypes`; this is the runtime path.
   */
  registerExecutor(nodeType: string, executor: NodeExecutorFn, opts?: { deferred?: boolean }): void {
    this.executors.set(nodeType, executor)
    if (opts?.deferred) this.dynamicDeferredNodeTypes.add(nodeType)
    else this.dynamicDeferredNodeTypes.delete(nodeType)
  }

  /**
   * Unregister a node executor
   */
  unregisterExecutor(nodeType: string): void {
    this.executors.delete(nodeType)
    this.dynamicDeferredNodeTypes.delete(nodeType)
  }

  /** The built-ins' executors that are fetched when needed. One registered here already is kept. */
  provideExecutors(source: ExecutorSource): void {
    this.source = source
  }

  /**
   * Before a frame: fetches the executors, if a node of `nodes` needs one of them. Undefined when
   * there is nothing to wait for.
   */
  protected fetchExecutors(nodes: Iterable<Node>): Promise<void> | undefined {
    const source = this.source
    if (!source || this.fetchFailedIn === this.runGeneration) return undefined
    const wanting: string[] = []
    for (const n of nodes) if (this.awaitsExecutor(n.data?.nodeType)) wanting.push(n.id)
    if (!wanting.length) return undefined
    this.fetching ??= source.load().then(
      (executors) => {
        for (const [type, executor] of Object.entries(executors)) {
          if (!this.executors.has(type)) this.registerExecutor(type, executor, { deferred: source.deferred.has(type) })
        }
        this.source = null
      },
      (e) => {
        console.error("[LATCH] The TypeScript engine's nodes couldn't be fetched.", e)
        this.fetchFailedIn = this.runGeneration
        for (const id of wanting) this.runtimeStore.nodeMetrics.setError(id, NOT_FETCHED)
      },
    ).finally(() => { this.fetching = null })
    return this.fetching
  }

  private awaitsExecutor(type: unknown): boolean {
    return typeof type === 'string' && !this.executors.has(type) && !!this.source?.has(type)
  }

  /**
   * Register the generic per-node-state lifecycles (from `collectedLifecycles()`).
   * Stored by reference so late `defineNodeState` registrations are still seen; the
   * engine never imports `nodeState` itself, keeping it free of that dependency.
   */
  registerLifecycles(hooks: readonly LifecycleHooks[]): void {
    this.lifecycles = hooks
  }

  /** Where subflow instances find their subflow (tests; the app uses the flows store). */
  setSubflowResolver(resolve: SubflowResolver): void {
    this.subflowResolver = resolve
  }

  /**
   * Update the graph (nodes and edges). Subflow instances are expanded into their nodes here,
   * once per graph change (engine/expandGraph.ts); the frame loop only ever sees a flat graph.
   */
  updateGraph(visibleNodes: Node[], visibleEdges: Edge[]): void {
    const expanded = expandGraph(visibleNodes, visibleEdges, this.subflowResolver)
    const nodes = expanded.nodes
    const edges = expanded.edges
    this.instanceOutputs = expanded.instanceOutputs
    this.expandedOrigin = expanded.origin
    setExpandedOrigins(expanded.origin)
    this.instanceMembers = new Map()
    for (const [id, instance] of expanded.owner) {
      const list = this.instanceMembers.get(instance)
      if (list) list.push(id)
      else this.instanceMembers.set(instance, [id])
    }

    // Valid ids for GC: every node that runs, plus the visible instances (their metrics).
    const validNodeIds = new Set(nodes.map(n => n.id))
    for (const instance of this.instanceOutputs.keys()) validNodeIds.add(instance)

    // If we had previous nodes, GC any that were removed
    if (this.nodes.length > 0) {
      const previousNodeIds = new Set(this.nodes.map(n => n.id))
      const hasRemovedNodes = [...previousNodeIds].some(id => !validNodeIds.has(id))

      if (hasRemovedNodes) {
        // Clean up node metrics for deleted nodes
        this.runtimeStore.gcNodeMetrics(validNodeIds)
        // Generic defineNodeState / defineLifecycle cleanup.
        for (const l of this.lifecycles) l.gc(validNodeIds)
      }
    }

    this.nodes = nodes
    const index = buildGraphIndex(nodes, edges, (e, byId) => this.intoFeedbackInput(e, byId))
    this.nodeById = index.nodeById
    this.edgesByTarget = index.edgesByTarget
    this.wiredOutputs = index.wiredOutputs
    this.executionOrder = index.executionOrder
    // A node on a wiring loop, or after one, never runs: say so on the node, not only in the console.
    if (this.executionOrder.length < nodes.length) {
      const ordered = new Set(this.executionOrder)
      for (const n of nodes) {
        if (ordered.has(n.id)) continue
        this.runtimeStore.nodeMetrics.record(n.id, { softError: ON_A_LOOP })
        if (errorChanged(n.id, ON_A_LOOP)) reportNodeError(n.id, ON_A_LOOP, errorInfo(n))
      }
    }
  }

  /** Whether a wire goes into an input its node declares `feedback` (see PortDefinition). */
  private intoFeedbackInput(edge: Edge, nodeById: ReadonlyMap<string, Node>): boolean {
    const type = nodeById.get(edge.target)?.data?.nodeType as string | undefined
    const def = type ? this.nodesStore.getDefinition(type) : undefined
    return !!def?.inputs.some((p) => p.id === edge.targetHandle && p.feedback)
  }

  /** A node's inputs, read from its wires (engine/graphIndex.ts). */
  private getNodeInputs(nodeId: string): Map<string, unknown> {
    const targetType = this.nodeById.get(nodeId)?.data?.nodeType as string | undefined
    const targetDef = targetType ? this.nodesStore.getDefinition(targetType) : undefined
    return readNodeInputs(this.edgesByTarget.get(nodeId) ?? [], this.nodeOutputs, targetDef)
  }

  /**
   * Execute a single node
   */
  private async executeNode(node: Node, deltaTime: number, gen = this.runGeneration): Promise<ExecutionResult> {
    const startTime = performance.now()
    const nodeType = node.data?.nodeType as string
    // Resolve the definition from the embedded copy if present (legacy/new nodes
    // still carry one), else from the registry by type. The `.latch` v2 format
    // drops the stale embedded definition (FILE_FORMAT_SPEC), so imported flows
    // rely on registry resolution to populate control defaults below.
    const definition =
      (node.data?.definition as NodeDefinition | undefined) ?? this.nodesStore.getDefinition(nodeType)

    // Get executor
    const executor = this.executors.get(nodeType)
    if (!executor) {
      return {
        nodeId: node.id,
        outputs: new Map(),
        duration: 0,
      }
    }

    // Build context
    // Controls are stored directly in node.data, not in node.data.controls
    // Start with defaults from definition, then override with actual values
    const controlEntries: [string, unknown][] = []

    // First, populate defaults from definition
    if (definition?.controls) {
      for (const control of definition.controls) {
        if (control.default !== undefined) {
          controlEntries.push([control.id, control.default])
        }
      }
    }

    // Then override with actual node.data values
    const controlMap = new Map(controlEntries)
    if (node.data) {
      for (const [key, value] of Object.entries(node.data)) {
        // Exclude metadata fields. An unset value (an emptied number field) leaves the default in
        // place, as it would after a save and reload (JSON drops undefined).
        if (value !== undefined && key !== 'label' && key !== 'nodeType' && key !== 'definition' && !isBlankNumber(definition, key, value)) {
          controlMap.set(key, value)
        }
      }
    }
    // Runtime overrides (E12) on top: a morph or MIDI CC moving a control without touching the store.
    const overrides = getOverrides(node.id)
    if (overrides) for (const [key, value] of overrides) if (!isBlankNumber(definition, key, value)) controlMap.set(key, value)

    try {
      const outcome = await this.callExecutor(node, nodeType, definition, executor, {
        inputs: this.getNodeInputs(node.id),
        controls: controlMap,
        deltaTime,
        totalTime: (performance.now() - this.startTime) / 1000,
        frameCount: this.frameCount,
        connectedOutputs: this.wiredOutputs.get(node.id) ?? NO_WIRED_OUTPUTS,
        overrides,
      }, gen)
      const outputs = outcome.outputs
      if (outcome.kind === 'cached') return { nodeId: node.id, outputs, duration: performance.now() - startTime }
      // Stopped (or restarted) while it ran: its results belong to a run that is over.
      if (outcome.kind === 'stale') return { nodeId: node.id, outputs, duration: performance.now() - startTime }
      this.nodeOutputs.set(node.id, outputs)

      // Handle special executor outputs for dynamic port updates
      // These allow executors to signal node data changes (e.g., shader preset selection)
      this.handleSpecialOutputs(node.id, outputs)

      // Surface a soft error (an `error`/`_error` output) on the node badge.
      // Executors report recoverable/steady-state failures this way — e.g. a model
      // that isn't loaded yet — instead of throwing. The public `error` port wins,
      // but ONLY when it's a non-empty string; an empty/absent/non-string `error`
      // falls back to the legacy internal `_error` (so a node that emits `error:''`
      // every frame — e.g. the texture-render AI nodes — can't shadow a real
      // `_error` transient). Unlike a thrown error this does not push to errors[]
      // or bump errorCount; it only drives the badge and clears on the next clean frame.
      const publicError = outputs.get('error')
      const softErrorValue =
        typeof publicError === 'string' && publicError !== '' ? publicError : outputs.get('_error')
      const softError =
        typeof softErrorValue === 'string' && softErrorValue !== '' ? softErrorValue : null

      // Update runtime metrics
      this.runtimeStore.nodeMetrics.record(node.id, {
        lastExecutionTime: performance.now() - startTime,
        outputs,
        softError,
      })
      if (errorChanged(node.id, softError)) reportNodeError(node.id, softError, errorInfo(node))

      return {
        nodeId: node.id,
        outputs,
        duration: performance.now() - startTime,
      }
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error))

      this.runtimeStore.addError({
        nodeId: node.id,
        message: err.message,
        timestamp: Date.now(),
      })
      const thrown = err.message || 'error'
      if (errorChanged(node.id, thrown)) reportNodeError(node.id, thrown, errorInfo(node))

      return {
        nodeId: node.id,
        outputs: new Map(),
        error: err,
        duration: performance.now() - startTime,
      }
    }
  }

  /**
   * Call a node's executor once with what it's given: its context (the capability context from
   * the registry's definition), the deferred path for a fire-and-latch type. It answers at once
   * when the executor did, else with a promise. What it gave is the caller's to keep (`executeNode` records it; the browser's Rust
   * core takes it back). Throws what the executor threw.
   */
  protected callExecutor(
    node: Node,
    nodeType: string,
    definition: NodeDefinition | undefined,
    executor: NodeExecutorFn,
    input: ExecutorInput,
    gen: number,
  ): ExecutorOutcome | Promise<ExecutorOutcome> {
    // Capability context (SECURITY_MODEL step 2) resolved from the AUTHORITATIVE registry
    // definition — never the node's embedded copy — so a community node can't spoof its
    // trust tier or fabricate protocol declarations via its saved flow.
    const registryDef = this.nodesStore.getDefinition(nodeType)
    const capabilityContext: ConnectionCapabilityContext = Object.freeze({
      nodeType,
      // Fail CLOSED: a running node whose registry definition is missing is treated as
      // `community` (most restrictive), never `core` — so the invariant "executor exists ⇒
      // trusted registry def" can't be inverted into a trust-escalation if it's ever broken.
      trust: registryDef ? nodeTrust(registryDef) : 'community',
      declaredProtocols: Object.freeze((registryDef?.connections ?? []).map((c) => c.protocol)),
    })

    const context = createExecutionContext({ nodeId: node.id, definition: definition!, ...input }, capabilityContext)

    const isDeferred = this.deferredNodeTypes.has(nodeType) || this.dynamicDeferredNodeTypes.has(nodeType)

    // Deferred (fire-and-latch) path for long-latency async node types: never
    // block the frame and never re-fire while an op is in flight (no request
    // storm), serving the last cached outputs until the result lands.
    if (isDeferred && this.inFlightAsync.has(node.id)) {
      return { kind: 'cached', outputs: this.stableCachedOutputs(node.id) }
    }

    // Call the executor once.
    const result = executor(context)

    if (isDeferred && result instanceof Promise) {
      this.inFlightAsync.add(node.id)
      result
        .then((resolved) => { if (gen === this.runGeneration) this.applyDeferredResult(node.id, resolved) })
        .catch((err) => { if (gen === this.runGeneration) this.handleDeferredError(node.id, err) })
        // Only this run's marker: a request from before Stop → Play must not clear the new one.
        .finally(() => { if (gen === this.runGeneration) this.inFlightAsync.delete(node.id) })
      return { kind: 'cached', outputs: this.stableCachedOutputs(node.id) }
    }

    const done = (outputs: Map<string, unknown>): ExecutorOutcome => ({ kind: gen === this.runGeneration ? 'ran' : 'stale', outputs })
    return result instanceof Promise ? result.then(done) : done(result)
  }

  /**
   * Handle special executor outputs that trigger node data updates
   * These are outputs prefixed with _ that signal the engine to update the node
   */
  protected handleSpecialOutputs(nodeId: string, outputs: Map<string, unknown>): void {
    const flowsStore = useFlowsStore()
    const updates: Record<string, unknown> = {}
    let hasUpdates = false

    // Check for dynamic inputs update (shader nodes)
    if (outputs.has('_dynamicInputs')) {
      updates._dynamicInputs = outputs.get('_dynamicInputs')
      hasUpdates = true
    }

    // Check for dynamic controls update (shader nodes)
    if (outputs.has('_dynamicControls')) {
      updates._dynamicControls = outputs.get('_dynamicControls')
      hasUpdates = true
    }

    // Check for dynamic outputs update (dispatch node)
    if (outputs.has('_dynamicOutputs')) {
      updates._dynamicOutputs = outputs.get('_dynamicOutputs')
      hasUpdates = true
    }

    // Check for preset code update (shader nodes)
    if (outputs.has('_preset_code')) {
      updates.code = outputs.get('_preset_code')
      hasUpdates = true
    }

    // Check for control value updates (e.g., auto-populated fields)
    if (outputs.has('_controlUpdates')) {
      const controlUpdates = outputs.get('_controlUpdates') as Record<string, unknown>
      if (controlUpdates && typeof controlUpdates === 'object') {
        Object.assign(updates, controlUpdates)
        hasUpdates = true
      }
    }

    // Apply updates if any: to the node itself, or for a node running inside a subflow instance,
    // to that node in its subflow (it would otherwise be lost: no flow has an `instance/inner` node).
    if (hasUpdates) {
      const from = this.expandedOrigin.get(nodeId)
      if (from) flowsStore.updateNodeDataInFlow(from.flowId, from.nodeId, updates)
      else flowsStore.updateNodeData(nodeId, updates)
    }
  }

  /**
   * Execute one frame of the graph
   */
  async executeFrame(gen = this.runGeneration): Promise<void> {
    const fetching = this.fetchExecutors(this.nodes)
    if (fetching) {
      await fetching
      if (gen !== this.runGeneration) return
    }
    const now = performance.now()
    const rawDelta = this.lastFrameTime > 0 ? (now - this.lastFrameTime) / 1000 : 1 / 60
    const deltaTime = clampDelta(rawDelta)
    this.lastFrameTime = now
    this.frameCount++
    for (const l of this.lifecycles) l.beginFrame?.()

    // Snapshot execution order and the node lookup to prevent race conditions
    // if updateGraph() is called during execution. updateGraph() replaces
    // nodeById wholesale (never mutates in place), so capturing the reference
    // is a consistent snapshot.
    const executionOrderSnapshot = [...this.executionOrder]
    const nodeByIdSnapshot = this.nodeById

    // Every node in topological order, every frame.
    for (const nodeId of executionOrderSnapshot) {
      if (gen !== this.runGeneration) return // stopped mid-frame: run nothing more
      // Deleted, or its flow switched away, while this frame awaited an earlier node: running it
      // now would re-create what the graph change just released.
      if (this.nodeById !== nodeByIdSnapshot && !this.nodeById.has(nodeId)) continue
      const node = nodeByIdSnapshot.get(nodeId)
      if (node) await this.executeNode(node, deltaTime, gen)
    }
    if (gen !== this.runGeneration) return

    // End-of-frame hooks (messaging change-flag reset, etc.) via the generic loop.
    for (const l of this.lifecycles) l.endFrame?.()

    this.foldSubflowInstances()

    // Update FPS
    this.runtimeStore.updateFps(deltaTime)
  }

  /**
   * Show what ran inside each visible subflow instance on the instance itself: its output ports'
   * values (from the Subflow Output nodes) and the first error of a node inside it. The editor only
   * draws the instance; the expanded nodes have ids it never renders.
   */
  private foldSubflowInstances(): void {
    for (const [instance, ports] of this.instanceOutputs) {
      const outputs = new Map<string, unknown>()
      for (const [portId, outNode] of ports) {
        const v = this.nodeOutputs.get(outNode)?.get('value')
        if (v !== undefined) outputs.set(portId, v)
      }
      this.nodeOutputs.set(instance, outputs)
      const softError = this.firstInnerError(this.instanceMembers.get(instance) ?? [])
      this.runtimeStore.nodeMetrics.record(instance, { outputs, softError })
    }
    // A Replicator shows its own outputs (it runs): only the first error inside its copies is folded.
    for (const [owner, members] of this.instanceMembers) {
      if (this.instanceOutputs.has(owner)) continue
      this.runtimeStore.nodeMetrics.record(owner, { softError: this.firstInnerError(members) })
    }
  }

  /** The first error among `members` (nodes run inside an instance), as "<node>: <error>"; null if none. */
  private firstInnerError(members: Iterable<string>): string | null {
    for (const id of members) {
      const err = this.runtimeStore.getNodeMetrics(id)?.lastError
      if (err) {
        const inner = this.nodeById.get(id)
        return `${inner ? errorInfo(inner).node : id}: ${err}`
      }
    }
    return null
  }

  /**
   * Opt node types into fire-and-latch (non-blocking) execution. Use only for
   * long, occasionally-triggered async work (HTTP, heavy inference) — never for
   * per-frame async nodes (MediaPipe, webcam) that rely on awaited results.
   */
  setDeferredNodeTypes(types: Iterable<string>): void {
    this.deferredNodeTypes = new Set(types)
  }

  getDeferredNodeTypes(): ReadonlySet<string> {
    return this.deferredNodeTypes
  }

  /**
   * Last resolved outputs for a deferred node, persisting a STABLE empty map
   * until the first result.
   */
  protected stableCachedOutputs(id: string): Map<string, unknown> {
    let cached = this.nodeOutputs.get(id)
    if (!cached) {
      cached = new Map<string, unknown>()
      this.nodeOutputs.set(id, cached)
    }
    return cached
  }

  /** Apply a deferred async result that resolved out-of-band (between frames). */
  protected applyDeferredResult(id: string, outputs: Map<string, unknown>): void {
    // The promise may resolve after stop() or after the node was removed — drop it.
    if (!this.acceptAsyncResults || !this.nodeById.has(id)) return
    this.nodeOutputs.set(id, outputs)
    this.handleSpecialOutputs(id, outputs)
    this.runtimeStore.nodeMetrics.record(id, {
      lastExecutionTime: 0,
      outputs,
    })
  }

  protected handleDeferredError(id: string, err: unknown): void {
    if (!this.acceptAsyncResults || !this.nodeById.has(id)) return
    const e = err instanceof Error ? err : new Error(String(err))
    this.runtimeStore.addError({ nodeId: id, message: e.message, timestamp: Date.now() })
  }

  /**
   * Start the execution loop
   */
  start(): void {
    if (this.runtimeStore.isRunning) return

    this.runGeneration++
    this.driver.releaseFrame()
    this.startTime = performance.now()
    this.driver.resetFrameTiming()
    this.frameCount = 0
    // Clear stale outputs from previous execution
    this.nodeOutputs.clear()
    this.inFlightAsync.clear()
    this.acceptAsyncResults = true
    // ai + opencv un-flag their disposed-node markers here via their defineLifecycle
    // onStart hooks (stop→restart guard) — drained by the generic loop below.
    for (const l of this.lifecycles) l.onStart?.()
    this.runtimeStore.start()

    this.driver.run()
  }

  /**
   * Keep the engine running while the page is hidden, until the returned release is called.
   * Output windows, recorders and schedules hold this; the reason is for diagnostics.
   */
  keepAwake(reason: string): () => void {
    return this.driver.keepAwake(reason)
  }

  /** What is keeping the engine awake while hidden (empty = it pauses when hidden). */
  getKeepAwakeReasons(): string[] {
    return this.driver.getKeepAwakeReasons()
  }

  /**
   * Run one frame now, for a visible output window's animation frame while the editor is
   * hidden. A no-op while the editor's own loop is running (or stopped/paused), so a window
   * can call it on every frame.
   */
  tick(now: number = performance.now()): Promise<void> {
    return this.driver.tick(now)
  }

  /** Run one frame now, from an XR session's loop (it replaces the page's while presenting). */
  drive(now: number = performance.now()): Promise<void> {
    return this.driver.drive(now)
  }

  /** Test seam: replace the hidden-page clock. */
  setHiddenTickerFactory(factory: TickerFactory): void {
    this.driver.setHiddenTickerFactory(factory)
  }

  /**
   * Set the target frame rate. 0 (default) runs uncapped at the display refresh
   * rate. A positive value throttles execution — useful on battery/mobile.
   */
  setTargetFps(fps: number): void {
    this.driver.setTargetFps(fps)
  }

  /** Current target fps (0 = uncapped). */
  getTargetFps(): number {
    return this.driver.getTargetFps()
  }

  /**
   * Stop the execution loop
   */
  stop(): void {
    this.runGeneration++
    this.driver.stop()
    this.runtimeStore.stop()
    this.nodeOutputs.clear()
    // Stop accepting any in-flight async results that resolve after this point.
    this.acceptAsyncResults = false
    this.inFlightAsync.clear()
    this.frameCount = 0

    // Clean up all executor state to prevent memory leaks and stop audio: every category
    // (audio, visual, 3d, connectivity, clasp, ai, opencv, emulation, webllm, and every
    // defineNodeState store, subflow nodes' included) is disposed by the generic lifecycle loop.
    for (const l of this.lifecycles) l.disposeAll()
  }

  /**
   * Pause the execution loop
   */
  pause(): void {
    // User-initiated: a tab focus change mustn't resume execution behind the user's back.
    this.driver.pause()
    this.runtimeStore.pause()
  }

  /**
   * Resume the execution loop
   */
  resume(): void {
    if (!this.runtimeStore.isPaused) return

    this.runtimeStore.resume()
    this.driver.resume()
  }

  /**
   * Get current output value for a node port
   */
  getOutputValue(nodeId: string, portId: string): unknown {
    return this.nodeOutputs.get(nodeId)?.get(portId)
  }

  /**
   * Get all outputs for a node
   */
  getNodeOutputs(nodeId: string): Map<string, unknown> | undefined {
    return this.nodeOutputs.get(nodeId)
  }

  /**
   * Get texture output for a node (direct access for display components)
   * This bypasses Vue reactivity issues with Object.fromEntries()
   */
  getNodeTexture(nodeId: string): unknown {
    const outputs = this.nodeOutputs.get(nodeId)
    if (!outputs) return null

    // Try common texture output names
    return outputs.get('texture') ?? outputs.get('_input_texture') ?? outputs.get('_display') ?? null
  }

  /**
   * Get all node outputs as Map (preserves texture references)
   * Use this instead of nodeMetrics.outputValues for texture access
   */
  getAllNodeOutputs(): Map<string, Map<string, unknown>> {
    return this.nodeOutputs
  }

  /**
   * Check if execution engine has outputs for a node
   */
  hasNodeOutputs(nodeId: string): boolean {
    return this.nodeOutputs.has(nodeId)
  }
}

// Singleton instance
let engineInstance: ExecutionEngine | null = null
/** What makes the engine: the TypeScript one, unless the app asked for the Rust core (engine/hybrid). */
let makeEngine: () => ExecutionEngine = () => new ExecutionEngine()

/** Make the app's engine with this, from the first `getExecutionEngine()` on (set before it). */
export function setEngineFactory(make: () => ExecutionEngine): void {
  makeEngine = make
}

export function getExecutionEngine(): ExecutionEngine {
  if (!engineInstance) {
    engineInstance = makeEngine()
  }
  return engineInstance
}
