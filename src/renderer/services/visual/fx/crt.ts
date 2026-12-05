/** CRT FX (1.2): curved glass, scanlines, an RGB aperture mask and a vignette. */
import type { ShaderPreset } from '../ShaderPresets'

const crt: ShaderPreset = {
  id: 'crt',
  name: 'CRT',
  category: 'effect',
  description: 'Old tube TV: curvature, scanlines, RGB mask',
  uniforms: [
    { name: 'u_curvature', type: 'float', label: 'Curvature', default: 0.15, min: 0, max: 0.5, step: 0.005 },
    { name: 'u_scanlines', type: 'float', label: 'Scanlines', default: 0.4, min: 0, max: 1, step: 0.01 },
    { name: 'u_mask', type: 'float', label: 'RGB Mask', default: 0.3, min: 0, max: 1, step: 0.01 },
    { name: 'u_vignette', type: 'float', label: 'Vignette', default: 0.4, min: 0, max: 1, step: 0.01 },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 cc = uv * 2.0 - 1.0;
  cc *= 1.0 + u_curvature * dot(cc.yx, cc.yx) * 0.5;
  uv = cc * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 col = texture2D(iChannel0, uv).rgb;
  float scan = 0.5 + 0.5 * sin(uv.y * iResolution.y * 3.14159);
  col *= mix(1.0, scan, u_scanlines);
  float m = mod(fragCoord.x, 3.0);
  vec3 mask = m < 1.0 ? vec3(1.0, 0.6, 0.6) : (m < 2.0 ? vec3(0.6, 1.0, 0.6) : vec3(0.6, 0.6, 1.0));
  col *= mix(vec3(1.0), mask, u_mask);
  float vig = 16.0 * uv.x * uv.y * (1.0 - uv.x) * (1.0 - uv.y);
  col *= mix(1.0, pow(vig, 0.25), u_vignette);
  fragColor = vec4(col, 1.0);
}`,
}

export default crt
