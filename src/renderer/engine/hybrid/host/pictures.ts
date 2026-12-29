/** Still pictures for the Rust nodes, loaded as an `<img>` loads one. */
import { Tickets } from './tickets'

export class PicturesHost {
  private readonly bitmaps = new Tickets<{ bitmap: ImageBitmap | null }>(({ bitmap }) => bitmap?.close())
  private readonly loads = new Tickets<{ image: HTMLImageElement | null }>()

  load(url: string, crossOrigin: string | undefined): number {
    const image = new Image()
    if (crossOrigin !== undefined) image.crossOrigin = crossOrigin
    const ended = new Promise<{ image: HTMLImageElement | null }>((resolve) => {
      image.onload = () => resolve({ image })
      image.onerror = () => resolve({ image: null })
    })
    image.src = url
    return this.loads.start(ended)
  }

  take(ticket: number): { image: HTMLImageElement | null } | undefined {
    return this.loads.take(ticket)
  }

  cancel(ticket: number): void {
    this.loads.drop(ticket)
  }

  /** A model's picture, decoded as three's glTF loader decodes one (`ImageBitmapLoader`). */
  decode(type: string, bytes: Uint8Array): number {
    const blob = new Blob([bytes.slice()], { type })
    return this.bitmaps.start(createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).then((bitmap) => ({ bitmap }), () => ({ bitmap: null })))
  }

  decoded(ticket: number): { bitmap: ImageBitmap | null } | undefined {
    return this.bitmaps.take(ticket)
  }
}
