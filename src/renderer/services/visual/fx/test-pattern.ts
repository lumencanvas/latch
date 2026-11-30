/** Test Pattern (1.2 generator): a grid, colour bars or circles, for lining up projectors and checking a chain. */
import type { ShaderPreset } from '../ShaderPresets'

const testPattern: ShaderPreset = {
  id: 'test-pattern',
  name: 'Test Pattern',
  category: 'generator',
  description: 'Grid, colour bars or circles for alignment',
  generator: true,
  uniforms: [
    {
      name: 'u_pattern', type: 'select', label: 'Pattern', default: 'grid',
      options: [
        { value: 'grid', label: 'Grid' },
        { value: 'bars', label: 'Colour bars' },
        { value: 'circles', label: 'Circles' },
      ],
    },
    { name: 'u_cell', type: 'float', label: 'Cell size (px)', default: 64, min: 8, max: 512, step: 1 },
    { name: 'u_moving', type: 'bool', label: 'Moving line', default: true },
  ],
  fragmentCode: `float line(float v, float px) { return 1.0 - smoothstep(0.0, px, abs(v)); }

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 c = fragCoord - 0.5 * iResolution.xy;
  vec3 col;
  if (u_pattern == 1) {
    // Seven SMPTE-style bars over a greyscale ramp.
    float i = floor(uv.x * 7.0);
    vec3 bars = i < 1.0 ? vec3(0.75) : i < 2.0 ? vec3(0.75, 0.75, 0.0) : i < 3.0 ? vec3(0.0, 0.75, 0.75)
      : i < 4.0 ? vec3(0.0, 0.75, 0.0) : i < 5.0 ? vec3(0.75, 0.0, 0.75) : i < 6.0 ? vec3(0.75, 0.0, 0.0) : vec3(0.0, 0.0, 0.75);
    col = uv.y > 0.25 ? bars : vec3(floor(uv.x * 8.0) / 7.0);
  } else if (u_pattern == 2) {
    float rings = line(mod(length(c) + u_cell * 0.5, u_cell) - u_cell * 0.5, 1.5);
    col = vec3(0.08) + vec3(rings);
  } else {
    vec2 g = mod(fragCoord + u_cell * 0.5, u_cell) - u_cell * 0.5;
    col = vec3(0.08) + vec3(0.6) * max(line(g.x, 1.0), line(g.y, 1.0));
  }
  // Centre cross and a 1 px border on every pattern.
  float cross = max(line(c.x, 1.5), line(c.y, 1.5));
  float border = (fragCoord.x < 2.0 || fragCoord.y < 2.0 || fragCoord.x > iResolution.x - 2.0 || fragCoord.y > iResolution.y - 2.0) ? 1.0 : 0.0;
  col = mix(col, vec3(1.0, 0.2, 0.3), max(cross, border));
  // A sweeping line shows the chain is updating frame by frame.
  if (u_moving) col = mix(col, vec3(0.2, 1.0, 0.6), line(uv.x - fract(iTime * 0.25), 2.0 / iResolution.x));
  fragColor = vec4(col, 1.0);
}`,
}

export default testPattern
