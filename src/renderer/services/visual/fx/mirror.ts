/** Mirror FX (1.2): reflect one half (or quarter) of the source onto the rest. */
import type { ShaderPreset } from '../ShaderPresets'

const mirror: ShaderPreset = {
  id: 'mirror',
  name: 'Mirror',
  category: 'effect',
  description: 'Reflect half of the image onto the other half',
  uniforms: [
    {
      name: 'u_mode', type: 'select', label: 'Keep', default: 'left',
      options: [
        { value: 'left', label: 'Left half' },
        { value: 'right', label: 'Right half' },
        { value: 'top', label: 'Top half' },
        { value: 'bottom', label: 'Bottom half' },
        { value: 'quad', label: 'Top-left quarter' },
      ],
    },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  // uv.y runs up, so the top half is uv.y > 0.5.
  if (u_mode == 0 || u_mode == 4) uv.x = uv.x > 0.5 ? 1.0 - uv.x : uv.x;
  if (u_mode == 1) uv.x = uv.x < 0.5 ? 1.0 - uv.x : uv.x;
  if (u_mode == 2 || u_mode == 4) uv.y = uv.y < 0.5 ? 1.0 - uv.y : uv.y;
  if (u_mode == 3) uv.y = uv.y > 0.5 ? 1.0 - uv.y : uv.y;
  fragColor = texture2D(iChannel0, uv);
}`,
}

export default mirror
