// Particles 3D's sprites (three.quarks 0.18's SpriteBatch, billboard mode): the batch's
// ShaderMaterial (particle_vert, particle_frag), which r187's node renderer can't run, as TSL on
// the instanced quad three.c draws in its place. Each copy is a particle, its numbers the batch's
// per-particle attributes (offset, rotation, size, uvTile, color as particleColor: BILLBOARD_LAYOUT):
//   vertex: mvPosition = modelViewMatrix * (offset, 1); mvPosition.xy += the quad's corner times
//           size.xy, turned by rotation; clip = projectionMatrix * mvPosition;
//   fragment: vColor * texture(map, uv) (the batch's mapTransform is the identity and its tile
//           count 1), its alpha the colour's (r187 multiplies a colour node's alpha by the
//           material's opacity, 1).
// quarks' fragment shader writes its colour without three's colour-space step, so the canvas
// holds the linear numbers as they are; r187's output pass encodes sRGB, so the colour is decoded
// here first and comes out as the same bytes.
//
// Filled at run time by the host's hook: `sprite` (the module's sprite).
export const name = 'quarks';
export async function apply({ TSL, THREE, mat, kind }) {
  const { attribute, vec4, vec2, cos, sin, positionGeometry, modelViewMatrix, cameraProjectionMatrix, texture, uv, varying, sRGBTransferEOTF, materialColor } = TSL;
  if (kind === 'depth') return;
  const sprite = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  sprite.magFilter = THREE.LinearFilter;
  sprite.minFilter = THREE.LinearMipmapLinearFilter;
  sprite.generateMipmaps = true;
  sprite.wrapS = sprite.wrapT = THREE.ClampToEdgeWrapping;
  sprite.name = 'ext.sprite';
  sprite.needsUpdate = true;
  const offset = attribute('offset', 'vec3');
  const rotation = attribute('rotation', 'float');
  const size = attribute('size', 'vec3');
  // (named apart from three's vertex colour slot, `color`)
  const color = attribute('particleColor', 'vec4');
  const aligned = positionGeometry.xy.mul(size.xy);
  const turned = vec2(
    cos(rotation).mul(aligned.x).sub(sin(rotation).mul(aligned.y)),
    sin(rotation).mul(aligned.x).add(cos(rotation).mul(aligned.y)),
  );
  const mv = modelViewMatrix.mul(vec4(offset, 1.0));
  mat.vertexNode = cameraProjectionMatrix.mul(vec4(mv.xy.add(turned), mv.z, mv.w));
  const vColor = varying(color);
  const c = vColor.mul(texture(sprite, uv()));
  // (times the material's colour, white: three.c's basic programs keep material.color)
  mat.colorNode = vec4(sRGBTransferEOTF(c.rgb).mul(materialColor), c.a);
}
