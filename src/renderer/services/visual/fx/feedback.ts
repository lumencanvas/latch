/**
 * Feedback (node parity plan, 1.1): the previous frame, zoomed, rotated, shifted, hue-shifted
 * and blurred, under the current source. iChannel0 is the source; iChannel1 is this node's own
 * previous output, bound by the Feedback FX node (two targets alternate), not by runImageFx.
 */
import type { ShaderPreset } from '../ShaderPresets'

const feedback: ShaderPreset = {
  id: 'feedback',
  name: 'Feedback',
  category: 'effect',
  description: 'Trails: the previous frame transformed under the source',
  uniforms: [
    { name: 'u_amount', type: 'float', label: 'Amount', default: 0.9, min: 0, max: 1, step: 0.01 },
    { name: 'u_zoom', type: 'float', label: 'Zoom (×)', default: 1.01, min: 0.8, max: 1.2, step: 0.001 },
    { name: 'u_rotate', type: 'float', label: 'Rotate (°)', default: 0, min: -10, max: 10, step: 0.1 },
    { name: 'u_offset_x', type: 'float', label: 'Offset X', default: 0, min: -0.05, max: 0.05, step: 0.001 },
    { name: 'u_offset_y', type: 'float', label: 'Offset Y', default: 0, min: -0.05, max: 0.05, step: 0.001 },
    { name: 'u_hue', type: 'float', label: 'Hue Shift (°)', default: 0, min: -30, max: 30, step: 0.5 },
    { name: 'u_blur', type: 'float', label: 'Blur (px)', default: 0, min: 0, max: 4, step: 0.1 },
    {
      name: 'u_mode', type: 'select', label: 'Mix', default: 'lighten',
      options: [
        { value: 'lighten', label: 'Lighten (trails)' },
        { value: 'add', label: 'Add (glow)' },
        { value: 'over', label: 'Over (source on top)' },
      ],
    },
  ],
  fragmentCode: `vec3 hueShift(vec3 c, float deg) {
  // Rotate around the grey axis (YIQ-style), keeping luminance.
  float a = radians(deg);
  vec3 k = vec3(0.57735);
  return c * cos(a) + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cos(a));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  float aspect = iResolution.x / iResolution.y;

  // Where this pixel was last frame: zoom and rotate around the centre, then shift.
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float a = radians(u_rotate);
  p = mat2(cos(a), sin(a), -sin(a), cos(a)) * p / max(u_zoom, 0.001);
  p = p / vec2(aspect, 1.0) + 0.5 - vec2(u_offset_x, u_offset_y);

  vec4 prev = texture2D(iChannel1, p);
  if (u_blur > 0.0) {
    vec2 px = u_blur / iResolution.xy;
    prev = (prev * 4.0
      + texture2D(iChannel1, p + vec2(px.x, 0.0)) + texture2D(iChannel1, p - vec2(px.x, 0.0))
      + texture2D(iChannel1, p + vec2(0.0, px.y)) + texture2D(iChannel1, p - vec2(0.0, px.y))) / 8.0;
  }
  // Nothing comes in from outside the frame.
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) prev = vec4(0.0);
  prev.rgb = hueShift(prev.rgb, u_hue);
  prev *= u_amount;

  vec4 src = texture2D(iChannel0, uv);
  if (u_mode == 1) fragColor = min(src + prev, 1.0);
  else if (u_mode == 2) fragColor = mix(prev, src, src.a);
  else fragColor = max(src, prev);
  fragColor.a = 1.0;
}`,
}

export default feedback
