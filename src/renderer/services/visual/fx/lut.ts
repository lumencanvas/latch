/**
 * LUT FX: a 3D colour lookup table (a `.cube` grade or a built-in look). iChannel0 is the source;
 * iChannel1 is the LUT laid out by `services/visual/lut.ts` (N blue slices side by side, N² × N),
 * bound by the LUT FX node, not by runImageFx. Trilinear: bilinear within a slice (the texture's
 * linear filter), linear between the two nearest slices.
 */
import type { ShaderPreset } from '../ShaderPresets'

const lut: ShaderPreset = {
  id: 'lut',
  name: 'LUT',
  category: 'effect',
  description: 'Colour grade through a 3D lookup table',
  uniforms: [
    { name: 'u_mix', type: 'float', label: 'Mix', default: 1, min: 0, max: 1, step: 0.01 },
    { name: 'u_size', type: 'float', label: 'Size', default: 17, min: 2, max: 65, step: 1 },
    { name: 'u_dmin', type: 'vec3', label: 'Domain min', default: [0, 0, 0] },
    { name: 'u_dmax', type: 'vec3', label: 'Domain max', default: [1, 1, 1] },
  ],
  fragmentCode: `vec3 lookUp(vec3 c) {
  float n = u_size;
  vec3 t = clamp((c - u_dmin) / max(u_dmax - u_dmin, vec3(1e-5)), 0.0, 1.0) * (n - 1.0);
  float b0 = floor(t.b);
  float b1 = min(b0 + 1.0, n - 1.0);
  vec2 uv = vec2((t.r + 0.5) / (n * n), (t.g + 0.5) / n);
  vec3 c0 = texture2D(iChannel1, uv + vec2(b0 / n, 0.0)).rgb;
  vec3 c1 = texture2D(iChannel1, uv + vec2(b1 / n, 0.0)).rgb;
  return mix(c0, c1, t.b - b0);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture2D(iChannel0, fragCoord / iResolution.xy);
  fragColor = vec4(mix(c.rgb, lookUp(c.rgb), u_mix), c.a);
}`,
}

export default lut
