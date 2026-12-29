// A material's bump map (`bumpMap`, `bumpScale`), which three.c's materials have no field for: r187's
// MaterialNode normal for one, bumpMap(map.r, bumpScale), with the map read through its own transform.
//
// Filled at run time by the host's hook: `heightMap`, `heightTransform` and `bumpScale`.
export const name = 'bump';
export async function apply({ TSL, THREE, mat, props, sentinel, kind }) {
  if (kind === 'depth') return;
  const { uniform, texture, uv, vec3, bumpMap } = TSL;
  const map = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.name = 'ext.heightMap';
  map.needsUpdate = true;
  const at = Array.from({ length: 9 }, () => sentinel());
  const transform = uniform(new THREE.Matrix3().fromArray(at)).setName('heightTransform');
  props['ext.heightTransform'] = { kind: 'mat3', value: at };
  const b = sentinel();
  const bumpScale = uniform(b).setName('bumpScale');
  props['ext.bumpScale'] = { kind: 'f32', value: [b] };
  mat.normalNode = bumpMap(texture(map, transform.mul(vec3(uv(), 1)).xy).r, bumpScale);
}
