/** Where custom nodes come from: the desktop app's folder, or the browser app's own storage. */
import { customNodeStorage } from '@/services/database'
import type { TrustTier } from '@/services/security/trust'
import { linkedFolders } from './linkedFolders'
import type { NodePackage } from './packages'

/** A package's two files, ready to load: its TypeScript is JavaScript by now. */
export interface NodeFiles {
  definition: unknown
  code?: string
  wasm?: Uint8Array
  /** Of a linked folder's: what they were when read (`stampOf`). */
  stamp?: string
}

export interface NodeSource {
  /** By where it's from, whatever it says of itself (SECURITY_MODEL step 3). */
  readonly trust: Exclude<TrustTier, 'core'>
  list(): Promise<string[]>
  read(name: string): Promise<NodeFiles>
  /** Calls back when a package's files change, or it's gone. */
  watch?(changed: (name: string) => void): Promise<void>
  /** After a change, where `read` gives what was kept: the files as they are now, and keeping those that load. */
  readChanged?(name: string): Promise<NodeFiles>
  keepChanged?(name: string, files: NodeFiles): Promise<void>
}

/** A package as it was picked, ready to load. */
export async function filesOf({ definition, executor }: NodePackage): Promise<NodeFiles> {
  const { file, source = '', wasm } = executor
  if (wasm) return { definition, wasm }
  return { definition, code: file === 'executor.ts' ? await (await import('./stripTypes')).stripTypes(source) : source }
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

/**
 * What was added here, each after someone looked at it and said yes. A package's name is its node's id.
 * One whose folder is linked follows it, which was said yes to as well.
 */
export const storedSource: NodeSource = {
  trust: 'community',
  list: () => customNodeStorage.ids(),
  async read(id) {
    const stored = await customNodeStorage.get(id)
    if (!stored) throw new Error("it isn't in this browser any more")
    return stored
  },
  async watch(changed) {
    for (const { id, link } of await customNodeStorage.all()) if (link) linkedFolders.set(id, link)
    await linkedFolders.watch(changed)
  },
  async readChanged(id) {
    const node = await linkedFolders.read(id)
    return { ...await filesOf(node), stamp: node.stamp }
  },
  async keepChanged(id, { stamp, ...files }) {
    const { addedAt, link } = (await customNodeStorage.get(id)) ?? {}
    if (addedAt && link) await customNodeStorage.save({ id, ...files, addedAt, link: { ...link, stamp: stamp! } })
  },
}
