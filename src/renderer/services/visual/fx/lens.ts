/** Lens FX (1.2): radial lens distortion, barrel or pincushion, with a compensating zoom. */
import type { ShaderPreset } from '../ShaderPresets'

const lens: ShaderPreset = {
  id: 'lens',
  name: 'Lens',
  category: 'effect',
  description: 'Barrel or pincushion lens distortion',
  uniforms: [
    { name: 'u_amount', type: 'float', label: 'Amount (barrel + / pinch −)', default: 0.4, min: -1, max: 1, step: 0.01 },
    { name: 'u_zoom', type: 'float', label: 'Zoom (×)', default: 1, min: 0.5, max: 2, step: 0.01 },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float aspect = iResolution.x / iResolution.y;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  // Sampling further out the further from the centre squeezes the edges in (barrel); a negative
  // amount pulls them out (pincushion).
  vec2 d = p * (1.0 + u_amount * dot(p, p)) / max(u_zoom, 0.01);
  d = d / vec2(aspect, 1.0) + 0.5;
  bool inside = d.x >= 0.0 && d.x <= 1.0 && d.y >= 0.0 && d.y <= 1.0;
  fragColor = inside ? texture2D(iChannel0, d) : vec4(0.0, 0.0, 0.0, 1.0);
}`,
}

export default lens
