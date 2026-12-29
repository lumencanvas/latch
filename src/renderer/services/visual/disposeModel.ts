import * as THREE from 'three'

/**
 * Helper to dispose a GLTF group and all its resources
 */
export function disposeGLTFGroup(group: THREE.Group): void {
  // A loaded model owns its textures too (glTF, OBJ, FBX, USD maps): free them with the materials.
  const freeMaterial = (m: THREE.Material) => {
    for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose()
    m.dispose()
  }
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.geometry?.dispose()
      if (Array.isArray(child.material)) {
        child.material.forEach(freeMaterial)
      } else if (child.material) {
        freeMaterial(child.material)
      }
    }
  })
}
