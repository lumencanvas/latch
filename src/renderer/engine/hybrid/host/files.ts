/** The asset library, downloads and `blob:` URLs, for the Rust nodes. */
import { pickedFolder } from '@/services/files/pickedFolders'
import { assetStorageManager } from '@/services/assets'
import { saveFile } from '@/services/capture/recorder'
import { Tickets } from './tickets'

export class FilesHost {
  readonly pickedFolder = pickedFolder

  /** In an object, since a file the library doesn't have is an answer too. */
  private readonly urls = new Tickets<{ url: string | null }>()
  private readonly added = new Tickets<{ id: string } | { failed: string }>()

  assetAsk(id: string): number {
    return this.urls.start(assetStorageManager.getAssetUrl(id).then((url) => ({ url: url ?? null }), () => ({ url: null })))
  }

  assetTake(ticket: number): { url: string | null } | undefined {
    return this.urls.take(ticket)
  }

  assetAdd(name: string, type: string, bytes: Uint8Array<ArrayBuffer>): number {
    return this.added.start(assetStorageManager.uploadAsset(new File([bytes], name, { type })).then(({ id }) => ({ id }), (e) => ({ failed: e instanceof Error ? e.message : String(e) })))
  }

  takeAdded(ticket: number): { id: string } | { failed: string } | undefined {
    return this.added.take(ticket)
  }

  save(name: string, bytes: Uint8Array<ArrayBuffer>): void {
    saveFile(new Blob([bytes]), name)
  }

  objectUrl(blob: unknown): string {
    return blob instanceof Blob ? URL.createObjectURL(blob) : ''
  }

  objectUrlRevoke(url: string): void {
    URL.revokeObjectURL(url)
  }
}
