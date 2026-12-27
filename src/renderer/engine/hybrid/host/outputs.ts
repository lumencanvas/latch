/** What the flow shows: its output surfaces, their windows, and keeping the screen on. */
import * as THREE from 'three'
import { updateOutputSurface } from '@/services/output/frames'
import { disposeOutputSurface } from '@/services/output/surface'
import { holdScreenAwake } from '@/services/output/wakeLock'
import { isOutputWindowOpen } from '@/services/output/windows'

export class OutputsHost {
  /** Each hold's release: the nodes say only that one more, or one less, holds. */
  private readonly holds: Array<() => void> = []

  show(id: string, texture: unknown): void {
    updateOutputSurface(id, texture instanceof THREE.Texture ? texture : null)
  }

  free(id: string): void {
    disposeOutputSurface(id)
  }

  windowOpen(id: string): boolean {
    return isOutputWindowOpen(id)
  }

  screenAwake(hold: boolean): void {
    if (hold) this.holds.push(holdScreenAwake())
    else this.holds.pop()?.()
  }
}
