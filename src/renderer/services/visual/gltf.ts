/** three's glTF loader as LATCH uses it: it reads files whose buffers are packed with meshopt, too. */
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

/** Teaches a loader someone else made to read them. */
export function packedBuffers<L extends { setMeshoptDecoder(decoder: typeof MeshoptDecoder): unknown }>(loader: L): L {
  loader.setMeshoptDecoder(MeshoptDecoder)
  return loader
}

export const gltfLoader = (): GLTFLoader => packedBuffers(new GLTFLoader())
