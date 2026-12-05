/** Luma Key FX (1.2): make dark (or bright) areas transparent, for layering with Blend. */
import type { ShaderPreset } from '../ShaderPresets'

const lumaKey: ShaderPreset = {
  id: 'luma-key',
  name: 'Luma Key',
  category: 'effect',
  description: 'Make dark or bright areas transparent',
  uniforms: [
    { name: 'u_threshold', type: 'float', label: 'Threshold', default: 0.2, min: 0, max: 1, step: 0.005 },
    { name: 'u_softness', type: 'float', label: 'Softness', default: 0.1, min: 0, max: 0.5, step: 0.005 },
    { name: 'u_invert', type: 'bool', label: 'Key Out Bright', default: false },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture2D(iChannel0, fragCoord / iResolution.xy);
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  float s = max(u_softness, 0.0001);
  float keep = smoothstep(u_threshold - s, u_threshold + s, l);
  if (u_invert) keep = 1.0 - keep;
  fragColor = vec4(c.rgb, c.a * keep);
}`,
}

export default lumaKey
