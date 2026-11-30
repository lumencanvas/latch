/**
 * Color Map FX (1.2): brightness → a colour list (a palette or a custom gradient), like a heat map
 * or false colour. The node feeds Color Ramp's palettes into u_colors when one is picked.
 */
import type { ShaderPreset } from '../ShaderPresets'

const colorMap: ShaderPreset = {
  id: 'color-map',
  name: 'Color Map',
  category: 'effect',
  description: 'Recolour by brightness through a gradient',
  uniforms: [
    { name: 'u_colors', type: 'color[]', label: 'Colours', default: ['#000000', '#5b2a86', '#e0457b', '#ffd166', '#ffffff'], count: 8 },
    { name: 'u_offset', type: 'float', label: 'Offset', default: 0, min: 0, max: 1, step: 0.005 },
    { name: 'u_repeat', type: 'float', label: 'Repeat (×)', default: 1, min: 1, max: 8, step: 1 },
    { name: 'u_mix', type: 'float', label: 'Mix', default: 1, min: 0, max: 1, step: 0.01 },
  ],
  fragmentCode: `vec3 gradientAt(float t) {
  // Constant loop bounds keep this valid GLSL ES 1.0 (no dynamic uniform-array indexing).
  float n = float(u_colors_count - 1);
  vec3 col = u_colors[0];
  for (int i = 0; i < 7; i++) {
    if (i >= u_colors_count - 1) break;
    float a = float(i) / n;
    float b = float(i + 1) / n;
    if (t >= a && t <= b) col = mix(u_colors[i], u_colors[i + 1], (t - a) / max(b - a, 0.0001));
  }
  return col;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture2D(iChannel0, fragCoord / iResolution.xy);
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  float t = l * u_repeat + u_offset;
  // Repeat or offset cycle through the colours; a single pass stays clamped.
  t = (u_repeat > 1.0 || u_offset > 0.0) ? fract(t) : clamp(t, 0.0, 1.0);
  vec3 mapped = u_colors_count > 1 ? gradientAt(t) : u_colors[0];
  fragColor = vec4(mix(c.rgb, mapped, u_mix), c.a);
}`,
}

export default colorMap
