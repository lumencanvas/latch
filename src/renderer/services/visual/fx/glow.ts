/**
 * Glow FX (1.2), multi-pass: keep the bright parts, blur them at half size (horizontal then
 * vertical), and add them back over the source (iChannel1 in the final pass).
 */
import type { ShaderPreset } from '../ShaderPresets'

const blur = (axis: string) => `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 step = ${axis} * max(u_radius, 0.0) * 0.25 / iResolution.xy;
  // 9-tap Gaussian.
  vec4 sum = texture2D(iChannel0, uv) * 0.227027;
  sum += (texture2D(iChannel0, uv + step) + texture2D(iChannel0, uv - step)) * 0.1945946;
  sum += (texture2D(iChannel0, uv + step * 2.0) + texture2D(iChannel0, uv - step * 2.0)) * 0.1216216;
  sum += (texture2D(iChannel0, uv + step * 3.0) + texture2D(iChannel0, uv - step * 3.0)) * 0.054054;
  sum += (texture2D(iChannel0, uv + step * 4.0) + texture2D(iChannel0, uv - step * 4.0)) * 0.016216;
  fragColor = sum;
}`

const glow: ShaderPreset = {
  id: 'glow',
  name: 'Glow',
  category: 'effect',
  description: 'Bright areas bloom with a soft halo',
  uniforms: [
    { name: 'u_threshold', type: 'float', label: 'Threshold', default: 0.6, min: 0, max: 1, step: 0.01 },
    { name: 'u_radius', type: 'float', label: 'Radius (px)', default: 8, min: 0, max: 32, step: 0.5 },
    { name: 'u_intensity', type: 'float', label: 'Intensity', default: 1.2, min: 0, max: 4, step: 0.05 },
  ],
  passes: [
    {
      scale: 0.5,
      fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture2D(iChannel0, fragCoord / iResolution.xy);
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  fragColor = vec4(c.rgb * smoothstep(u_threshold, u_threshold + 0.1, l), 1.0);
}`,
    },
    { scale: 0.5, fragmentCode: blur('vec2(1.0, 0.0)') },
    { scale: 0.5, fragmentCode: blur('vec2(0.0, 1.0)') },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec4 src = texture2D(iChannel1, uv);
  fragColor = vec4(src.rgb + texture2D(iChannel0, uv).rgb * u_intensity, src.a);
}`,
}

export default glow
