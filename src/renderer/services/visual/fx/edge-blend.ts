/**
 * Edge Blend (parity plan 8.4): where two projectors overlap, fade each one's edge so the overlap is
 * as bright as the rest. The ramp is Bourke's S-curve through 1/gamma (`blendRamp` in
 * services/output/warp.ts, which is tested; keep the two in step).
 */
import type { ShaderPreset } from '../ShaderPresets'

const edgeBlend: ShaderPreset = {
  id: 'edge-blend',
  name: 'Edge Blend',
  category: 'effect',
  description: 'Fade the edges where two projectors overlap, so the overlap is as bright as the rest',
  uniforms: [
    { name: 'u_left', type: 'float', label: 'Left', default: 0, min: 0, max: 0.5, step: 0.005 },
    { name: 'u_right', type: 'float', label: 'Right', default: 0.15, min: 0, max: 0.5, step: 0.005 },
    { name: 'u_top', type: 'float', label: 'Top', default: 0, min: 0, max: 0.5, step: 0.005 },
    { name: 'u_bottom', type: 'float', label: 'Bottom', default: 0, min: 0, max: 0.5, step: 0.005 },
    { name: 'u_curve', type: 'float', label: 'Curve', default: 2, min: 1, max: 6, step: 0.1 },
    { name: 'u_gamma', type: 'float', label: 'Gamma', default: 2.2, min: 1, max: 3, step: 0.05 },
  ],
  fragmentCode: `float ramp(float t) {
  float x = clamp(t, 0.0, 1.0);
  float p = max(1.0, u_curve);
  float f = x < 0.5 ? 0.5 * pow(2.0 * x, p) : 1.0 - 0.5 * pow(2.0 * (1.0 - x), p);
  return pow(f, 1.0 / max(0.1, u_gamma));
}
float zone(float d, float w) { return w <= 0.0 ? 1.0 : ramp(d / w); }
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 c = texture2D(iChannel0, uv);
  float k = zone(uv.x, u_left) * zone(1.0 - uv.x, u_right) * zone(uv.y, u_bottom) * zone(1.0 - uv.y, u_top);
  fragColor = vec4(c.rgb * k, c.a);
}`,
}

export default edgeBlend
