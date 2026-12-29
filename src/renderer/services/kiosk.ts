/**
 * Kiosk mode, the page's half (main: `src/main/kiosk.ts`). Main says when kiosk mode is on and
 * which flow (an id, or a name from the `--kiosk` flag); this opens that flow, plays it, shows its
 * Main Output alone, and tells main each second that the engine is still making frames (main's
 * watchdog reloads the page when the beats stop). When main ends kiosk mode (the exit chord, or it
 * gave up) the editor comes back and says why.
 */

export interface KioskState {
  active: boolean
  flow: string | null
  /** Main plays it in the native player: hand the flow over. */
  native: boolean
  gaveUp: string | null
}

/** What main plays natively (main: `player.ts`). */
export interface KioskShowRequest { flowId: string; name: string; flow: string; connections: string; kokoro?: boolean }

export interface KioskApi {
  get: () => Promise<KioskState>
  alive: () => Promise<void>
  show: (request: KioskShowRequest) => Promise<void>
  problem: (message: string) => Promise<void>
  onChange: (callback: (state: KioskState) => void) => () => void
}

interface FlowLike {
  id: string
  name: string
  isSubflow?: boolean
  nodes: Array<{ id: string; data?: { nodeType?: string } }>
}

export interface KioskDeps {
  api?: KioskApi
  flows: () => FlowLike[]
  open: (flowId: string) => void
  play: () => Promise<void> | void
  /** The flow as the native player takes it. */
  request: (flowId: string) => Promise<KioskShowRequest | null>
  frameCount: () => number
  /** Show the output alone (null: the flow has no Main Output). */
  perform: (outputId: string | null) => void
  /** Back to the editor, with what to say (null: the person left kiosk mode). */
  leave: (why: string | null) => void
  every?: (fn: () => void, ms: number) => () => void
}

let running = false

/** Whether this page is playing a kiosk flow: nodes that may reopen remembered devices ask this. */
export function isKioskRunning(): boolean {
  return running
}

function desktopApi(): KioskApi | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as unknown as { electronAPI?: { kiosk?: KioskApi } }).electronAPI?.kiosk
}

/** The flow `ref` names: its id, else a flow called that (ignoring case). */
export function findKioskFlow(flows: FlowLike[], ref: string): FlowLike | null {
  const own = flows.filter((f) => !f.isSubflow)
  return own.find((f) => f.id === ref) ?? own.find((f) => f.name.trim().toLowerCase() === ref.trim().toLowerCase()) ?? null
}

/** Watch main's kiosk state; returns a function that stops watching. Does nothing on the web. */
export function watchKiosk(deps: KioskDeps): () => void {
  const api = deps.api ?? desktopApi()
  if (!api) return () => {}
  const every = deps.every ?? ((fn, ms) => {
    const t = setInterval(fn, ms)
    return () => clearInterval(t)
  })
  let stopBeat: (() => void) | null = null
  let playing: string | null = null
  // What was last said, kept across reloads: main keeps its reason (Settings shows it), and every
  // reload would otherwise say it again and leave the editor for it.
  const TOLD = 'latch-kiosk-told'
  const told = {
    get: (): string | null => { try { return sessionStorage.getItem(TOLD) } catch { return null } },
    set: (v: string) => { try { sessionStorage.setItem(TOLD, v) } catch { /* private mode */ } },
  }

  const enter = async (ref: string, native: boolean) => {
    const flow = findKioskFlow(deps.flows(), ref)
    if (!flow) {
      await api.problem(`Kiosk mode stopped: there is no flow called "${ref}".`)
      return
    }
    playing = ref
    const output = flow.nodes.find((n) => n.data?.nodeType === 'main-output')?.id ?? null
    if (native) {
      if (!output) throw new Error('the native player shows a Main Output, and this flow has none. Turn off Play It Natively in Settings.')
      const request = await deps.request(flow.id)
      if (request) await api.show(request)
      return
    }
    running = true
    deps.open(flow.id)
    await deps.play()
    deps.perform(output)
    let last = deps.frameCount()
    stopBeat?.()
    stopBeat = every(() => {
      const n = deps.frameCount()
      if (n !== last) void api.alive().catch(() => {})
      last = n
    }, 1000)
  }

  const take = (state: KioskState) => {
    if (state.active && state.flow && playing !== state.flow) void enter(state.flow, state.native).catch((e) => api.problem(`Kiosk mode stopped: ${e instanceof Error ? e.message : String(e)}`))
    else if (!state.active && (playing || state.gaveUp)) {
      stopBeat?.()
      stopBeat = null
      const was = playing
      playing = null
      running = false
      // Say why once (main sends the same state again whenever a setting changes).
      const why = state.gaveUp && state.gaveUp !== told.get() ? state.gaveUp : null
      if (why) told.set(why)
      if (was || why) deps.leave(why)
    }
  }

  const stopChange = api.onChange(take)
  void api.get().then(take, () => {})
  return () => {
    stopChange()
    stopBeat?.()
    running = false
  }
}
