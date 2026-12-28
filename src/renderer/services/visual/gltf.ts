/** three's glTF loader as LATCH uses it: it reads files packed with meshopt or Draco, too. */
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { draco } from './draco'

interface Unpacks {
  setMeshoptDecoder(decoder: typeof MeshoptDecoder): unknown
  setDRACOLoader(loader: typeof draco): unknown
}

/** Teaches a loader someone else made to read them. */
export function packedBuffers<L extends Unpacks>(loader: L): L {
  loader.setMeshoptDecoder(MeshoptDecoder)
  loader.setDRACOLoader(draco)
  return loader
}

export const gltfLoader = (): GLTFLoader => packedBuffers(new GLTFLoader())
