/** Emboss FX (1.2): relief lit from one direction, grey or tinted with the source colour. */
import type { ShaderPreset } from '../ShaderPresets'

const emboss: ShaderPreset = {
  id: 'emboss',
  name: 'Emboss',
  category: 'effect',
  description: 'Raised relief lit from one side',
  uniforms: [
    { name: 'u_strength', type: 'float', label: 'Strength', default: 2, min: 0, max: 10, step: 0.1 },
    { name: 'u_angle', type: 'float', label: 'Light angle (°)', default: 135, min: 0, max: 360, step: 1 },
    { name: 'u_size', type: 'float', label: 'Size (px)', default: 1, min: 0.5, max: 6, step: 0.1 },
    { name: 'u_color_mix', type: 'float', label: 'Colour', default: 0, min: 0, max: 1, step: 0.01 },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float a = radians(u_angle);
  vec2 d = vec2(cos(a), sin(a)) * u_size / iResolution.xy;
  vec4 c = texture2D(iChannel0, uv);
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  // Brightness rising toward the light reads as a slope facing it.
  float e = 0.5 + (dot(texture2D(iChannel0, uv + d).rgb, W) - dot(texture2D(iChannel0, uv - d).rgb, W)) * u_strength;
  e = clamp(e, 0.0, 1.0);
  fragColor = vec4(mix(vec3(e), c.rgb * 2.0 * e, u_color_mix), c.a);
}`,
}

export default emboss
