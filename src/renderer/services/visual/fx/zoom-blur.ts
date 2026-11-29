/** Zoom Blur FX (1.2): radial motion blur streaking out from a centre point. */
import type { ShaderPreset } from '../ShaderPresets'

const zoomBlur: ShaderPreset = {
  id: 'zoom-blur',
  name: 'Zoom Blur',
  category: 'effect',
  description: 'Streaks rushing out from a point',
  uniforms: [
    { name: 'u_strength', type: 'float', label: 'Strength', default: 0.15, min: 0, max: 0.6, step: 0.005 },
    { name: 'u_center_x', type: 'float', label: 'Centre X', default: 0.5, min: 0, max: 1, step: 0.005 },
    { name: 'u_center_y', type: 'float', label: 'Centre Y', default: 0.5, min: 0, max: 1, step: 0.005 },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 c = vec2(u_center_x, u_center_y);
  vec2 dir = uv - c;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    acc += texture2D(iChannel0, c + dir * (1.0 - u_strength * float(i) / 15.0));
  }
  fragColor = acc / 16.0;
}`,
}

export default zoomBlur
