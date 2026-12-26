// Heightfield 3D's surface (src/renderer/registry/3d/heightfield-3d/node.ts): a grid lifted by a
// texture's brightness (displacementMap, displacementScale = Height) and lit through the same
// texture as a bump map (bumpMap, bumpScale = Height / 2). three.c's material has neither map, so
// this writes what r187's NodeMaterial builds for them: in setupPosition, positionLocal plus the
// normal times the map's red times the scale (no bias: the node leaves it 0); and MaterialNode's
// normal, bumpMap(map.r, bumpScale), which r187 leaves out for a wireframe material (`heightwire`
// is this without it: three.c's program states don't carry wireframe). Depth programs
// (shadows) are displaced too, as r187's shadow pass copies displacementMap to its material.
//
// Filled at run time by the host's hook: `heightMap` (the wired texture, sampled as the app's
// CanvasTexture: clamped, linear), `displacementScale` and `bumpScale`.
export const name = 'heightfield';
export async function apply({ TSL, THREE, mat, props, sentinel, kind }) {
  const { uniform, texture, uv, positionLocal, normalLocal, bumpMap } = TSL;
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
  if (kind === 'depth') return;
  const b = sentinel();
  const bumpScale = uniform(b).setName('bumpScale');
  props['ext.bumpScale'] = { kind: 'f32', value: [b] };
  mat.normalNode = bumpMap(texture(map, uv()).r, bumpScale);
}
