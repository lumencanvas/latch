/**
 * Meshes packed with Draco (`KHR_draco_mesh_compression`): three's DRACOLoader, which unpacks them in
 * workers with Google's decoder. Both are fetched the first time a file has such a mesh.
 */
import type { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js'

/** What GLTFLoader calls on the loader it's given (`decodeDracoFile` isn't in three's types). */
type Decode = (
  buffer: ArrayBuffer,
  onLoad: (geometry: unknown) => void,
  attributeIDs: Record<string, number>,
  attributeTypes: Record<string, string>,
  vertexColorSpace: string,
  onError: (error: unknown) => void,
) => Promise<void>

let loading: Promise<DRACOLoader> | undefined

function dracoLoader(): Promise<DRACOLoader> {
  loading ??= Promise.all([
    import('three/examples/jsm/loaders/DRACOLoader.js'),
    // glTF's build of the decoder: triangles only, and a third of the size.
    import('three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?url'),
    import('three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url'),
  ]).then(([{ DRACOLoader }, js, wasm]) => new DRACOLoader().setDecoderPath({ js: js.default, wasm: wasm.default }))
  return loading
}

/** A worker's own report of a file it couldn't unpack. */
const isReport = (e: unknown): e is { type: 'error'; error: string } =>
  typeof e === 'object' && e !== null && (e as { type?: unknown }).type === 'error'

const lazy = {
  // GLTFLoader's hint that a file has Draco meshes: they're asked for right after it.
  preload() {
    return this
  },
  decodeDracoFile: (async (buffer, onLoad, ids, types, colorSpace, onError) => {
    const failed = (e: unknown) => {
      if (isReport(e)) return onError(new Error(e.error))
      // The decoder itself didn't arrive: the next file asks for it again.
      loading = undefined
      onError(e)
    }
    try {
      const loader = (await dracoLoader()) as unknown as { decodeDracoFile: Decode }
      await loader.decodeDracoFile(buffer, onLoad, ids, types, colorSpace, failed)
    } catch (e) {
      failed(e)
    }
  }) satisfies Decode,
}

/** The loader to give a GLTFLoader (`setDRACOLoader`), which costs nothing until it's used. */
export const draco = lazy as unknown as DRACOLoader
