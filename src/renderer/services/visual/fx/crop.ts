/** Crop FX (1.2): keep a rectangle of the source, stretched to fill or left in place. */
import type { ShaderPreset } from '../ShaderPresets'

const crop: ShaderPreset = {
  id: 'crop',
  name: 'Crop',
  category: 'effect',
  description: 'Cut each edge in by a fraction of the frame',
  uniforms: [
    { name: 'u_left', type: 'float', label: 'Left', default: 0.1, min: 0, max: 0.49, step: 0.005 },
    { name: 'u_right', type: 'float', label: 'Right', default: 0.1, min: 0, max: 0.49, step: 0.005 },
    { name: 'u_top', type: 'float', label: 'Top', default: 0.1, min: 0, max: 0.49, step: 0.005 },
    { name: 'u_bottom', type: 'float', label: 'Bottom', default: 0.1, min: 0, max: 0.49, step: 0.005 },
    {
      name: 'u_mode', type: 'select', label: 'Mode', default: 'fill',
      options: [{ value: 'fill', label: 'Fill the frame' }, { value: 'inplace', label: 'In place (rest clear)' }],
    },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 lo = vec2(u_left, u_bottom);
  vec2 hi = vec2(1.0 - u_right, 1.0 - u_top);
  if (u_mode == 0) {
    fragColor = texture2D(iChannel0, mix(lo, hi, uv));
  } else {
    bool inside = uv.x >= lo.x && uv.x <= hi.x && uv.y >= lo.y && uv.y <= hi.y;
    fragColor = inside ? texture2D(iChannel0, uv) : vec4(0.0);
  }
}`,
}

export default crop
