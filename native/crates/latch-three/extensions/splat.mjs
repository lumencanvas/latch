// Gaussian Splat's splats (Spark 2.4's SparkRenderer: shaders/splatVertex.glsl and
// splatFragment.glsl, as SparkRenderer sets them by default: packed splats, not covariance or 2DGS,
// maxStdDev √8, minAlpha 0.5/255, blurAmount 0.3, no pre-blur, falloff 1, clipXY 1.4, pixel radius
// 0 to 512, focalAdjustment 1, perspective). Spark's ShaderMaterial can't run on r187's node
// renderer, so this is that program as TSL on the instanced quad three.c draws in its place: each
// copy is a splat, its numbers per-copy attributes the host writes in Spark's draw order (back to
// front by distance) with Spark's accumulator rounding:
//   splatCenter, splatScale (the mesh's own frame), splatQuat (x, y, z, w), splatRgba (recoloured
//   and faded as SplatMesh does, alpha already doubled as the shader's `rgba.a *= 2.0` reads it).
// The mesh's transform is modelViewMatrix here, where Spark's accumulator applies it to each
// splat first: the same numbers but for f16 rounding of the transformed centre.
//
// Spark writes its colour with no colour-space step (encodeLinear is false for an sRGB canvas),
// so the canvas holds the numbers as they are; three.c encodes every colour as sRGB, so this one is
// decoded here first. Spark blends premultiplied (ONE, ONE_MINUS_SRC_ALPHA); three.c's normal
// blending of the straight colour gives the same.
//
// Filled at run time by the host's hook: `renderSize`, the draw's size in pixels.
export const name = 'splat';
export async function apply({ TSL, THREE, mat, props, sentinel, kind }) {
  const {
    attribute, uniform, vec2, vec3, vec4, float, positionGeometry, modelViewMatrix, cameraProjectionMatrix,
    varying, sRGBTransferEOTF, materialColor, select, sqrt, exp, max, min, abs, dot, normalize, Discard, If, Fn,
  } = TSL;
  if (kind === 'depth') return;
  const w = sentinel();
  const h = sentinel();
  const renderSize = uniform(new THREE.Vector2(w, h)).setName('renderSize');
  props['ext.renderSize'] = { kind: 'vec2', value: [w, h] };

  const MAX_STD_DEV = Math.sqrt(8);
  const MIN_ALPHA = 0.5 / 255;
  const BLUR = 0.3;
  const CLIP_XY = 1.4;
  const MAX_PIXEL_RADIUS = 512;

  const center = attribute('splatCenter', 'vec3');
  const scales = attribute('splatScale', 'vec3');
  const q = attribute('splatQuat', 'vec4');
  const rgba = attribute('splatRgba', 'vec4');

  const viewCenter = modelViewMatrix.mul(vec4(center, 1)).xyz;
  const clipCenter = cameraProjectionMatrix.mul(vec4(viewCenter, 1));

  // scaleQuaternionToMatrix's columns (the rotation's, times each scale), into view space.
  const { x, y, z, w: qw } = { x: q.x, y: q.y, z: q.z, w: q.w };
  const r0 = vec3(float(1).sub(y.mul(y).add(z.mul(z)).mul(2)), x.mul(y).add(qw.mul(z)).mul(2), x.mul(z).sub(qw.mul(y)).mul(2));
  const r1 = vec3(x.mul(y).sub(qw.mul(z)).mul(2), float(1).sub(x.mul(x).add(z.mul(z)).mul(2)), y.mul(z).add(qw.mul(x)).mul(2));
  const r2 = vec3(x.mul(z).add(qw.mul(y)).mul(2), y.mul(z).sub(qw.mul(x)).mul(2), float(1).sub(x.mul(x).add(y.mul(y)).mul(2)));
  const toView = (v) => modelViewMatrix.mul(vec4(v, 0)).xyz;
  const t0 = toView(r0.mul(scales.x));
  const t1 = toView(r1.mul(scales.y));
  const t2 = toView(r2.mul(scales.z));

  // The Jacobian's columns at the centre; cov2D = Jᵀ (T Tᵀ) J, so its entries are dot products of
  // Tᵀ times each column.
  const focal = renderSize.mul(0.5).mul(vec2(cameraProjectionMatrix.element(0).x, cameraProjectionMatrix.element(1).y));
  const invZ = float(1).div(viewCenter.z);
  const J1 = focal.mul(invZ);
  const J2 = J1.mul(viewCenter.xy).negate().mul(invZ);
  const c0 = vec3(J1.x, 0, J2.x);
  const c1 = vec3(0, J1.y, J2.y);
  const u0 = vec3(dot(t0, c0), dot(t1, c0), dot(t2, c0));
  const u1 = vec3(dot(t0, c1), dot(t1, c1), dot(t2, c1));
  const a0 = dot(u0, u0);
  const d0 = dot(u1, u1);
  const b = dot(u0, u1);

  const detOrig = a0.mul(d0).sub(b.mul(b));
  const a = a0.add(BLUR);
  const d = d0.add(BLUR);
  const det = a.mul(d).sub(b.mul(b));
  const alpha = rgba.w.mul(sqrt(max(0, detOrig.div(det))));

  const eigenAvg = a.add(d).mul(0.5);
  const halfDiagDiff = a.sub(d).mul(0.5);
  const eigenDelta = sqrt(halfDiagDiff.mul(halfDiagDiff).add(b.mul(b)));
  const eigen1 = eigenAvg.add(eigenDelta);
  const eigen2 = max(0, det.div(eigen1));
  const v1u = select(halfDiagDiff.greaterThanEqual(0), vec2(eigenDelta.add(halfDiagDiff), b), vec2(b, eigenDelta.sub(halfDiagDiff)));
  const v1 = select(dot(v1u, v1u).greaterThan(0), normalize(v1u), vec2(1, 0));
  const v2 = vec2(v1.y, v1.x.negate());
  const scale1 = min(MAX_PIXEL_RADIUS, sqrt(eigen1).mul(MAX_STD_DEV));
  const scale2 = min(MAX_PIXEL_RADIUS, sqrt(eigen2).mul(MAX_STD_DEV));

  const pixelOffset = v1.mul(positionGeometry.x).mul(scale1).add(v2.mul(positionGeometry.y).mul(scale2));
  const ndcOffset = pixelOffset.mul(float(2).div(renderSize));
  const ndcCenter = clipCenter.xy.div(clipCenter.w);
  const placed = vec4(ndcCenter.add(ndcOffset).mul(clipCenter.w), clipCenter.z, clipCenter.w);

  // Spark's early returns: no alpha, behind the camera, past the near or far plane (WebGPU's
  // depth runs 0 to w), more than clipXY outside the frustum, faded below minAlpha by the blur.
  const clip = clipCenter.w.mul(CLIP_XY);
  const gone = rgba.w.equal(0)
    .or(rgba.w.lessThan(MIN_ALPHA))
    .or(scales.x.equal(0).and(scales.y.equal(0)).and(scales.z.equal(0)))
    .or(viewCenter.z.greaterThanEqual(0))
    .or(clipCenter.z.lessThan(0))
    .or(clipCenter.z.greaterThanEqual(clipCenter.w))
    .or(abs(clipCenter.x).greaterThan(clip))
    .or(abs(clipCenter.y).greaterThan(clip))
    .or(alpha.lessThan(MIN_ALPHA));
  mat.vertexNode = select(gone, vec4(0, 0, 2, 1), placed);

  const vRgb = varying(max(rgba.xyz, vec3(0)));
  const vAlpha = varying(alpha);
  const vSplatUv = varying(positionGeometry.xy.mul(MAX_STD_DEV));

  // (times the material's colour, white: three.c's basic programs keep material.color)
  mat.colorNode = Fn(() => {
    const z2 = dot(vSplatUv, vSplatUv);
    const faded = vAlpha.mul(exp(z2.mul(-0.5)));
    If(z2.greaterThan(MAX_STD_DEV * MAX_STD_DEV).or(faded.lessThan(MIN_ALPHA)), () => {
      Discard();
    });
    return vec4(sRGBTransferEOTF(vRgb).mul(materialColor), faded);
  })();
}
