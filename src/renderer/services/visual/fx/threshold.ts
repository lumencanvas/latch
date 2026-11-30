/** Threshold FX (1.2): bright vs dark on the GPU, with a soft edge. (CV Threshold is the exact OpenCV one.) */
import type { ShaderPreset } from '../ShaderPresets'

const threshold: ShaderPreset = {
  id: 'threshold',
  name: 'Threshold',
  category: 'effect',
  description: 'Split the image into bright and dark',
  uniforms: [
    { name: 'u_threshold', type: 'float', label: 'Threshold', default: 0.5, min: 0, max: 1, step: 0.005 },
    { name: 'u_softness', type: 'float', label: 'Softness', default: 0.02, min: 0, max: 0.5, step: 0.005 },
    { name: 'u_invert', type: 'bool', label: 'Invert', default: false },
    { name: 'u_keep_color', type: 'bool', label: 'Keep colour', default: false },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture2D(iChannel0, fragCoord / iResolution.xy);
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  float s = max(u_softness, 0.0001);
  float m = smoothstep(u_threshold - s, u_threshold + s, l);
  if (u_invert) m = 1.0 - m;
  fragColor = u_keep_color ? vec4(c.rgb * m, c.a) : vec4(vec3(m), c.a);
}`,
}

export default threshold
