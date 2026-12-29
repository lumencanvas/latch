/**
 * The Rust core (native/crates/latch-wasm) as the page sees it, and its loading. `npm run
 * build:core` builds it into ./pkg (not committed); without it the app has only the TypeScript
 * engine, and `loadCore()` answers null.
 */

import type { PageHost } from './host'

/** A node the page runs, as the core hands it out: what its executor's context is made of. */
export interface CoreCall {
  node: string
  type: string
  inputs: Map<string, unknown>
  controls: Map<string, unknown>
  overrides?: Map<string, unknown>
  deltaTime: number
  totalTime: number
  frameCount: number
  /** Its output ports with a wire (`connectedOutputs`). */
  wired: string[]
}

/** What the core's own nodes did that the page mirrors. */
export interface CoreJournal {
  overrides: Array<{ node: string; control: string; value?: unknown; clear: boolean }>
  /** [node, message] for each node that threw. */
  thrown: Array<[string, string]>
}

/** A write to a node's data: `flow` null for the running flow's own nodes, else the subflow's id. */
export interface CoreUpdate {
  flow: string | null
  node: string
  data: Record<string, unknown>
}

export interface Core {
  addForeign(types: string[]): void
  removeForeign(type: string): void
  define(definition: string): void
  load(file: string): void
  start(now: number): void
  stop(): void
  begin(now: number): void
  /** What the page answered since the last frame lands now, not as the next one begins. */
  settle(): void
  /** Stop a frame at a node of the core's that waits on the page (a camera's prompt), to run it again. */
  waitForAnswers(on: boolean): void
  resume(): CoreCall | 'waiting' | null
  give(outputs: Map<string, unknown> | undefined, error?: string): void
  skip(): void
  late(node: string, outputs: Map<string, unknown> | undefined, error?: string): boolean
  end(): void
  inFrame(): boolean
  /** What came between frames is handled now; nothing happens mid-frame. */
  betweenFrames(now: number): void
  /** Work Stop set going still runs. */
  busy(): boolean
  outputs(node: string): Map<string, unknown> | undefined
  output(node: string, port: string): unknown
  /** Every node with an error on its badge, and what it says. */
  errors(): Array<[string, string]>
  visible(): string[]
  onALoop(): string[]
  takeUpdates(): CoreUpdate[]
  takeJournal(): CoreJournal
  setOverride(node: string, control: string, value: unknown): void
  clearOverrides(): void
  press(node: string, button: string): boolean
  free(): void
}

/** What a node run alone asks of whoever runs it (`latch_core::Request`). */
export type NodeRequest =
  | { what: 'override'; node: string; control: string; value: unknown }
  | { what: 'clear'; node: string; control: string }
  | { what: 'commit'; node: string; controls: string[] }
  | { what: 'data'; node: string; data: Record<string, unknown> }

/** A call for a node run alone: a frame's, and what an engine would have kept for it. */
export interface NodeCall extends CoreCall {
  /** Its buttons pressed since its last frame. */
  presses?: string[]
  /** The id of the flow it's in. */
  flow?: string
  /** `engine/errorEvents.ts` as Catch Errors reads it. */
  errors?: {
    runStart: number
    recent: Array<{ seq: number; nodeId: string; node: string; type: string; message: string | null }>
    current: Array<[string, { message: string; node: string; type: string }]>
  }
}

/** Rust nodes one at a time, for a caller that is its own engine (latch-wasm/src/runner.rs). */
export interface NodeRunner {
  /**
   * Throws the node's own message. `waiting`: it asked for something its TypeScript executor awaits
   * within the frame (a camera), and has no answer yet.
   */
  run(call: NodeCall): { outputs: Map<string, unknown>; requests: NodeRequest[]; waiting: boolean }
  settle(): void
  frameStart(now: number): void
  betweenFrames(now: number): void
  beginFrame(): void
  endFrame(): void
  stop(now: number, flow?: string, node?: string): void
  free(): void
}

/** The core's wasm, compiled: what makes an engine, and a runner of single nodes. */
export interface CoreWasm {
  Core: {
    new (zone: string | undefined, locale: string | undefined, host: PageHost): Core
    /** The node types the core runs itself. */
    types(): string[]
    kept(): Uint32Array
  }
  NodeRunner: { new (zone: string | undefined, locale: string | undefined, host: PageHost): NodeRunner }
}

/** The core with the page as its host (host/), which an engine is made with. */
export interface CoreModule extends CoreWasm {
  PageHost: typeof PageHost
}

type Built = CoreWasm & { default: (input?: { module_or_path: unknown }) => Promise<unknown> }

// A glob, not an import: a checkout that hasn't built the core still builds the app.
const built = import.meta.glob<Built>('./pkg/core.js')

/**
 * The core's wasm, ready; null if it isn't built. `wasm`: its bytes (a test has no fetch of the
 * page's files), else fetched from beside the module.
 */
export async function loadWasm(wasm?: BufferSource): Promise<CoreWasm | null> {
  const load = built['./pkg/core.js']
  if (!load) return null
  const mod = await load()
  await mod.default(wasm ? { module_or_path: wasm } : undefined)
  return mod
}

/**
 * The core and its host. The host reaches every service the nodes use (three.js, Tone.js), so it
 * comes with the core and not with the app's first download.
 */
export async function loadCore(bytes?: BufferSource): Promise<CoreModule | null> {
  if (!built['./pkg/core.js']) return null
  const [wasm, { PageHost }] = await Promise.all([loadWasm(bytes), import('./host')])
  return wasm && { Core: wasm.Core, NodeRunner: wasm.NodeRunner, PageHost }
}
