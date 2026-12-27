// VRM's toon material (MToon) and its outlines: @pixiv/three-vrm-materials-mtoon 3.6.1's classic
// shaders (its `mtoon.vert` and `mtoon.frag`, which the app draws with) as nodes on r187's Lambert
// material, which brings the lights, the shadows, the fog, the alpha test and flat shading.
// (pixiv's own node version isn't the same picture: no shadows in the shading, no rim multiplied
// by the shadowed light, the UV mask read from another channel.)
//
// What the classic shader does, kept as it does it:
//   - A shadow moves the shading towards the shade colour; it doesn't darken the light.
//   - The light every lamp gives is summed for the rim, which is mixed towards it.
//   - An outline is the mesh again with its back faces, pushed out along its normals: by a width in
//     the world, or on the screen. Its colour is mixed with the lit one.
//   - Only the vertex's place on the screen is pushed out: an outline is lit where the surface is.
//   - UVs turn and scroll in the fragment shader (the outline's width reads them unmoved).
//
// One program for surfaces and outlines, with every map: a map the material hasn't got is a white
// texture that changes nothing (or its factor is 0), because a program takes a moment to build and
// an avatar's materials have most of the combinations. The host's hook fills all of it.
// The shadow pass drops what the base map's alpha would (WebGL's MeshDepthMaterial: the map unmoved,
// no opacity) and draws an outline where its surface is.
export const name = 'mtoon';
export async function apply({ TSL, THREE, mat, props, sentinel, kind, features }) {
  const {
    uniform, texture, uv, vec2, vec3, vec4, float, mat3, positionLocal, normalLocal, positionView, modelViewMatrix,
    modelNormalMatrix, cameraProjectionMatrix, materialColor, materialEmissive, materialNormal, faceDirection,
    diffuseColor, select, mix, clamp, dot, cross, sin, cos, pow, max, inverseSqrt, normalize, property, Fn, BRDF_Lambert,
  } = TSL;

  const value = (key, type) => {
    const n = { f32: 1, vec2: 2, vec3: 3, mat3: 9 }[type];
    const v = Array.from({ length: n }, () => sentinel());
    const held = { f32: () => v[0], vec2: () => new THREE.Vector2(...v), vec3: () => new THREE.Vector3(...v), mat3: () => new THREE.Matrix3().fromArray(v) };
    // (optional: a scene with no lamp in it has no shading to soften)
    props[`ext.${key}`] = { kind: type, value: v, optional: key === 'shadingToony' };
    return uniform(held[type]()).setName(key);
  };
  const picture = (key) => {
    const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.name = `ext.${key}`;
    t.needsUpdate = true;
    return t;
  };
  // A map read through its own transform.
  const map = (key) => {
    const held = picture(key);
    const transform = value(`${key}Transform`, 'mat3');
    return (at) => texture(held, transform.mul(vec3(at, 1)).xy);
  };

  const baseMap = map('baseMap');
  if (kind === 'depth') {
    const alphaTest = value('shadowAlphaTest', 'f32');
    mat.maskShadowNode = baseMap(uv()).a.greaterThanEqual(alphaTest);
    return;
  }

  // ── the outline ────────────────────────────────────────────────────
  const outlineWidth = value('outlineWidth', 'f32');
  const outlineOnScreen = value('outlineOnScreen', 'f32');
  const isOutline = value('isOutline', 'f32');
  const widthMap = map('outlineWidthMap');
  const outlined = isOutline.greaterThan(0.5);

  // (the projection alone, not `vertexNode`: with one, r187 takes the view position back from the
  // screen, and an outline would be lit from where it was pushed to)
  mat.setupModelViewProjection = () => {
    const n = normalize(normalLocal);
    const width = outlineWidth.mul(modelNormalMatrix.mul(n).length()).mul(widthMap(uv()).level(0).g);
    const screen = select(outlineOnScreen.greaterThan(0.5), positionView.z.negate().div(cameraProjectionMatrix.element(1).y), 1);
    const pushed = positionLocal.add(n.mul(width).mul(screen));
    const clip = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(pushed, 1))).toVar();
    // (a little further away than the surface: the shader's "anti-artifact magic")
    const outline = vec4(clip.xy, clip.z.add(clip.w.mul(1e-6)), clip.w);
    return select(outlined, outline, cameraProjectionMatrix.mul(positionView));
  };

  // ── the UVs, turned and scrolled ───────────────────────────────────
  const scroll = value('uvScroll', 'vec2');
  const phase = value('uvPhase', 'f32');
  const maskMap = map('uvMaskMap');
  const moved = Fn(() => {
    const mask = maskMap(uv()).b;
    const c = cos(phase.mul(mask));
    const s = sin(phase.mul(mask));
    const p = uv().sub(0.5);
    return vec2(c.mul(p.x).add(s.mul(p.y)), c.mul(p.y).sub(s.mul(p.x))).add(0.5).add(scroll.mul(mask));
  })().toVar('mtoonUv');

  // ── the surface ────────────────────────────────────────────────────
  const base = baseMap(moved);
  mat.colorNode = vec4(materialColor.rgb.mul(base.rgb), base.a);
  mat.emissiveNode = materialEmissive.mul(map('emissiveMap')(moved).rgb);

  const hasNormalMap = value('hasNormalMap', 'f32');
  const normalScale = value('normalScale', 'vec2');
  const normalTransform = value('normalMapTransform', 'mat3');
  const normalPicture = picture('normalMap');
  mat.normalNode = Fn(() => {
    // (the back faces of a BackSide or DoubleSide material already turned over, as the shader's are)
    const facing = materialNormal.toVar();
    const at = normalTransform.mul(vec3(moved, 1)).xy.toVar();
    const q0 = positionView.dFdx();
    const q1 = positionView.dFdy();
    const st0 = at.dFdx();
    const st1 = at.dFdy();
    const q1perp = cross(q1, facing);
    const q0perp = cross(facing, q0);
    const t = q1perp.mul(st0.x).add(q0perp.mul(st1.x)).toVar();
    const b = q1perp.mul(st0.y).add(q0perp.mul(st1.y)).toVar();
    const det = max(dot(t, t), dot(b, b));
    const turned = features.includes('ds') && !features.includes('flat') ? faceDirection : float(1);
    const scale = select(det.equal(0), 0, inverseSqrt(det)).mul(turned);
    const m = texture(normalPicture, at).xyz.mul(2).sub(1);
    const bumped = normalize(mat3(t.mul(scale), b.mul(scale), facing).mul(vec3(m.xy.mul(normalScale), m.z)));
    // (an outline's normal is its surface's, unless a normal map gives it: the shader's order)
    return select(hasNormalMap.greaterThan(0.5), bumped, select(outlined, facing.negate(), facing));
  })();

  // ── the light ──────────────────────────────────────────────────────
  const shadeColor = value('shadeColor', 'vec3');
  const shadeMap = map('shadeMap');
  const shadingShift = value('shadingShift', 'f32');
  const shadingShiftScale = value('shadingShiftScale', 'f32');
  const shiftMap = map('shadingShiftMap');
  const toony = value('shadingToony', 'f32');
  const rimColor = value('rimColor', 'vec3');
  const rimPower = value('rimPower', 'f32');
  const rimLift = value('rimLift', 'f32');
  const rimLightingMix = value('rimLightingMix', 'f32');
  const rimMap = map('rimMap');
  const matcapColor = value('matcapColor', 'vec3');
  const matcapMap = map('matcapMap');
  const outlineColor = value('outlineColor', 'vec3');
  const outlineLightingMix = value('outlineLightingMix', 'f32');

  const shade = property('vec3', 'mtoonShade');
  const shift = property('float', 'mtoonShift');
  // Every light's irradiance, summed (the shader's `directSpecular`).
  const lit = property('vec3', 'mtoonLight');
  mat.setupVariants = () => {
    shade.assign(shadeColor.mul(shadeMap(moved).rgb));
    shift.assign(shadingShift.add(shiftMap(moved).r.mul(shadingShiftScale)));
    lit.assign(vec3(0));
  };

  const lambert = (color) => BRDF_Lambert({ diffuseColor: color });
  class Toon extends THREE.LightingModel {
    direct({ lightDirection, lightColor, lightNode, reflectedLight }, builder) {
      const casts = lightNode.light.castShadow && builder.object.receiveShadow && lightNode.shadowNode;
      const shadow = casts ? float(lightNode.shadowNode) : float(1);
      const lean = clamp(dot(TSL.normalView, lightDirection), -1, 1).add(shift);
      // (from -1 + toony to 1 - toony)
      const edge = toony.oneMinus();
      const shading = clamp(lean.add(edge).div(edge.add(edge)), 0, 1).mul(shadow);
      lit.addAssign(lightColor);
      reflectedLight.directDiffuse.addAssign(lightColor.mul(lambert(mix(shade, diffuseColor.rgb, shading))));
    }
    indirect(builder) {
      const { irradiance, reflectedLight } = builder.context;
      reflectedLight.indirectDiffuse.addAssign(irradiance.mul(lambert(diffuseColor.rgb)));
      lit.addAssign(irradiance);
    }
  }
  mat.setupLightingModel = () => new Toon();

  // (called on the node material r187 makes of this one, with these as its own)
  mat.setupLighting = function (builder) {
    // The lights' colours without their shadows, which the shading takes for itself.
    builder.context.getShadow = (light) => light.baseColorNode;
    const surface = Object.getPrototypeOf(this).setupLighting.call(this, builder);
    const rimmed = Fn(() => {
      const view = positionView.negate().normalize().toVar();
      const normal = TSL.normalView;
      const col = surface.toVar();
      const rim = rimColor.mul(pow(clamp(float(1).sub(dot(view, normal)).add(rimLift), 0, 1), rimPower)).toVar();
      const x = normalize(vec3(view.z, 0, view.x.negate())).toVar();
      const y = cross(view, x);
      const sphere = vec2(dot(x, normal), dot(y, normal).negate()).mul(0.5).add(0.5);
      rim.addAssign(matcapColor.mul(matcapMap(sphere).rgb));
      rim.mulAssign(rimMap(moved).rgb);
      col.addAssign(rim.mul(mix(vec3(1), lit.div(Math.PI), rimLightingMix)));
      return select(outlined, outlineColor.mul(mix(vec3(1), col, outlineLightingMix)), col);
    })();
    return rimmed;
  };
}
