/** Normal Map FX (1.2): brightness as height → a tangent-space normal map for 3D materials. */
import type { ShaderPreset } from '../ShaderPresets'

const normalMap: ShaderPreset = {
  id: 'normal-map',
  name: 'Normal Map',
  category: 'effect',
  description: 'Turn brightness into a normal map',
  uniforms: [
    { name: 'u_strength', type: 'float', label: 'Strength', default: 3, min: 0, max: 20, step: 0.1 },
    { name: 'u_flip_y', type: 'bool', label: 'Flip green (DirectX)', default: false },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 t = 1.0 / iResolution.xy;
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  float tl = dot(texture2D(iChannel0, uv + t * vec2(-1.0, 1.0)).rgb, W);
  float tc = dot(texture2D(iChannel0, uv + t * vec2(0.0, 1.0)).rgb, W);
  float tr = dot(texture2D(iChannel0, uv + t * vec2(1.0, 1.0)).rgb, W);
  float ml = dot(texture2D(iChannel0, uv + t * vec2(-1.0, 0.0)).rgb, W);
  float mr = dot(texture2D(iChannel0, uv + t * vec2(1.0, 0.0)).rgb, W);
  float bl = dot(texture2D(iChannel0, uv + t * vec2(-1.0, -1.0)).rgb, W);
  float bc = dot(texture2D(iChannel0, uv + t * vec2(0.0, -1.0)).rgb, W);
  float br = dot(texture2D(iChannel0, uv + t * vec2(1.0, -1.0)).rgb, W);
  // Sobel slopes of the height field (y up, OpenGL convention).
  float dx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  float dy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
  vec3 n = normalize(vec3(-dx * u_strength, -dy * u_strength, 1.0));
  if (u_flip_y) n.y = -n.y;
  fragColor = vec4(n * 0.5 + 0.5, 1.0);
}`,
}

export default normalMap
