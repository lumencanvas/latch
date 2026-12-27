/** Where custom nodes come from: the desktop app's folder, or the browser app's own storage. */
import { customNodeStorage } from '@/services/database'
import type { TrustTier } from '@/services/security/trust'

/** A package's two files, ready to load: its TypeScript is JavaScript by now. */
export interface NodeFiles {
  definition: unknown
  code?: string
  wasm?: Uint8Array
}

export interface NodeSource {
  /** By where it's from, whatever it says of itself (SECURITY_MODEL step 3). */
  readonly trust: Exclude<TrustTier, 'core'>
  list(): Promise<string[]>
  read(name: string): Promise<NodeFiles>
  /** Calls back when a package's files change, or it's gone. */
  watch?(changed: (name: string) => void): Promise<void>
}

type Bridge = NonNullable<Window['electronAPI']>['customNodes']

/** A folder of the person's own: what they put there is theirs. */
export const folderSource = (bridge: Bridge): NodeSource => ({
  trust: 'local',
  async list() {
    const scan = await bridge.scanDirectory()
    if (!scan.success) throw new Error(scan.error)
    return scan.packages
  },
  async read(name) {
    const { definition, ...def } = await bridge.readDefinition(name)
    if (!def.success || !definition) throw new Error(def.error ?? "definition.json can't be read")
    const { code, wasm, ...exec } = await bridge.readExecutor(name)
    if (!exec.success || (code === undefined && !wasm)) throw new Error(exec.error ?? "its executor can't be read")
    return { definition, code, wasm }
  },
  async watch(changed) {
    const watching = await bridge.watchDirectory()
    if (!watching.success) throw new Error(watching.error)
    bridge.onFileChange(({ packageName }) => changed(packageName))
  },
})

/** What was added here, each after someone looked at it and said yes. A package's name is its node's id. */
export const storedSource: NodeSource = {
  trust: 'community',
  list: () => customNodeStorage.ids(),
  async read(id) {
    const stored = await customNodeStorage.get(id)
    if (!stored) throw new Error("it isn't in this browser any more")
    return stored
  },
}
