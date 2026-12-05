/** Tile FX (1.2): repeat the source in a grid, optionally mirroring alternate tiles. */
import type { ShaderPreset } from '../ShaderPresets'

const tile: ShaderPreset = {
  id: 'tile',
  name: 'Tile',
  category: 'effect',
  description: 'Repeat the image across a grid',
  uniforms: [
    { name: 'u_count_x', type: 'float', label: 'Across', default: 3, min: 1, max: 16, step: 1 },
    { name: 'u_count_y', type: 'float', label: 'Down', default: 3, min: 1, max: 16, step: 1 },
    { name: 'u_mirror', type: 'bool', label: 'Mirror Tiles', default: false },
  ],
  // Tiles are smaller than the source, so read a half-size copy: sampling the full-size image
  // several texels apart misses the texture cache (measured 1.5 ms at 1080p, half that with it).
  passes: [{
    scale: 0.5,
    fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  fragColor = texture2D(iChannel0, fragCoord / iResolution.xy);
}`,
  }],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 g = fragCoord / iResolution.xy * vec2(max(u_count_x, 1.0), max(u_count_y, 1.0));
  vec2 cell = floor(g);
  vec2 f = fract(g);
  // Mirroring alternate tiles makes the seams meet edge to edge.
  if (u_mirror) {
    if (mod(cell.x, 2.0) >= 1.0) f.x = 1.0 - f.x;
    if (mod(cell.y, 2.0) >= 1.0) f.y = 1.0 - f.y;
  }
  fragColor = texture2D(iChannel0, f);
}`,
}

export default tile
