/**
 * In the browser app, a custom node's folder on the computer, linked: read again each time its files
 * are saved, as the desktop app's folder is. Chrome and Edge can (the File System Access API).
 *
 * A linked node is kept in this browser as any other added here is, as it last loaded, so it works while
 * its folder can't be read. After a reload the browser may want to be asked about the folder again:
 * its link then waits, and only a click asks (`wake`).
 */
import { shallowReactive } from 'vue'
import type { FolderLink } from '@/services/database'
import { fileIn } from '@/utils/pickedFiles'
import { DEFINITION, EXECUTORS, readPackage, stampOf, type NodePackage, type PickedFile } from './packages'

/** What TypeScript's DOM library leaves out, as only some browsers have it. */
type Picker = (options: { id: string; mode: 'read' }) => Promise<FileSystemDirectoryHandle>
type Permission = (options: { mode: 'read' }) => Promise<PermissionState>
type Asked = FileSystemDirectoryHandle & { queryPermission?: Permission; requestPermission?: Permission }

const picker = () => (globalThis as { showDirectoryPicker?: Picker }).showDirectoryPicker

/** Whether this browser can keep reading a folder it's shown once. */
export const canLink = (): boolean => typeof picker() === 'function'

/** The folder someone picks (only a click may ask), or null when they pick none. */
export async function pickFolder(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await picker()!({ id: 'custom-nodes', mode: 'read' })
  } catch (error) {
    if ((error as Error).name === 'AbortError') return null
    throw error
  }
}

/** A saved file is seen within this. */
const EVERY = 1000

interface Linked extends FolderLink {
  /** The browser won't read the folder until someone lets it again. */
  waiting: boolean
}

/** The files a node is made of, of those in its folder. None when the folder is gone. */
async function filesOf({ root, path }: FolderLink): Promise<PickedFile[]> {
  const missing = (error: Error) => {
    if (error.name === 'NotFoundError') return undefined
    throw error
  }
  let folder: FileSystemDirectoryHandle | undefined = root
  for (const name of path.split('/').filter(Boolean)) folder = await folder?.getDirectoryHandle(name).catch(missing)
  if (!folder) return []
  const files = await Promise.all([DEFINITION, ...EXECUTORS].map((name) => fileIn(folder, name).catch(missing)))
  return files.filter((f) => f !== undefined)
}

async function mayRead(root: Asked): Promise<boolean> {
  return !root.queryPermission || (await root.queryPermission({ mode: 'read' })) === 'granted'
}

class LinkedFolders {
  /** By the node's id. */
  readonly links = shallowReactive(new Map<string, Linked>())
  /** Each folder's files as last looked at, so that a mistake is told once and not every second. */
  private seen = new Map<string, string>()
  private changed: ((id: string) => void) | null = null
  private timer: ReturnType<typeof setTimeout> | undefined

  /** Look at them from now on, and call back with each node whose files changed. */
  async watch(changed: (id: string) => void): Promise<void> {
    this.changed = changed
    await this.look()
  }

  /** The node is linked from now on, or not any more. */
  set(id: string, link?: FolderLink): void {
    this.seen.delete(id)
    if (link) this.links.set(id, { ...link, waiting: false })
    else this.links.delete(id)
    this.later()
  }

  /** The node as its folder has it now. */
  async read(id: string): Promise<NodePackage> {
    const node = await readPackage('', await filesOf(this.links.get(id)!))
    // Every flow with one would lose it, and another's might be taken over.
    if (node.checked.id !== id) throw new Error(`its id is “${node.checked.id}” now: link its folder again to have that one`)
    return node
  }

  /** Ask the browser to read the waiting folders again, or one node's. In a click. */
  async wake(only?: string): Promise<void> {
    for (const [id, link] of this.links) {
      if (!link.waiting || (only && id !== only)) continue
      // (One click may ask once: for a second folder it can be refused, and that one goes on waiting.)
      await (link.root as Asked).requestPermission?.({ mode: 'read' }).catch(() => {})
    }
    await this.look()
  }

  private later(): void {
    clearTimeout(this.timer)
    if (this.changed && this.links.size) this.timer = setTimeout(() => void this.look(), EVERY)
  }

  private async look(): Promise<void> {
    clearTimeout(this.timer)
    for (const [id, link] of [...this.links]) {
      const stamp = await mayRead(link.root).then(async (may) => (may ? stampOf(await filesOf(link)) : null)).catch(() => null)
      if (this.links.get(id) !== link) continue // unlinked, or linked anew, meanwhile
      if (link.waiting !== (stamp === null)) this.links.set(id, { ...link, waiting: stamp === null })
      if (stamp === null || stamp === (this.seen.get(id) ?? link.stamp)) continue
      this.seen.set(id, stamp)
      this.changed?.(id)
    }
    this.later()
  }
}

export const linkedFolders = new LinkedFolders()
