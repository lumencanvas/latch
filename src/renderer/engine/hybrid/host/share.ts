/** Pictures shared with other apps, for the Rust Syphon / Spout nodes: the page's own service. */
import * as THREE from 'three'
import { sharedPicture, sharePicture } from '@/services/share/pictures'

export class ShareHost {
  /** No `name` (Rust's `None` comes as undefined): no more. What's wrong, or null. */
  share(node: string, name: string | undefined, flip: boolean, texture: unknown): string | null {
    return sharePicture(node, name === undefined ? null : { name, flip }, texture instanceof THREE.Texture ? texture : null)
  }

  /** No `source`: no more. The picture, once there's one, or what's wrong. */
  receive(node: string, source: string | undefined, flip: boolean): { image: HTMLCanvasElement; width: number; height: number } | string | null {
    const { picture, error } = sharedPicture(node, source === undefined ? null : { source, flip })
    return error ?? picture
  }
}
