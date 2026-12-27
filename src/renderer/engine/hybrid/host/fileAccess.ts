/**
 * The files File Open reads and Save File writes, for the Rust nodes: the app's file access holds
 * them, picked with the nodes' buttons whether the flow plays or not.
 */
import { canSaveInPlace, latestSave, openedFile, preloadFileAccess, reloadFile, rememberSave, saveTarget, saveTo, toBlob, type OpenedFile, type SaveFormat } from '@/services/files/fileAccess'
import { messageOf } from './messages'
import { Tickets } from './tickets'

export class FileAccessHost {
  private readonly reloading = new Set<string>()
  /** Each node's last write: the next waits for it. */
  private readonly writes = new Map<string, Promise<unknown>>()
  private readonly ended = new Tickets<{ failed?: string }>()

  opened(node: string): OpenedFile | undefined {
    preloadFileAccess()
    return openedFile(node)
  }

  reload(node: string): void {
    if (this.reloading.has(node)) return
    this.reloading.add(node)
    void reloadFile(node).finally(() => this.reloading.delete(node))
  }

  remember(node: string, data: unknown, fileName: string, format: SaveFormat): void {
    rememberSave(node, data, fileName, format)
  }

  /** The file chosen; or whether one must be. */
  target(node: string): string | boolean {
    preloadFileAccess()
    return saveTarget(node)?.name ?? canSaveInPlace()
  }

  save(node: string, fileName: string): number {
    // What's written is read as the write starts.
    const write = (): Promise<string> => {
      const latest = latestSave(node)
      return saveTo(node, toBlob(latest?.data, latest?.format ?? 'auto'), latest?.fileName ?? fileName)
    }
    const before = this.writes.get(node)
    const wrote = (before ? before.then(write) : write()).then(() => ({}), (e: unknown) => ({ failed: messageOf(e) }))
    this.writes.set(node, wrote)
    void wrote.then(() => {
      if (this.writes.get(node) === wrote) this.writes.delete(node)
    })
    return this.ended.start(wrote)
  }

  saved(ticket: number): { failed?: string } | undefined {
    return this.ended.take(ticket)
  }
}
