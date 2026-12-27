import type * as THREE from 'three'

/**
 * Glow takes each copy's own colour: the emissive term is multiplied by the instance colour (a shared
 * emissive colour washed every copy toward the same tint). three.js defines USE_COLOR in the fragment
 * shader for instance colours.
 */
export function glowPerCopy(material: THREE.Material): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 totalEmissiveRadiance = emissive;',
      '#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )\n  vec3 totalEmissiveRadiance = emissive * vColor.rgb;\n#else\n  vec3 totalEmissiveRadiance = emissive;\n#endif',
    )
  }
  material.customProgramCacheKey = () => 'latch-instance-glow'
}
