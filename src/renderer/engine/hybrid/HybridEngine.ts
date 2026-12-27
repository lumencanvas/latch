/**
 * The engine with the Rust core running the frame (docs/agents/plans/BROWSER_CORE_2026-12-24.md).
 *
 * The core runs the graph in run order: its own nodes (math, logic, timing, data and the rest
 * that need no host, `Core.types()`) in Rust, and at each other node it stops and hands the node
 * out; the node's TypeScript executor runs as `ExecutionEngine` runs it (`callExecutor`) and its
 * outputs go back. Built-in and custom TypeScript nodes run unchanged, beside Rust ones.
 *
 * What the editor reads stays where it was: outputs (`getNodeOutputs`), the runtime store's
 * metrics and badges, the errors log, overrides, node data. The core's nodes' outputs stay in the
 * core and are read from it when something shows them (`stores/nodeMetrics.ts`); after each frame
 * only the page nodes' own, and the badges that changed, are written.
 *
 * Play pressed before the core has loaded waits for it. With none built, or once it fails (a flow it
 * can't load, a panic), it says so and this is the TypeScript engine, whose nodes are fetched then.
 */
import type { Node, Edge } from '@vue-flow/core'
import { ExecutionEngine, clampDelta, errorInfo, type ExecutorOutcome } from '../ExecutionEngine'
import { allOverrides, clearOverride, overridesVersion, setOverride } from '../overrides'
import { errorChanged, reportNodeError } from '../errorEvents'
import { pressedNodes, pendingPresses, takePress } from '../nodePresses'
import { hostsSubflow } from '../expandGraph'
import { flowStateToDoc } from '@/services/flowDoc'
import * as fileFormat from '@/services/fileFormat'
import type { EngineApp } from '../app'
import type { FlowState } from '@/stores/flows'
import type { NodeDefinition } from '@/engine/nodeDefinition'
import type { Core, CoreCall, CoreJournal, CoreModule } from './core'
import { loadCore } from './core'
import type { PageHost } from './host'
import { coreTypes, engineInUse } from './status'
import { typesInTypeScript } from './placement'

/** Said once a page: which engine runs. */
let announced = false

/** With `awaitAnswers`: turns of the microtask queue a frame gives its nodes' answers. */
const MAX_WAITS = 200

/** After Stop, how long its cleanup is given at most (a board that no longer answers). */
const WIND_DOWN_MS = 5000

/** The running flow's id in the document the core loads (a subflow's id is its own). */
const RUNNING = '__latch_running'

/** A graph as the core loads it, and which of the app's flows it is (none: a graph given alone). */
interface RunningDoc { flowId: string | null; text: string }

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
  /** The page's services, for the Rust nodes: there once `mod` is. */
  private host!: PageHost
  /** Which flow the core's running one is. */
  private runningFlow: string | null = null
  /** The types the core runs itself: all it has, less those chosen to run in TypeScript. */
  private native: ReadonlySet<string> = new Set()
  /** The choice `native` was made with. */
  private placed: ReadonlySet<string> | null = null
  private foreign = new Set<string>()
  /** Each custom definition the core has, as given (an edited one goes again). */
  private defined = new Map<string, string>()
  /** The last graph given (`updateGraph`), for the core's first load. */
  private graph: { nodes: Node[]; edges: Edge[] } | null = null
  /** The document the core last loaded: an edit that changes nothing it runs (a drag) isn't loaded. */
  private loaded: string | null = null
  /** An edit that came while a frame was under way: loaded as it ends. */
  private pendingDoc: RunningDoc | null = null
  private loopNodes: ReadonlySet<string> = new Set()
  /** The nodes the core runs in the loaded graph (its subflow instances too): read from it. */
  private inCore: ReadonlySet<string> = new Set()
  /** What was read of them since the last frame ended: one crossing a node a frame. */
  private readOutputs = new Map<string, Map<string, unknown> | undefined>()
  /** The nodes with a badge as the last frame ended. */
  private badges = new Map<string, string>()
  /** Whether the metrics read `inCore`'s outputs from the core yet. */
  private adopted = false
  /** The overrides version the core last took (or gave). */
  private syncedOverrides = -1
  /** Resolves once the core has loaded (true), or with none to load (false). */
  readonly ready: Promise<boolean>
  private loading = true
  private windingDown: ReturnType<typeof setInterval> | undefined

  /**
   * `awaitAnswers`: a Rust node waiting on the page (a camera's prompt) holds the frame until it is
   * answered, as a TypeScript node does; how the recorded flows are compared. Off, the flow runs on
   * and the node looks again in the next frame.
   */
  constructor(
    app: EngineApp,
    load: () => Promise<CoreModule | null> = () => loadCore(),
    private readonly options: { awaitAnswers?: boolean } = {},
  ) {
    super(app)
    this.ready = load().then(
      (mod) => {
        this.loading = false
        if (!mod) return false
        this.mod = mod
        this.host = new mod.PageHost((flow) => this.flowInApp(flow), () => this.betweenFrames())
        coreTypes.value = new Set(mod.Core.types())
        this.native = coreTypes.value
        engineInUse.value = 'rust'
        this.attach()
        // Played meanwhile: its first frame has waited for this.
        if (this.app.runtime.isRunning || this.app.runtime.isPaused) this.startCore()
        return true
      },
      (e) => {
        this.loading = false
        console.warn('[LATCH] The Rust core did not load; running on the TypeScript engine.', e)
        return false
      },
    )
  }

  /** The core is gone from here: nothing is read from it. */
  private leaveCore(keepShown: boolean): void {
    this.app.runtime.nodeMetrics.dropSource(keepShown)
    if (this.core) this.host.stop()
    this.core = null
    this.inCore = new Set()
    this.readOutputs.clear()
    this.badges.clear()
    this.loaded = null
    this.pendingDoc = null
    engineInUse.value = 'ts'
  }

  /** What the page answered since the last frame lands now, not as the next one begins (a replay). */
  settle(): void {
    this.core?.settle()
  }

  /** The core handles what came since its frame now (a board's reply), not a frame later. */
  private betweenFrames(): void {
    if (!this.core) return
    try {
      this.core.betweenFrames(performance.now())
    } catch (e) {
      this.abandon(e)
    }
  }

  /** After Stop, until the cleanup it set going ends (a board's last commands, then its port). */
  private windDown(): void {
    clearInterval(this.windingDown)
    const until = performance.now() + WIND_DOWN_MS
    this.windingDown = setInterval(() => {
      if (this.core?.busy() && !this.app.runtime.isRunning && performance.now() < until) this.betweenFrames()
      else clearInterval(this.windingDown)
    }, 10)
  }

  /** Let the core go (a test's engine; the app's lives as long as the page). */
  dispose(): void {
    const core = this.core
    this.leaveCore(true)
    core?.free()
  }

  /** A core node's outputs, read from the core once a frame at most. */
  private readonly fromCore = (id: string): Map<string, unknown> | undefined => {
    if (this.readOutputs.has(id)) return this.readOutputs.get(id)
    const outputs = this.core?.outputs(id)
    this.readOutputs.set(id, outputs)
    return outputs
  }

  /**
   * The page's own nodes' are here (`nodeOutputs`); the rest are the core's, a removed node's
   * too (it shows what it last gave until Stop or Play).
   */
  private outputsOf(id: string): Map<string, unknown> | undefined {
    if (this.core && this.inCore.has(id)) return this.fromCore(id)
    return this.nodeOutputs.get(id) ?? (this.core ? this.fromCore(id) : undefined)
  }

  override getNodeOutputs(nodeId: string): Map<string, unknown> | undefined {
    return this.outputsOf(nodeId)
  }

  override getOutputValue(nodeId: string, portId: string): unknown {
    // Polled by the node cards ("loading"): one value, unless the whole map was read already.
    if (this.core && this.inCore.has(nodeId) && !this.readOutputs.has(nodeId)) return this.core.output(nodeId, portId)
    return this.outputsOf(nodeId)?.get(portId)
  }

  override hasNodeOutputs(nodeId: string): boolean {
    return this.outputsOf(nodeId) !== undefined
  }

  override getAllNodeOutputs(): Map<string, Map<string, unknown>> {
    if (!this.core) return this.nodeOutputs
    const all = new Map(this.nodeOutputs)
    for (const id of this.inCore) {
      const outputs = this.fromCore(id)
      if (outputs) all.set(id, outputs)
    }
    return all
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
    const placed = typesInTypeScript.value
    this.placed = placed
    this.native = new Set([...coreTypes.value].filter((t) => !placed.has(t)))
    this.core = new this.mod.Core(zone, locale, this.host)
    if (this.options.awaitAnswers) this.core.waitForAnswers(true)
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
    this.leaveCore(false)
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
      // Not mid-run: one the core failed in stays on the TypeScript engine until Stop.
      if (this.mod && !this.app.runtime.isRunning && !this.app.runtime.isPaused) this.attach()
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
  private docFor(nodes: Node[], edges: Edge[]): RunningDoc {
    const getDef = (t: string) => this.app.definition(t)
    // The running flow's own settings (its scenes, which Scene Morph reads; its control panel) with
    // the graph as given.
    const active = this.app.flows.activeFlow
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
    return { flowId: active?.id ?? null, text: JSON.stringify(file) }
  }

  /**
   * The app's id for a flow of the core's, or null when the app has none (deleted since): what is
   * kept for a flow is kept under that.
   */
  private flowInApp(flow: string): string | null {
    const id = flow === RUNNING ? this.runningFlow : flow
    return id !== null && this.app.flows.getFlowById(id) ? id : null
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
      const def = this.app.definition(t)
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

  private *pageNodes(): Iterable<Node> {
    for (const n of this.nodes) if (this.foreign.has(n.data?.nodeType)) yield n
  }

  /** Whether a node's executor is the page's (a subflow instance, which has none, is the core's). */
  private onPage(id: string): boolean {
    const type = this.nodeById.get(id)?.data?.nodeType
    return typeof type === 'string' && !this.native.has(type)
  }

  private loadDoc({ flowId, text: doc }: RunningDoc): void {
    const core = this.core
    if (!core) return
    this.runningFlow = flowId
    if (doc === this.loaded) return
    try {
      core.load(doc)
      this.loaded = doc
      this.loopNodes = new Set(core.onALoop())
      this.inCore = new Set(core.visible().filter((id) => !this.loopNodes.has(id) && !this.onPage(id)))
      this.readOutputs.clear()
      // Their outputs are read from the core once they have run (the next frame's end).
      this.adopted = false
      // A removed node let go of the overrides it set: the page's go with them.
      this.applyJournal(core.takeJournal())
    } catch (e) {
      this.abandon(e)
    }
  }

  override start(): void {
    if (this.app.runtime.isRunning) return
    if (!this.app.runtime.isPaused) {
      // Which language a type runs in changed since: a new core, told so.
      if (this.core && this.placed !== typesInTypeScript.value) this.dispose()
      this.attach()
    }
    super.start()
    this.startCore()
  }

  /** The run begins on the core. */
  private startCore(): void {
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
      // The cards keep showing the last values, which the core drops.
      this.app.runtime.nodeMetrics.dropSource(true)
      this.adopted = false
      core.stop()
      this.host.stop()
      if (core.busy()) this.windDown()
      this.readOutputs.clear()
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
    if (this.loading) {
      await this.ready
      if (gen !== this.runGeneration) return
    }
    const core = this.core
    if (!core) return super.executeFrame(gen)
    const fetching = this.foreign.size ? this.fetchExecutors(this.pageNodes()) : undefined
    if (fetching) {
      await fetching
      if (gen !== this.runGeneration || this.core !== core) return
    }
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
    this.app.runtime.updateFps(deltaTime)
  }

  /** The frame on the core, the page's nodes run as it hands them out; false if it went stale. */
  private async runOnCore(core: Core, now: number, gen: number, frame: FrameRun): Promise<boolean> {
    frame.thrown.push(...this.syncOverrides(core))
    this.pushPresses(core)
    this.host.frame()
    core.begin(now)
    let waits = 0
    for (let call = core.resume(); call; call = core.resume()) {
      if (call === 'waiting') {
        if (++waits > MAX_WAITS) core.skip()
        else await Promise.resolve()
        if (gen !== this.runGeneration) return false
        continue
      }
      // A page node that answers at once isn't awaited: a turn of the microtask queue for each was
      // much of what a TypeScript node cost here.
      const running = this.runCall(call, gen)
      const r = running instanceof Promise ? await running : running
      if (r.kind === 'stale' || gen !== this.runGeneration) return false
      if (r.kind === 'skip') {
        frame.skipped.add(call.node)
        core.skip()
      } else if (r.kind === 'threw') {
        core.give(undefined, r.message)
      } else {
        this.nodeOutputs.set(call.node, r.outputs)
        frame.ran.set(call.node, r)
        core.give(this.host.canvases.toCore(r.outputs))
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
  private runCall(call: CoreCall, gen: number): Ran | Promise<Ran> {
    const node = this.nodeById.get(call.node)
    const executor = this.executors.get(call.type)
    if (!node || !executor) return { kind: 'skip' }
    const definition = (node.data?.definition as NodeDefinition | undefined) ?? this.app.definition(call.type)
    const t0 = performance.now()
    const done = (outcome: ExecutorOutcome): Ran => {
      if (outcome.kind === 'stale') return { kind: 'stale' }
      if (outcome.kind === 'cached') return { kind: 'skip' }
      return { kind: 'ran', outputs: outcome.outputs, ms: performance.now() - t0 }
    }
    const failed = (error: unknown): Ran => {
      if (gen !== this.runGeneration) return { kind: 'stale' }
      return { kind: 'threw', message: error instanceof Error ? error.message : String(error) }
    }
    try {
      const outcome = this.callExecutor(node, call.type, definition, executor, {
        inputs: this.host.canvases.toPage(call.inputs),
        controls: call.controls,
        deltaTime: call.deltaTime,
        totalTime: call.totalTime,
        frameCount: call.frameCount,
        connectedOutputs: new Set(call.wired),
        overrides: call.overrides,
      }, gen)
      return outcome instanceof Promise ? outcome.then(done, failed) : done(outcome)
    } catch (error) {
      return failed(error)
    }
  }

  /** The frame's badges, and the page nodes' outputs, where the editor reads them. */
  private mirror(core: Core, { ran, skipped, thrown }: FrameRun): void {
    const metrics = this.app.runtime.nodeMetrics
    this.readOutputs.clear()
    if (!this.adopted) {
      metrics.pullFrom(this.fromCore, this.inCore)
      this.adopted = true
    }
    metrics.sourceRan()

    const threw = new Set<string>()
    for (const [id, message] of thrown) {
      threw.add(id)
      this.app.runtime.addError({ nodeId: id, message, timestamp: Date.now() })
      this.report(id, message || 'error')
    }
    const badges = new Map(core.errors())
    for (const [id, { outputs, ms }] of ran) metrics.record(id, { lastExecutionTime: ms, outputs, softError: badges.get(id) ?? null })
    // A node that threw has its badge from that; one that didn't run keeps the one it had.
    const settled = (id: string) => !threw.has(id) && !skipped.has(id) && !this.loopNodes.has(id)
    for (const [id, message] of badges) {
      if (!settled(id)) continue
      metrics.setError(id, message)
      this.report(id, message)
    }
    for (const [id, message] of this.badges) {
      if (badges.has(id) || !this.runs(id)) continue
      if (!settled(id)) {
        // Gone while it sat a frame out: cleared once it runs again.
        badges.set(id, message)
        continue
      }
      metrics.setError(id, null)
      this.report(id, null)
    }
    this.badges = badges
  }

  private runs(id: string): boolean {
    return this.nodeById.has(id) || this.inCore.has(id)
  }

  /** A node's error (null: none), as an event if it's a change. */
  private report(id: string, message: string | null): void {
    const node = this.nodeById.get(id)
    if (errorChanged(id, message)) reportNodeError(id, message, node ? errorInfo(node) : {})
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
    if (record) for (const [id, message] of journal.thrown) this.app.runtime.addError({ nodeId: id, message, timestamp: Date.now() })
    return journal.thrown
  }

  /** Writes to node data (special outputs, a node's own writes) to the flows store. */
  private applyUpdates(core: Core): void {
    const updates = core.takeUpdates()
    if (!updates.length) return
    const flows = this.app.flows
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
    this.app.runtime.nodeMetrics.record(id, { lastExecutionTime: 0, outputs })
    try {
      core.late(id, this.host.canvases.toCore(outputs))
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
