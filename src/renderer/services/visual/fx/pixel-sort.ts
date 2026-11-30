/**
 * Pixel Sort (1.2): one odd-even transposition step along rows or columns. Neighbouring pixels
 * swap when out of brightness order, but only when both lie inside the Range, so runs of
 * mid-tones sort into streaks while shadows and highlights stay put. The Pixel Sort node runs
 * this pass many times a frame, ping-ponging two targets and setting u_parity each time.
 */
import type { ShaderPreset } from '../ShaderPresets'

const pixelSort: ShaderPreset = {
  id: 'pixel-sort',
  name: 'Pixel Sort',
  category: 'effect',
  description: 'Sort pixel runs by brightness into streaks',
  uniforms: [
    { name: 'u_low', type: 'float', label: 'Range low', default: 0.25, min: 0, max: 1, step: 0.01 },
    { name: 'u_high', type: 'float', label: 'Range high', default: 0.85, min: 0, max: 1, step: 0.01 },
    {
      name: 'u_direction', type: 'select', label: 'Direction', default: 'horizontal',
      options: [{ value: 'horizontal', label: 'Horizontal' }, { value: 'vertical', label: 'Vertical' }],
    },
    { name: 'u_reverse', type: 'bool', label: 'Reverse order', default: false },
    // Which pairs this step compares; the node sets it on every step.
    { name: 'u_parity', type: 'float', label: 'Step parity', default: 0, hidden: true },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 px = 1.0 / iResolution.xy;
  vec2 uv = fragCoord * px;
  bool vertical = u_direction == 1;
  float k = floor(vertical ? fragCoord.y : fragCoord.x);
  float size = vertical ? iResolution.y : iResolution.x;
  // Pairs are (k, k+1) where k + parity is even; the first pixel of a pair looks right/up.
  bool first = mod(k + u_parity, 2.0) < 1.0;
  vec4 me = texture2D(iChannel0, uv);
  if ((first && k >= size - 1.0) || (!first && k < 1.0)) { fragColor = me; return; }
  vec2 dir = vertical ? vec2(0.0, px.y) : vec2(px.x, 0.0);
  vec4 other = texture2D(iChannel0, uv + (first ? dir : -dir));
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  float a = dot(me.rgb, W);
  float b = dot(other.rgb, W);
  bool inRange = a >= u_low && a <= u_high && b >= u_low && b <= u_high;
  // Ascending along the axis: the first of a pair keeps the darker one.
  bool swap = first ? (a > b) : (a < b);
  if (u_reverse) swap = first ? (a < b) : (a > b);
  fragColor = (inRange && swap) ? other : me;
}`,
}

export default pixelSort
