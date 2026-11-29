/** Levels FX (1.2): input black/white points, gamma, output range. Out black above out white inverts. */
import type { ShaderPreset } from '../ShaderPresets'

const levels: ShaderPreset = {
  id: 'levels',
  name: 'Levels',
  category: 'effect',
  description: 'Set black and white points and gamma',
  uniforms: [
    { name: 'u_in_black', type: 'float', label: 'In black', default: 0, min: 0, max: 1, step: 0.005 },
    { name: 'u_in_white', type: 'float', label: 'In white', default: 1, min: 0, max: 1, step: 0.005 },
    { name: 'u_gamma', type: 'float', label: 'Gamma', default: 1, min: 0.1, max: 5, step: 0.01 },
    { name: 'u_out_black', type: 'float', label: 'Out black', default: 0, min: 0, max: 1, step: 0.005 },
    { name: 'u_out_white', type: 'float', label: 'Out white', default: 1, min: 0, max: 1, step: 0.005 },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture2D(iChannel0, fragCoord / iResolution.xy);
  vec3 v = clamp((c.rgb - u_in_black) / max(u_in_white - u_in_black, 0.0001), 0.0, 1.0);
  v = pow(v, vec3(1.0 / max(u_gamma, 0.01)));
  // Out black above out white maps dark to bright: an invert.
  fragColor = vec4(mix(vec3(u_out_black), vec3(u_out_white), v), c.a);
}`,
}

export default levels
