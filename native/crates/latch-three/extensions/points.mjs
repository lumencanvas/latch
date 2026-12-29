// Points with a PointsMaterial (Points 3D) as WebGL draws them. r187's node renderer draws a
// `Points` one pixel wide whatever its size, so three.c draws an instanced quad in its place,
// each copy a point: its centre (`pointPosition`, the object's own frame), its size
// (`pointSize`, PointsMaterial.size times the pixel ratio) and whether it shrinks with distance
// (`pointAttenuate`). As r187's points.glsl.js:
//   gl_PointSize = size, times scale / -mvPosition.z with sizeAttenuation and a perspective
//   camera, scale half the drawing height; clamped to Chrome's ALIASED_POINT_SIZE_RANGE, 1 to
//   511 (measured); the square centred on the point, its map read at (gl_PointCoord.x,
//   1 - gl_PointCoord.y), which is the quad's uv.
// The material is a basic one: colour times map times the point's own colour (`pointColor`, white
// without `vertexColors`), opacity times their alphas, alpha test and blending, as PointsMaterial's. A point whose centre is off screen still draws what of it is on
// screen (Chrome does too, measured); one past the near or far plane is clipped whole, as a
// point is. Fog would read the quad's corner, not the point: no node puts fog on a scene.
//
// Filled at run time by the host's hook: `renderSize`, the draw's size in pixels.
export const name = 'points';
export async function apply({ TSL, THREE, mat, props, sentinel, kind }) {
  const { attribute, uniform, varying, vec4, materialColor, positionGeometry, modelViewMatrix, cameraProjectionMatrix, select, clamp } = TSL;
  if (kind === 'depth') return;
  const w = sentinel();
  const h = sentinel();
  const renderSize = uniform(new THREE.Vector2(w, h)).setName('renderSize');
  props['ext.renderSize'] = { kind: 'vec2', value: [w, h] };
  const center = attribute('pointPosition', 'vec3');
  const size = attribute('pointSize', 'float');
  const attenuate = attribute('pointAttenuate', 'float');
  const mv = modelViewMatrix.mul(vec4(center, 1));
  const clip = cameraProjectionMatrix.mul(mv);
  // (isPerspectiveMatrix: projectionMatrix[2][3] == -1)
  const perspective = cameraProjectionMatrix.element(2).w.equal(-1);
  const scaled = select(attenuate.greaterThan(0.5).and(perspective), size.mul(renderSize.y.mul(0.5).div(mv.z.negate())), size);
  const pixels = clamp(scaled, 1, 511);
  // The quad's corners (-1 to 1) half the point's size out from its centre: size / renderSize in
  // clip units per unit of w.
  mat.vertexNode = vec4(clip.xy.add(positionGeometry.xy.mul(pixels).div(renderSize).mul(clip.w)), clip.z, clip.w);
  mat.colorNode = vec4(materialColor).mul(varying(attribute('pointColor', 'vec4')));
}
