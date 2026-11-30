/** Film Grain FX (1.2): moving grain, a little flicker. */
import type { ShaderPreset } from '../ShaderPresets'

const filmGrain: ShaderPreset = {
  id: 'film-grain',
  name: 'Film Grain',
  category: 'effect',
  description: 'Animated film grain and flicker',
  uniforms: [
    { name: 'u_amount', type: 'float', label: 'Amount', default: 0.12, min: 0, max: 0.6, step: 0.005 },
    { name: 'u_size', type: 'float', label: 'Grain size (px)', default: 1.5, min: 1, max: 6, step: 0.1 },
    { name: 'u_flicker', type: 'float', label: 'Flicker', default: 0.03, min: 0, max: 0.3, step: 0.005 },
    { name: 'u_mono', type: 'bool', label: 'Mono grain', default: true },
  ],
  fragmentCode: `float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec4 c = texture2D(iChannel0, fragCoord / iResolution.xy);
  vec2 cell = floor(fragCoord / max(u_size, 1.0));
  float seed = floor(iTime * 24.0);
  float n = hash(cell + seed * 1.7) - 0.5;
  vec3 g = u_mono ? vec3(n) : vec3(n, hash(cell + seed * 2.3 + 11.0) - 0.5, hash(cell + seed * 3.1 + 23.0) - 0.5);
  float flicker = 1.0 + (hash(vec2(seed, 7.0)) - 0.5) * 2.0 * u_flicker;
  fragColor = vec4((c.rgb + g * u_amount) * flicker, c.a);
}`,
}

export default filmGrain
