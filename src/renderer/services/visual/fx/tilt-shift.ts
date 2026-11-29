/** Tilt-Shift FX (1.2): a sharp band with blur growing above and below, the miniature look. */
import type { ShaderPreset } from '../ShaderPresets'

const tiltShift: ShaderPreset = {
  id: 'tilt-shift',
  name: 'Tilt-Shift',
  category: 'effect',
  description: 'Sharp band, blurred above and below (miniature look)',
  uniforms: [
    { name: 'u_focus', type: 'float', label: 'Focus height', default: 0.5, min: 0, max: 1, step: 0.005 },
    { name: 'u_width', type: 'float', label: 'Sharp band', default: 0.15, min: 0, max: 0.5, step: 0.005 },
    { name: 'u_blur', type: 'float', label: 'Blur (px)', default: 8, min: 0, max: 24, step: 0.5 },
    { name: 'u_saturation', type: 'float', label: 'Saturation', default: 1.2, min: 0, max: 2, step: 0.01 },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float amount = smoothstep(u_width, u_width + 0.25, abs(uv.y - u_focus));
  float radius = u_blur * amount;
  vec4 c = texture2D(iChannel0, uv);
  // Inside the sharp band there is nothing to blur.
  if (radius > 0.5) {
    // 12 samples on a golden-angle spiral approximate a round (bokeh-like) blur.
    vec4 acc = c;
    for (int i = 1; i < 12; i++) {
      float r = sqrt(float(i) / 11.0) * radius;
      float a = float(i) * 2.39996;
      acc += texture2D(iChannel0, uv + vec2(cos(a), sin(a)) * r / iResolution.xy);
    }
    c = acc / 12.0;
  }
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  fragColor = vec4(mix(vec3(l), c.rgb, u_saturation), c.a);
}`,
}

export default tiltShift
