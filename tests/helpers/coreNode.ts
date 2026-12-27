/**
 * The Rust nodes behind the page's host, in place of the TypeScript executors, for the node tests
 * and stories (docs/agents/plans/RUST_CORE_EVERYWHERE_2026-12-25.md §5). With `LATCH_ENGINE=core`,
 * `runNode` runs each node the browser's core has on its Rust executor: the same frames, on the
 * same fakes of the page's services, so what it records can be compared with what the TypeScript
 * executor recorded (`node scripts/compare-vectors.mjs`):
 *
 *   npm run build:core
 *   LATCH_ENGINE=core LATCH_VECTORS_LIKE=native/vectors LATCH_VECTORS=<dir> \
 *     npx vitest run tests/unit/vectors/net.test.ts tests/unit/vectors/grid.test.ts
 *
 * `LATCH_CORE_NODES=a,b` runs just those types on the core, among them ones the app still runs in
 * TypeScript there (the rest stay on TypeScript here).
 */
import fs from 'node:fs'
import path from 'node:path'
import type { NodeSpec } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import type { CoreModule, NodeRequest, NodeRunner } from '@/engine/hybrid/core'
import type { PageHost } from '@/engine/hybrid/host'
import type { CoreHook } from './testNode'

const WASM = path.resolve('src/renderer/engine/hybrid/pkg/core_bg.wasm')
/** Marks a spec whose executor is the core's (a story's wrapper copies it along). */
const ON_CORE = Symbol('latch.onCore')
/** What plays on bellows' kernel, which the recordings have up as the first node's run ends. */
const BELLOWS = /^(bellows-|synth$|poly-voice$|sfz-instrument$)/

export function installCoreNodes(): void {
  const only = process.env.LATCH_CORE_NODES?.split(',').map((s) => s.trim())
  let mod: CoreModule | null = null
  let types: ReadonlySet<string> = new Set()
  let runner: NodeRunner | null = null
  let host: PageHost | null = null
  let hooked = false
  /** A run waiting for the page's next answer. */
  let inRun: (() => void) | null = null
  let now = 0
  /** The node that ran last, in the flow it was in: Stop keeps what outlives it there. */
  let last: { node: string; flow: string } | null = null

  // Everything of the app's is imported here, at the first run, not as the setup file loads: a
  // module loaded then would be the real one, whatever the test mocks.
  async function start(): Promise<NodeRunner> {
    if (runner) return runner
    const [{ PageHost }, { defineLifecycle }] = await Promise.all([import('@/engine/hybrid/host'), import('@/engine/nodeState')])
    if (!mod) throw new Error('the core is not loaded')
    const page = new PageHost((flow) => flow, () => {
      if (inRun) inRun()
      else runner?.betweenFrames(now)
    })
    host = page
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
    runner = new mod.NodeRunner(timeZone, new Intl.NumberFormat().resolvedOptions().locale, page)
    if (!hooked) {
      hooked = true
      defineLifecycle({
        label: 'core-nodes',
        disposeAll: stop,
        beginFrame: () => runner?.beginFrame(),
        endFrame: () => runner?.endFrame(),
      })
    }
    return runner
  }

  function stop(): void {
    // A story stops at its next frame's time: what is due by then fires first.
    now = Math.max(now, (host?.audio.time() ?? 0) * 1000)
    runner?.frameStart(now)
    runner?.stop(now, last?.flow, last?.node)
    host?.stop()
  }

  async function ask(r: NodeRequest): Promise<void> {
    const { setOverride, clearOverride } = await import('@/engine/overrides')
    if (r.what === 'override') setOverride(r.node, r.control, r.value)
    else if (r.what === 'clear') clearOverride(r.node, r.control)
    // A commit or a data write needs the flows store, which a node run alone doesn't have.
  }

  async function run(type: string, ctx: ExecutionContext): Promise<Map<string, unknown>> {
    const core = await start()
    if (host && BELLOWS.test(type)) for (const m of ['bellows-kernel', 'bellows-voice']) if (host.audio.worklets.ready(m) !== true) await host.audio.worklets.load(m)
    const [{ pendingPresses, takePress }, { flowOfNode }, errors] = await Promise.all([
      import('@/engine/nodePresses'),
      import('@/services/flowOfNode'),
      import('@/engine/errorEvents'),
    ])
    now = (ctx.totalTime ?? 0) * 1000
    const page = host!
    page.frame()
    core.frameStart(now)
    const presses = pendingPresses(ctx.nodeId)
    for (const p of presses) takePress(ctx.nodeId, p)
    const flow = flowOfNode(ctx.nodeId) ?? undefined
    last = flow === undefined ? null : { node: ctx.nodeId, flow }
    const call = {
      node: ctx.nodeId,
      type,
      inputs: host?.canvases.toCore(ctx.inputs) ?? ctx.inputs,
      controls: ctx.controls,
      overrides: ctx.overrides as Map<string, unknown> | undefined,
      deltaTime: ctx.deltaTime,
      totalTime: ctx.totalTime,
      frameCount: ctx.frameCount,
      wired: [...(ctx.connectedOutputs ?? [])],
      presses,
      flow,
      errors: {
        runStart: errors.errorRunStartSeq(),
        recent: errors.errorEventsSince(0).map(({ seq, nodeId, node, type: t, message }) => ({ seq, nodeId, node, type: t, message })),
        current: [...errors.currentNodeErrors()],
      },
    }
    let got = core.run(call)
    const again = (): void => {
      got = core.run({ ...call, presses: [] })
    }
    // What the TypeScript node awaits within its frame (a camera), a Rust one looks for again in
    // the next: the recording has the frame that got it.
    for (let i = 0; got.waiting && i < 20; i++) {
      await new Promise<void>((resolve) => queueMicrotask(resolve))
      again()
    }
    // A Bluetooth call takes the link's time, which the story steps while the frame is held.
    while (got.waiting && page.bluetooth.asked > 0) {
      await new Promise<void>((resolve) => { inRun = resolve })
      inRun = null
      again()
    }
    for (const r of got.requests) await ask(r)
    core.settle()
    return got.outputs
  }

  const hook: CoreHook = {
    async load() {
      const { loadCore } = await import('@/engine/hybrid/core')
      mod = await loadCore(fs.readFileSync(WASM))
      if (!mod) throw new Error('LATCH_ENGINE=core needs the core built: npm run build:core')
      types = new Set(only ?? mod.Core.types())
    },
    on(spec: NodeSpec): NodeSpec {
      const type = spec.definition.id
      if (ON_CORE in spec || !types.has(type)) return spec
      return { ...spec, executor: (ctx: ExecutionContext) => run(type, ctx), [ON_CORE]: true } as NodeSpec
    },
    settle: () => runner?.settle(),
    time: (at) => {
      now = Math.max(now, at)
    },
    between: () => runner?.betweenFrames(now),
    fresh: () => {
      runner?.free()
      runner = host = null
      now = 0
    },
  }
  ;(globalThis as { __latchCore?: CoreHook }).__latchCore = hook
}
