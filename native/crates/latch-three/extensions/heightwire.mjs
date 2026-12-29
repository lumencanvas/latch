// Heightfield 3D's surface drawn as a wireframe: `heightfield.mjs` without the bump map, which
// r187's BumpMapNode leaves out for a wireframe material (screen-space derivatives on thin lines).
export const name = 'heightwire';
export async function apply({ TSL, THREE, mat, props, sentinel }) {
  const { uniform, texture, uv, positionLocal, normalLocal } = TSL;
  const map = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  map.name = 'ext.heightMap';
  map.needsUpdate = true;
  const d = sentinel();
  const displacementScale = uniform(d).setName('displacementScale');
  props['ext.displacementScale'] = { kind: 'f32', value: [d] };
  mat.positionNode = positionLocal.add(normalLocal.normalize().mul(texture(map, uv()).x.mul(displacementScale)));
}
