/** Still pictures for the Rust nodes, loaded as an `<img>` loads one. */
import { Tickets } from './tickets'

export class PicturesHost {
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
}
