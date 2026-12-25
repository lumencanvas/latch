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
 * mirrored there. Until the core is loaded, or with none built, this is the TypeScript engine;
 * if the core fails (a flow it can't load, a panic), it says so and the TypeScript engine runs on.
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
import { coreTypeCount, engineInUse } from './status'

/** Said once a page: which engine runs. */
let announced = false

/** The running flow's id in the document the core loads (a subflow's id is its own). */
const RUNNING = '__latch_running'

type Ran = { kind: 'ran'; outputs: Map<string, unknown>; ms: number } | { kind: 'threw'; message: string } | { kind: 'skip' } | { kind: 'stale' }

/** What a frame's page nodes did, for mirroring once it ends. */
interface FrameRun {
  /** The page's nodes that ran: their outputs as their executors gave them. */
  ran: Map<string, { outputs: Map<string, unknown>; ms: number }>
  skipped: Set<string>
  thrown: Array<[string, string]>
}

export class HybridEngine extends ExecutionEngine {
  private mod: CoreModule | null = null
  private core: Core | null = null
  /** The types the core runs itself. */
  private native: ReadonlySet<string> = new Set()
  private foreign = new Set<string>()
  /** Each custom definition the core has, as given (an edited one goes again). */
  private defined = new Map<string, string>()
  /** The last graph given (`updateGraph`), for the core's first load. */
  private graph: { nodes: Node[]; edges: Edge[] } | null = null
  /** The document the core last loaded: an edit that changes nothing it runs (a drag) isn't loaded. */
  private loaded: string | null = null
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
        coreTypeCount.value = this.native.size
        // A run started meanwhile stays on the TypeScript engine until Stop; the next is on the core.
        if (!this.runtimeStore.isRunning && !this.runtimeStore.isPaused) {
          engineInUse.value = 'rust'
          if (this.graph) this.attach()
        }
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
    engineInUse.value = 'ts'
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
    // A new core knows none of the page's types yet.
    this.foreign = new Set()
    this.defined = new Map()
    this.loaded = null
    this.syncedOverrides = -1
    this.loadDoc(this.docFor(this.graph.nodes, this.graph.edges))
    if (this.core) engineInUse.value = 'rust'
    if (this.core && !announced) {
      announced = true
      console.info(`[LATCH] Running on the Rust core: ${this.native.size} node types in Rust, the rest in TypeScript.`)
    }
  }

  /**
   * The core failed: say so, and run on the TypeScript engine from here (its nodes' state starts
   * fresh there). After a trap (a panic) the module's memory is as the panic left it, so no new
   * core is made from it; after an error it returned (a flow it can't load), the next edit while
   * stopped tries again.
   */
  private abandon(e: unknown): void {
    console.error('[LATCH] The Rust core failed; running on the TypeScript engine.', e)
    const core = this.core
    this.core = null
    engineInUse.value = 'ts'
    this.loaded = null
    this.pendingDoc = null
    if (e instanceof WebAssembly.RuntimeError) this.mod = null
    else {
      try {
        core?.free()
      } catch {
        // Gone with the module.
      }
    }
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

  /**
   * The graph as a `.latch` file: the running flow, then each subflow it runs (nested ones too).
   * Without where nodes sit: the core reads only their labels from the layout here (positions
   * order new subflow ports, which the page's store does itself), so a drag reads as no change.
   */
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
    for (const d of docs) {
      for (const l of Object.values(d.layout?.nodes ?? {})) {
        l.x = 0
        l.y = 0
        delete l.w
        delete l.h
      }
    }
    this.prepareTypes(docs.flatMap((d) => d.flow.nodes.map((n) => n.type)))
    const file = subs.length
      ? { format: fileFormat.FORMAT, formatVersion: fileFormat.FORMAT_VERSION, activeFlowId: RUNNING, exportedFlows: docs }
      : main
    return JSON.stringify(file)
  }

  /**
   * Every type the core doesn't run is the page's. Its definition goes to the core (a built-in's
   * the core has already and keeps), again when it changed (a custom node edited, or one whose
   * definition registered after its nodes loaded): the next load then builds from it.
   */
  private prepareTypes(types: string[]): void {
    const core = this.core
    if (!core) return
    const fresh: string[] = []
    for (const t of new Set(types)) {
      if (this.native.has(t)) continue
      if (!this.foreign.has(t)) {
        this.foreign.add(t)
        fresh.push(t)
      }
      const def = this.nodesStore.getDefinition(t)
      const given = def ? coreDefinition(def) : undefined
      if (!given || this.defined.get(t) === given) continue
      this.defined.set(t, given)
      try {
        core.define(given)
        this.loaded = null
      } catch (e) {
        console.warn(`[LATCH] The Rust core can't take ${t}'s definition:`, e)
      }
    }
    if (fresh.length) core.addForeign(fresh)
  }

  private loadDoc(doc: string): void {
    const core = this.core
    if (!core || doc === this.loaded) return
    try {
      core.load(doc)
      this.loaded = doc
      this.loopNodes = new Set(core.onALoop())
      // A removed node let go of the overrides it set: the page's go with them.
      this.applyJournal(core.takeJournal())
    } catch (e) {
      this.abandon(e)
    }
  }

  override start(): void {
    if (this.runtimeStore.isRunning) return
    if (!this.core && this.mod && !this.runtimeStore.isPaused) this.attach()
    super.start()
    if (!this.core) return
    // Stop let go of the page's objects the core held: its overrides go again with the first frame.
    this.syncedOverrides = -1
    try {
      this.core.start(this.startTime)
    } catch (e) {
      this.abandon(e)
    }
  }

  override stop(): void {
    super.stop()
    const core = this.core
    if (!core) return
    try {
      core.stop()
      const doc = this.pendingDoc
      this.pendingDoc = null
      if (doc) this.loadDoc(doc)
      if (!this.core) return
      this.applyJournal(core.takeJournal())
      this.applyUpdates(core)
    } catch (e) {
      this.abandon(e)
    }
  }

  override async executeFrame(gen = this.runGeneration): Promise<void> {
    const core = this.core
    if (!core) return super.executeFrame(gen)
    const now = performance.now()
    const deltaTime = clampDelta(this.lastFrameTime > 0 ? (now - this.lastFrameTime) / 1000 : 1 / 60)
    this.lastFrameTime = now
    this.frameCount++
    for (const l of this.lifecycles) l.beginFrame?.()
    const frame: FrameRun = { ran: new Map(), skipped: new Set(), thrown: [] }
    let ended: boolean
    try {
      ended = await this.runOnCore(core, now, gen, frame)
    } catch (e) {
      // The page's executors' throws are caught where they run: this is the core's.
      this.abandon(e)
      ended = gen === this.runGeneration
    }
    // Stopped (or restarted) while a node ran: the frame is over (stop() ended the core's).
    if (!ended) return
    for (const l of this.lifecycles) l.endFrame?.()
    if (this.core === core) {
      try {
        frame.thrown.push(...this.applyJournal(core.takeJournal(), false))
        this.mirror(core, frame)
        this.applyUpdates(core)
      } catch (e) {
        this.abandon(e)
      }
    }
    this.runtimeStore.updateFps(deltaTime)
  }

  /** The frame on the core, the page's nodes run as it hands them out; false if it went stale. */
  private async runOnCore(core: Core, now: number, gen: number, frame: FrameRun): Promise<boolean> {
    frame.thrown.push(...this.syncOverrides(core))
    this.pushPresses(core)
    core.begin(now)
    for (let call = core.resume(); call; call = core.resume()) {
      const r = await this.runCall(call, gen)
      if (r.kind === 'stale' || gen !== this.runGeneration) return false
      if (r.kind === 'skip') {
        frame.skipped.add(call.node)
        core.skip()
      } else if (r.kind === 'threw') {
        core.give(undefined, r.message)
      } else {
        this.nodeOutputs.set(call.node, r.outputs)
        frame.ran.set(call.node, r)
        core.give(r.outputs)
      }
      // What it and the core's nodes before it did to overrides, before the next node reads them.
      frame.thrown.push(...this.syncOverrides(core))
    }
    core.end()
    const doc = this.pendingDoc
    this.pendingDoc = null
    if (doc) this.loadDoc(doc)
    return true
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
  private mirror(core: Core, { ran, skipped, thrown }: FrameRun): void {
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
    this.runtimeStore.updateNodeMetrics(id, { lastExecutionTime: 0, outputValues: Object.fromEntries(outputs) })
    try {
      core.late(id, outputs)
      if (!core.inFrame()) {
        this.applyJournal(core.takeJournal())
        this.applyUpdates(core)
      }
    } catch (e) {
      this.abandon(e)
    }
  }

  protected override handleDeferredError(id: string, err: unknown): void {
    const core = this.core
    if (!core) return super.handleDeferredError(id, err)
    if (!this.acceptAsyncResults || !this.nodeById.has(id)) return
    try {
      core.late(id, undefined, err instanceof Error ? err.message : String(err))
      if (!core.inFrame()) this.applyJournal(core.takeJournal())
    } catch (e) {
      this.abandon(e)
    }
  }
}

/** Each definition as the core takes it, once per definition (an edited one is a new object). */
const asGiven = new WeakMap<NodeDefinition, string>()
function coreDefinition(def: NodeDefinition): string {
  let given = asGiven.get(def)
  if (given === undefined) {
    given = JSON.stringify(definitionForCore(def))
    asGiven.set(def, given)
  }
  return given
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
