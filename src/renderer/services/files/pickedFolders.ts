/**
 * Folders picked with a node's button. A page can't open a folder again by itself, so its files are
 * kept for the session, and each node remembers the one it picked. Both engines read them here.
 */
import { defineLifecycle } from '@/engine/nodeState'

export interface PickedFolder {
  /** Its id for the session: `folder:N`. */
  source: string
  /** The .sfz files in it, by path, sorted. */
  sfz: string[]
}

/** Each folder's files by relative path (forward slashes, the folder's own name left out). */
const folders = new Map<string, Map<string, File>>()
let made = 0
const picked = new Map<string, PickedFolder>()

/** Keep a picked folder's files for this session. */
export function addFolder(files: Iterable<File & { webkitRelativePath?: string }>): PickedFolder {
  const map = new Map<string, File>()
  for (const f of files) {
    const rel = (f.webkitRelativePath || f.name).replace(/\\/g, '/')
    // Drop the picked folder's own name, so paths match what the .sfz refers to.
    map.set(rel.includes('/') ? rel.slice(rel.indexOf('/') + 1) : rel, f)
  }
  const source = `folder:${++made}`
  folders.set(source, map)
  return { source, sfz: [...map.keys()].filter((p) => p.toLowerCase().endsWith('.sfz')).sort() }
}

export function setPickedFolder(nodeId: string, folder: PickedFolder): void {
  picked.set(nodeId, folder)
}

export function pickedFolder(nodeId: string): PickedFolder | undefined {
  return picked.get(nodeId)
}

/** The file at `path` in a picked folder. */
export function folderFile(source: string, path: string): File | undefined {
  return folders.get(source)?.get(path)
}

defineLifecycle({
  label: 'picked-folders',
  gc: (valid) => {
    for (const id of [...picked.keys()]) if (!valid.has(id)) picked.delete(id)
    // Forget the files of folders no node uses any more.
    const inUse = new Set([...picked.values()].map((f) => f.source))
    for (const source of [...folders.keys()]) if (!inUse.has(source)) folders.delete(source)
  },
})

export function __resetFoldersForTest(): void {
  picked.clear()
  folders.clear()
  made = 0
}
