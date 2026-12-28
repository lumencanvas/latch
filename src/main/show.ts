import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * A show: a folder with a flow and what it plays with, as `latch` reads one
 * (`native/crates/latch-cli/src/show.rs`), to play (player.ts) or export (exportApp.ts).
 *
 * The page hands over the flow and its connections and names no path, option or device: the asset
 * library and the custom nodes are this app's own, and the settings are main's.
 */
export interface ShowRequest {
  flowId: string
  name: string
  /** The flow file (`exportFlowJson`), its subflows in it. */
  flow: string
  /** Its connections (`exportConnections`), as JSON. */
  connections: string
  /** The person agreed to what Kokoro's voice loads (`kokoroAgreedNatively`). */
  kokoro?: boolean
}

/** The asset library's folder, and the custom nodes'. */
export interface ShowFolders {
  assets: () => string
  nodes: () => string
}

/** A flow with its media inline is a few MB; more than this isn't a flow. */
const MAX_BYTES = 256 * 1024 * 1024

/** What the page asked for, or null when it isn't a show. */
export function showRequest(raw: unknown): ShowRequest | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const text = (v: unknown, most: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= most
  if (!text(r.flowId, 128) || !text(r.flow, MAX_BYTES) || !text(r.connections, MAX_BYTES)) return null
  return { flowId: r.flowId, name: typeof r.name === 'string' ? r.name.slice(0, 200) : '', flow: r.flow, connections: r.connections, kokoro: r.kokoro === true }
}

/** The show written to `folder`, in place of what was there. Its connections hold keys: this user alone can read it. */
export function writeShow(folder: string, request: ShowRequest, folders: ShowFolders, settings: Record<string, unknown>): void {
  removeShow(folder)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const write = (name: string, text: string) => writeFileSync(join(folder, name), text, { mode: 0o600 })
  write('flow.latch', request.flow)
  write('connections.json', request.connections)
  // Folders not made yet (nothing uploaded, no custom node) are left out: `latch` wants the ones named.
  const present = Object.entries({ assets: folders.assets(), nodes: folders.nodes() }).filter(([, path]) => existsSync(path))
  write('show.json', JSON.stringify({ ...Object.fromEntries(present), ...(request.kokoro ? { kokoro: true } : {}), ...settings }))
}

export function removeShow(folder: string): void {
  rmSync(folder, { recursive: true, force: true })
}
