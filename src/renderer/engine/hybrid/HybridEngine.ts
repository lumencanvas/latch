/**
 * The engine with the Rust core running the frame (docs/agents/plans/BROWSER_CORE_2026-12-24.md).
 *
 * The core runs the graph in run order: its own nodes (math, logic, timing, data and the rest
 * that need no host, `Core.types()`) in Rust, and at each other node it stops and hands the node
 * out; the node's TypeScript executor runs as `ExecutionEngine` runs it (`callExecutor`) and its
 * outputs go back. Built-in and custom TypeScript nodes run unchanged, beside Rust ones.
 *
 * What the editor reads stays where it was: outputs (`getNodeOutputs`), the runtime store's
 * metrics and badges, the errors log, overrides, node data. After each frame the core's are
 * mirrored there. Until the core is loaded, or with none built, this is the TypeScript engine.
 */
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine, clampDelta, errorInfo } from '../ExecutionEngine'
import { allOverrides, clearOverride, overridesVersion, setOverride } from '../overrides'
import { errorChanged, reportNodeError } from '../errorEvents'
import { pressedNodes, pendingPresses, takePress } from '../nodePresses'
import { hostsSubflow } from '../expandGraph'
import { flowStateToDoc } from '@/services/flowDoc'
import * as fileFormat from '@/services/fileFormat'
import { useFlowsStore, type FlowState } from '@/stores/flows'
import type { NodeDefinition } from '@/stores/nodes'
import type { Core, CoreCall, CoreJournal, CoreModule } from './core'
import { loadCore } from './core'

/** Said once a page: which engine runs. */
let announced = false

/** The running flow's id in the document the core loads (a subflow's id is its own). */
const RUNNING = '__latch_running'

type Ran = { kind: 'ran'; outputs: Map<string, unknown>; ms: number } | { kind: 'threw'; message: string } | { kind: 'skip' } | { kind: 'stale' }

export class HybridEngine extends ExecutionEngine {
  private mod: CoreModule | null = null
  private core: Core | null = null
  /** The types the core runs itself. */
  private native: ReadonlySet<string> = new Set()
  private foreign = new Set<string>()
  private defined = new Set<string>()
  /** The last graph given (`updateGraph`), for the core's first load. */
  private graph: { nodes: Node[]; edges: Edge[] } | null = null
  /** An edit that came while a frame was under way: loaded as it ends. */
  private pendingDoc: string | null = null
  private loopNodes: ReadonlySet<string> = new Set()
  /** The overrides version the core last took (or gave). */
  private syncedOverrides = -1
  /** Resolves once the core has loaded (true), or with none to load (false). */
  readonly ready: Promise<boolean>

  constructor(load: () => Promise<CoreModule | null> = () => loadCore()) {
    super()
    this.ready = load().then(
      (mod) => {
        if (!mod) return false
        this.mod = mod
        this.native = new Set(mod.Core.types())
        if (this.graph && !this.runtimeStore.isRunning && !this.runtimeStore.isPaused) this.attach()
        return true
      },
      (e) => {
        console.warn('[LATCH] The Rust core did not load; running on the TypeScript engine.', e)
        return false
      },
    )
  }

  /** Let the core go (a test's engine; the app's lives as long as the page). */
  dispose(): void {
    this.core?.free()
    this.core = null
  }

  /** Whether frames run in the Rust core now. */
  get usingCore(): boolean {
    return this.core !== null
  }

  /** The types the core runs itself (empty until it loads). */
  get nativeTypes(): ReadonlySet<string> {
    return this.native
  }

  private attach(): void {
    if (!this.mod || this.core || !this.graph) return
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const locale = new Intl.NumberFormat().resolvedOptions().locale
    this.core = new this.mod.Core(zone, locale)
    this.syncedOverrides = -1
    if (!announced) {
      announced = true
      console.info(`[LATCH] Running on the Rust core: ${this.native.size} node types in Rust, the rest in TypeScript.`)
    }
    this.loadDoc(this.docFor(this.graph.nodes, this.graph.edges))
  }

  override updateGraph(visibleNodes: Node[], visibleEdges: Edge[]): void {
    super.updateGraph(visibleNodes, visibleEdges)
    this.graph = { nodes: visibleNodes, edges: visibleEdges }
    if (!this.core) {
      // Not mid-run: a run started on the TypeScript engine stays on it until Stop.
      if (this.mod && !this.runtimeStore.isRunning && !this.runtimeStore.isPaused) this.attach()
      return
    }
    const doc = this.docFor(visibleNodes, visibleEdges)
    if (this.core.inFrame()) this.pendingDoc = doc
    else this.loadDoc(doc)
  }

  /** The graph as a `.latch` file: the running flow, then each subflow it runs (nested ones too). */
  private docFor(nodes: Node[], edges: Edge[]): string {
    const getDef = (t: string) => this.nodesStore.getDefinition(t)
    // The running flow's own settings (its scenes, which Scene Morph reads; its control panel) with
    // the graph as given.
    const active = useFlowsStore().activeFlow
    const asFlow = { description: '', ...active, id: RUNNING, name: active?.name ?? 'running', nodes, edges, isSubflow: false, subflowInputs: [], subflowOutputs: [] }
    const main = flowStateToDoc(asFlow as unknown as FlowState, getDef)
    const subs: fileFormat.LatchFlowDoc[] = []
    const seen = new Set<string>()
    const visit = (list: Node[]) => {
      for (const n of list) {
        const id = hostsSubflow(n.data?.nodeType) ? n.data?.subflowId : undefined
        if (typeof id !== 'string' || seen.has(id)) continue
        seen.add(id)
        const sub = this.subflowResolver(id)
        if (!sub) continue
        // The app's resolver gives the subflow's FlowState; a test's may give only what runs.
        subs.push(flowStateToDoc({ name: sub.id, description: '', ...sub, isSubflow: true } as unknown as FlowState, getDef))
        visit(sub.nodes)
      }
    }
    visit(nodes)
    const docs = [main, ...subs]
    this.prepareTypes(docs.flatMap((d) => d.flow.nodes.map((n) => n.type)))
    const file = subs.length
      ? { format: fileFormat.FORMAT, formatVersion: fileFormat.FORMAT_VERSION, activeFlowId: RUNNING, exportedFlows: docs }
      : main
    return JSON.stringify(file)
  }

  /** Every type the core doesn't run is the page's; a custom node's definition goes to the core. */
  private prepareTypes(types: string[]): void {
    const core = this.core
    if (!core) return
    const fresh: string[] = []
    for (const t of new Set(types)) {
      if (this.native.has(t) || this.foreign.has(t)) continue
      this.foreign.add(t)
      fresh.push(t)
      const def = this.nodesStore.getDefinition(t)
      if (def && !this.defined.has(t)) {
        this.defined.add(t)
        try {
          core.define(JSON.stringify(definitionForCore(def)))
        } catch (e) {
          console.warn(`[LATCH] The Rust core can't take ${t}'s definition:`, e)
        }
      }
    }
    if (fresh.length) core.addForeign(fresh)
  }

  private loadDoc(doc: string): void {
    try {
      this.core!.load(doc)
      this.loopNodes = new Set(this.core!.onALoop())
      // A removed node let go of the overrides it set: the page's go with them.
      this.applyJournal(this.core!.takeJournal())
    } catch (e) {
      console.error('[LATCH] The Rust core could not load the flow:', e)
    }
  }

  override start(): void {
    if (this.runtimeStore.isRunning) return
    if (!this.core && this.mod && !this.runtimeStore.isPaused) this.attach()
    super.start()
    this.core?.start(this.startTime)
  }

  override stop(): void {
    super.stop()
    const core = this.core
    if (!core) return
    core.stop()
    if (this.pendingDoc) {
      this.loadDoc(this.pendingDoc)
      this.pendingDoc = null
    }
    this.applyJournal(core.takeJournal())
    this.applyUpdates(core)
  }

  override async executeFrame(gen = this.runGeneration): Promise<void> {
    const core = this.core
    if (!core) return super.executeFrame(gen)
    const now = performance.now()
    const deltaTime = clampDelta(this.lastFrameTime > 0 ? (now - this.lastFrameTime) / 1000 : 1 / 60)
    this.lastFrameTime = now
    this.frameCount++
    for (const l of this.lifecycles) l.beginFrame?.()
    /** The page's nodes that ran this frame: their outputs as their executors gave them. */
    const ran = new Map<string, { outputs: Map<string, unknown>; ms: number }>()
    const skipped = new Set<string>()
    const thrown: Array<[string, string]> = []
    thrown.push(...this.syncOverrides(core))
    this.pushPresses(core)
    core.begin(now)
    for (let call = core.resume(); call; call = core.resume()) {
      const r = await this.runCall(call, gen)
      // Stopped (or restarted) while it ran: the frame is over (stop() ended the core's).
      if (r.kind === 'stale' || gen !== this.runGeneration) return
      if (r.kind === 'skip') {
        skipped.add(call.node)
        core.skip()
      } else if (r.kind === 'threw') {
        core.give(undefined, r.message)
      } else {
        this.nodeOutputs.set(call.node, r.outputs)
        ran.set(call.node, r)
        core.give(r.outputs)
      }
      // What it and the core's nodes before it did to overrides, before the next node reads them.
      thrown.push(...this.syncOverrides(core))
    }
    core.end()
    if (this.pendingDoc) {
      this.loadDoc(this.pendingDoc)
      this.pendingDoc = null
    }
    for (const l of this.lifecycles) l.endFrame?.()
    thrown.push(...this.applyJournal(core.takeJournal(), false))
    this.mirror(core, ran, skipped, thrown)
    this.applyUpdates(core)
    this.runtimeStore.updateFps(deltaTime)
  }

  /** A node the core handed out, run by its executor. */
  private async runCall(call: CoreCall, gen: number): Promise<Ran> {
    const node = this.nodeById.get(call.node)
    const executor = this.executors.get(call.type)
    if (!node || !executor) return { kind: 'skip' }
    const definition = (node.data?.definition as NodeDefinition | undefined) ?? this.nodesStore.getDefinition(call.type)
    const t0 = performance.now()
    try {
      const outcome = await this.callExecutor(node, call.type, definition, executor, {
        inputs: call.inputs,
        controls: call.controls,
        deltaTime: call.deltaTime,
        totalTime: call.totalTime,
        frameCount: call.frameCount,
        connectedOutputs: new Set(call.wired),
        overrides: call.overrides,
      }, gen)
      if (outcome.kind === 'stale') return { kind: 'stale' }
      if (outcome.kind === 'cached') return { kind: 'skip' }
      return { kind: 'ran', outputs: outcome.outputs, ms: performance.now() - t0 }
    } catch (error) {
      if (gen !== this.runGeneration) return { kind: 'stale' }
      return { kind: 'threw', message: error instanceof Error ? error.message : String(error) }
    }
  }

  /** The frame's outputs and badges where the editor reads them. */
  private mirror(core: Core, ran: Map<string, { outputs: Map<string, unknown>; ms: number }>, skipped: Set<string>, thrown: Array<[string, string]>): void {
    const threw = new Set<string>()
    for (const [id, message] of thrown) {
      threw.add(id)
      this.runtimeStore.addError({ nodeId: id, message, timestamp: Date.now() })
      const node = this.nodeById.get(id)
      const event = message || 'error'
      if (errorChanged(id, event)) reportNodeError(id, event, node ? errorInfo(node) : {})
    }
    for (const id of core.visible()) {
      if (threw.has(id) || skipped.has(id) || this.loopNodes.has(id)) continue
      const own = ran.get(id)
      const outputs = own?.outputs ?? core.outputs(id)
      if (!outputs) continue
      if (!own) this.nodeOutputs.set(id, outputs)
      const softError = core.error(id) ?? null
      this.runtimeStore.updateNodeMetrics(id, { lastExecutionTime: own?.ms ?? 0, outputValues: Object.fromEntries(outputs), softError })
      const node = this.nodeById.get(id)
      if (node && errorChanged(id, softError)) reportNodeError(id, softError, errorInfo(node))
    }
  }

  /**
   * Overrides in step both ways: what the core's nodes did to them first (so the page has every
   * one the core has), then the page's to the core if they changed. Returns what threw meanwhile.
   */
  private syncOverrides(core: Core): Array<[string, string]> {
    const thrown = this.applyJournal(core.takeJournal(), false)
    this.pushOverrides(core)
    return thrown
  }

  /** The page's overrides to the core, when they changed since it last had them. */
  private pushOverrides(core: Core): void {
    const v = overridesVersion()
    if (v === this.syncedOverrides) return
    core.clearOverrides()
    for (const [node, controls] of allOverrides()) for (const [control, value] of controls) core.setOverride(node, control, value)
    this.syncedOverrides = overridesVersion()
  }

  /** Presses of the core's own nodes' buttons (a page node's executor takes its own). */
  private pushPresses(core: Core): void {
    for (const id of pressedNodes()) {
      const type = this.nodeById.get(id)?.data?.nodeType
      if (typeof type !== 'string' || !this.native.has(type)) continue
      for (const name of pendingPresses(id)) {
        takePress(id, name)
        core.press(id, name)
      }
    }
  }

  /** The core's nodes' override changes, made the page's; returns what threw (or records it). */
  private applyJournal(journal: CoreJournal | null, record = true): Array<[string, string]> {
    if (!journal) return []
    const inStep = overridesVersion() === this.syncedOverrides
    for (const c of journal.overrides) {
      if (c.clear) clearOverride(c.node, c.control)
      else setOverride(c.node, c.control, c.value)
    }
    if (inStep) this.syncedOverrides = overridesVersion()
    if (record) for (const [id, message] of journal.thrown) this.runtimeStore.addError({ nodeId: id, message, timestamp: Date.now() })
    return journal.thrown
  }

  /** Writes to node data (special outputs, a node's own writes) to the flows store. */
  private applyUpdates(core: Core): void {
    const updates = core.takeUpdates()
    if (!updates.length) return
    const flows = useFlowsStore()
    for (const u of updates) {
      if (u.flow === null || u.flow === RUNNING) flows.updateNodeData(u.node, u.data)
      else flows.updateNodeDataInFlow(u.flow, u.node, u.data)
    }
  }

  protected override applyDeferredResult(id: string, outputs: Map<string, unknown>): void {
    const core = this.core
    if (!core) return super.applyDeferredResult(id, outputs)
    if (!this.acceptAsyncResults || !this.nodeById.has(id)) return
    this.nodeOutputs.set(id, outputs)
    core.late(id, outputs)
    this.runtimeStore.updateNodeMetrics(id, { lastExecutionTime: 0, outputValues: Object.fromEntries(outputs) })
    if (!core.inFrame()) {
      this.applyJournal(core.takeJournal())
      this.applyUpdates(core)
    }
  }

  protected override handleDeferredError(id: string, err: unknown): void {
    const core = this.core
    if (!core) return super.handleDeferredError(id, err)
    if (!this.acceptAsyncResults || !this.nodeById.has(id)) return
    core.late(id, undefined, err instanceof Error ? err.message : String(err))
    if (!core.inFrame()) this.applyJournal(core.takeJournal())
  }
}

/** A node definition as `latch_defs::from_app` reads it. */
function definitionForCore(def: NodeDefinition): Record<string, unknown> {
  return {
    id: def.id,
    name: def.name,
    category: def.category,
    inputs: def.inputs.map((p) => ({ id: p.id, type: p.type, ...(p.multiple ? { multiple: true } : {}), ...(p.feedback ? { feedback: true } : {}) })),
    outputs: def.outputs.map((p) => ({ id: p.id, type: p.type })),
    controls: def.controls.map((c) => ({ id: c.id, type: c.type, ...(c.default !== undefined ? { default: c.default } : {}), ...(c.props ? { props: c.props } : {}) })),
  }
}
