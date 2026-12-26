// Depth to 3D's point cloud: its node's ShaderMaterial (POINT_VERTEX, POINT_FRAGMENT), which
// r187's node renderer can't run, as TSL on the instanced quad three.c draws in its place (as
// `points` does). Each copy is a point: its position and its pixel's place in the depth map
// (`pointPosition`, `pointUv`: the geometry's position and aUv).
//   vertex: with Scatter, each point pushed out its own way (hash3 of aUv * 911) and swaying on
//           its own clock (the hash is the GPU's: fract(sin(x) * 43758.5453) at x near 10^5
//           follows the sin's last bits, which Chrome's GPU gets wrong by up to 0.025 there, so
//           the scatter is a GPU's own, in the app as here); gl_PointSize = uSize * (uScale / -mv.z), uScale half the drawing
//           height (the node's onBeforeRender), clamped to Chrome's 1 to 511.
//   fragment: round (outside half the point's width discarded); the Color picture at the
//           point's aUv (decoded from sRGB when uDecode), else uColor; opaque. The node's
//           shader ends in colorspace_fragment, so it writes linear colour as r187's output
//           pass does.
//
// Filled at run time by the host's hook, per material: renderSize (the draw's size in pixels),
// uSize, uScatter, uTime, uHasMap, uDecode, uColor and the uMap texture.
export const name = 'depthpoints';
export async function apply({ TSL, THREE, mat, props, sentinel, kind }) {
  const {
    attribute, uniform, vec2, vec3, vec4, float, positionGeometry, modelViewMatrix, cameraProjectionMatrix,
    select, clamp, dot, fract, sin, cos, mix, pow, step, texture, varying, materialColor, Discard, If, Fn,
  } = TSL;
  if (kind === 'depth') return;
  const value = (name, type, v) => {
    const s = v.map(() => sentinel());
    const u = uniform(type === 'f32' ? s[0] : type === 'vec2' ? new THREE.Vector2(...s) : new THREE.Vector3(...s)).setName(name);
    props[`ext.${name}`] = { kind: type, value: s };
    return u;
  };
  const renderSize = value('renderSize', 'vec2', [0, 0]);
  const uSize = value('uSize', 'f32', [0]);
  const uScatter = value('uScatter', 'f32', [0]);
  const uTime = value('uTime', 'f32', [0]);
  const uHasMap = value('uHasMap', 'f32', [0]);
  const uDecode = value('uDecode', 'f32', [0]);
  const uColor = value('uColor', 'vec3', [0, 0, 0]);
  const map = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  map.name = 'ext.uMap';
  map.needsUpdate = true;

  const position = attribute('pointPosition', 'vec3');
  const aUv = attribute('pointUv', 'vec2');
  const q = (p) => vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(419.2, 371.9)));
  const r = fract(sin(q(aUv.mul(911))).mul(43758.5453)).mul(2).sub(1);
  const ph = uTime.mul(float(0.7).add(r.x.mul(0.5))).add(r.y.mul(6.2832));
  const sway = vec3(sin(ph.add(position.y.mul(3))), cos(ph.mul(0.8).add(position.x.mul(3))), sin(ph.mul(1.3).add(r.z.mul(6.2832))));
  const out = position.add(r.mul(0.6).add(sway.mul(0.3)).add(vec3(0, 0.3, 0)).mul(uScatter));
  const p = select(uScatter.greaterThan(0), out, position);
  const mv = modelViewMatrix.mul(vec4(p, 1));
  const clip = cameraProjectionMatrix.mul(mv);
  const pixels = clamp(uSize.mul(renderSize.y.mul(0.5).div(mv.z.negate())), 1, 511);
  mat.vertexNode = vec4(clip.xy.add(positionGeometry.xy.mul(pixels).div(renderSize).mul(clip.w)), clip.z, clip.w);

  const vUv = varying(aUv);
  const vCorner = varying(positionGeometry.xy);
  // (times the material's colour, white: three.c's basic programs keep material.color)
  mat.colorNode = Fn(() => {
    // gl_PointCoord - 0.5 is half the quad's corner
    const c = vCorner.mul(0.5);
    If(dot(c, c).greaterThan(0.25), () => {
      Discard();
    });
    const raw = texture(map, vUv).rgb;
    const decoded = mix(raw.div(12.92), pow(raw.add(0.055).div(1.055), vec3(2.4)), step(vec3(0.04045), raw));
    const picture = select(uDecode.greaterThan(0.5), decoded, raw);
    const col = select(uHasMap.greaterThan(0.5), picture, uColor);
    return vec4(col.mul(materialColor), 1);
  })();
}
