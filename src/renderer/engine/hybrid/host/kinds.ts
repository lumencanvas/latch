/**
 * What kind of page object a value is, for the Rust nodes: an object that isn't plain data crosses
 * to them as a handle, `handle:<kind>#<n>` (latch-wasm/src/bridge.rs), and a node tells a texture
 * from a video by its kind, where a TypeScript node asks `instanceof`.
 */
import * as THREE from 'three'

const is = (name: string, v: object): boolean => {
  const c = (globalThis as Record<string, unknown>)[name]
  return typeof c === 'function' && v instanceof (c as new () => object)
}

/** `blob:<type>:<extension>`: what FFmpeg reads a file as. A File's name has its extension. */
function blobKind(blob: Blob): string {
  const type = blob.type.split(';')[0].replace(/[:#]/g, '')
  const name = is('File', blob) ? (blob as File).name : ''
  return `blob:${type}:${/\.([a-z0-9]{2,4})$/i.exec(name)?.[1]?.toLowerCase() ?? ''}`
}

export function kindOf(v: unknown): string {
  if (typeof v !== 'object' || v === null) return 'js'
  if (v instanceof THREE.Texture) return 'texture'
  if (is('HTMLVideoElement', v)) return 'video'
  if (is('ImageData', v)) return 'image-data'
  if (is('HTMLImageElement', v)) return 'image'
  if (is('HTMLCanvasElement', v)) return 'canvas'
  if (is('OffscreenCanvas', v)) return 'offscreen'
  if (is('ImageBitmap', v)) return 'bitmap'
  if (is('VideoFrame', v)) return 'frame'
  // The nodes know a device by its id, whichever object the browser gives for it.
  if (is('BluetoothDevice', v)) return `ble-device#${(v as BluetoothDevice).id}`
  if (is('Blob', v)) return blobKind(v as Blob)
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return 'bytes'
  // Tone's nodes, the browser's and their wrappers have no class in common: what connects is a sound.
  if (['connect', 'disconnect'].every((m) => typeof (v as Record<string, unknown>)[m] === 'function')) return 'audio'
  return 'js'
}
