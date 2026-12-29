/** Files someone picked or dropped, with the folders they're in. */
import type { PickedFile } from '@/services/customNodes/packages'

const picked = (file: File, path: string): PickedFile =>
  ({ path, size: file.size, modified: file.lastModified, bytes: async () => new Uint8Array(await file.arrayBuffer()) })

export const fromInput = (files: FileList): PickedFile[] =>
  [...files].map((f) => picked(f, f.webkitRelativePath || f.name))

/** Folders no node's own files are in, and which can hold thousands. */
const SKIPPED = /^(node_modules|target|\..+)$/

async function under(entry: FileSystemEntry, folder: string): Promise<PickedFile[]> {
  const path = folder + entry.name
  if (entry.isFile) return [picked(await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)), path)]
  if (SKIPPED.test(entry.name)) return []
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  const found: PickedFile[] = []
  // A folder is read about a hundred entries at a time, until it gives none.
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no))
    if (!some.length) return found
    for (const e of some) found.push(...await under(e, `${path}/`))
  }
}

export const fileIn = async (folder: FileSystemDirectoryHandle, name: string, path = name): Promise<PickedFile> =>
  picked(await (await folder.getFileHandle(name)).getFile(), path)

/** A folder the browser was let read. */
export async function fromFolder(folder: FileSystemDirectoryHandle, path = `${folder.name}/`): Promise<PickedFile[]> {
  const found: PickedFile[] = []
  for await (const [name, entry] of folder.entries()) {
    if (entry.kind === 'file') found.push(await fileIn(folder, name, path + name))
    else if (!SKIPPED.test(name)) found.push(...await fromFolder(entry as FileSystemDirectoryHandle, `${path}${name}/`))
  }
  return found
}

export async function fromDrop(data: DataTransfer): Promise<PickedFile[]> {
  // All of them now: the drop's data is gone after the first wait.
  const entries = [...data.items].map((i) => i.webkitGetAsEntry()).filter((e) => e !== null)
  return (await Promise.all(entries.map((e) => under(e, '')))).flat()
}
