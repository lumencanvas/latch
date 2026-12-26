/** The asset library, downloads and `blob:` URLs, for the Rust nodes. */
import { assetStorageManager } from '@/services/assets'
import { saveFile } from '@/services/capture/recorder'
import { Tickets } from './tickets'

export class FilesHost {
  /** In an object, since a file the library doesn't have is an answer too. */
  private readonly urls = new Tickets<{ url: string | null }>()

  assetAsk(id: string): number {
    return this.urls.start(assetStorageManager.getAssetUrl(id).then((url) => ({ url: url ?? null }), () => ({ url: null })))
  }

  assetTake(ticket: number): { url: string | null } | undefined {
    return this.urls.take(ticket)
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
