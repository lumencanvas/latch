/**
 * The Rust core (native/crates/latch-wasm) as the page sees it, and its loading. `npm run
 * build:core` builds it into ./pkg (not committed); without it the app has only the TypeScript
 * engine, and `loadCore()` answers null.
 */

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
  resume(): CoreCall | null
  give(outputs: Map<string, unknown> | undefined, error?: string): void
  skip(): void
  late(node: string, outputs: Map<string, unknown> | undefined, error?: string): boolean
  end(): void
  inFrame(): boolean
  outputs(node: string): Map<string, unknown> | undefined
  error(node: string): string | undefined
  visible(): string[]
  onALoop(): string[]
  takeUpdates(): CoreUpdate[]
  takeJournal(): CoreJournal
  setOverride(node: string, control: string, value: unknown): void
  clearOverrides(): void
  press(node: string, button: string): boolean
  free(): void
}

export interface CoreModule {
  Core: {
    new (zone?: string, locale?: string): Core
    /** The node types the core runs itself. */
    types(): string[]
    kept(): Uint32Array
  }
}

type Built = CoreModule & { default: (input?: { module_or_path: unknown }) => Promise<unknown> }

// A glob, not an import: a checkout that hasn't built the core still builds the app.
const built = import.meta.glob<Built>('./pkg/core.js')

/**
 * The core, compiled and ready; null if it isn't built. `wasm`: its bytes (a test has no fetch of
 * the page's files), else fetched from beside the module.
 */
export async function loadCore(wasm?: BufferSource): Promise<CoreModule | null> {
  const load = built['./pkg/core.js']
  if (!load) return null
  const mod = await load()
  await mod.default(wasm ? { module_or_path: wasm } : undefined)
  return mod
}

/**
 * Whether this page runs on the Rust core: yes, unless the TypeScript engine was chosen.
 * `?engine=ts` or `?engine=rust` chooses, and the choice is kept (`latch.engine`), so a page
 * opened or reloaded without the query (the Control Panel's address has none) keeps it.
 */
export function rustCoreChosen(): boolean {
  try {
    const asked = new URLSearchParams(globalThis.location?.search ?? '').get('engine')
    if (asked === 'rust' || asked === 'ts') globalThis.localStorage?.setItem('latch.engine', asked)
    return (asked ?? globalThis.localStorage?.getItem('latch.engine')) !== 'ts'
  } catch {
    return true
  }
}
