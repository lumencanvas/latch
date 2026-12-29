/**
 * The files 3D Model and Gaussian Splat open: a URL, or a file of the library's (or a sample) by its
 * id, whose name says what it is.
 */
import type * as THREE from 'three'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { isSampleId, sampleById } from '@/services/assets/samples'
import { assetStorage } from '@/services/database'
import { modelFormatOf, type ModelFormat } from './modelFormat'
import { loadSplat, SPLAT_FORMATS, splatFormatOf, type Spark, type SplatFormat, type SplatMesh } from './splats'
import { getThreeRenderer } from './ThreeRenderer'

export interface SceneFile {
  /** Loaded when there is no `file`. */
  url: string
  /** A library file's id, or a sample's. */
  file: string
  /** The Format control: `auto` reads it from the name. */
  format: string
}

async function inLibrary(id: string): Promise<{ href: string; name: string }> {
  const href = await assetStorageManager.getAssetUrl(id)
  if (!href) throw new Error("the file isn't in this browser's library")
  const name = isSampleId(id) ? sampleById(id)?.file : (await assetStorage.getById(id))?.name
  return { href, name: name ?? '' }
}

export async function loadModelFile({ url, file, format }: SceneFile): Promise<THREE.Group> {
  const { href, name } = file ? await inLibrary(file) : { href: url, name: url }
  return getThreeRenderer().loadModel(href, format === 'auto' ? modelFormatOf(name) || 'gltf' : (format as ModelFormat))
}

export async function loadSplatFile(lib: Spark, { url, file, format }: SceneFile, onProgress?: (fraction: number) => void): Promise<SplatMesh> {
  const chosen = (SPLAT_FORMATS as readonly string[]).includes(format) ? (format as SplatFormat) : undefined
  if (!file) return loadSplat(lib, { url, format: chosen ?? (splatFormatOf(url) || undefined) }, onProgress)
  const { href, name } = await inLibrary(file)
  const res = await fetch(href)
  if (!res.ok) throw new Error(`the file didn't load (${res.status})`)
  // Read here and named, so Spark can tell its type.
  return loadSplat(lib, { bytes: new Uint8Array(await res.arrayBuffer()), fileName: name, format: chosen }, onProgress)
}
