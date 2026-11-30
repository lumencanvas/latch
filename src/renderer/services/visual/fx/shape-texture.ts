/** Shape Texture (1.2 generator): a circle, rectangle, polygon or ring on a background. */
import type { ShaderPreset } from '../ShaderPresets'

const shapeTexture: ShaderPreset = {
  id: 'shape-texture',
  name: 'Shape Texture',
  category: 'generator',
  description: 'A soft-edged shape on a background',
  generator: true,
  uniforms: [
    {
      name: 'u_shape', type: 'select', label: 'Shape', default: 'circle',
      options: [
        { value: 'circle', label: 'Circle' },
        { value: 'rectangle', label: 'Rectangle' },
        { value: 'polygon', label: 'Polygon' },
        { value: 'ring', label: 'Ring' },
      ],
    },
    { name: 'u_size', type: 'float', label: 'Size', default: 0.3, min: 0, max: 1, step: 0.005 },
    { name: 'u_sides', type: 'float', label: 'Sides', default: 6, min: 3, max: 12, step: 1 },
    { name: 'u_thickness', type: 'float', label: 'Ring width', default: 0.05, min: 0.005, max: 0.5, step: 0.005 },
    { name: 'u_softness', type: 'float', label: 'Softness', default: 0.005, min: 0, max: 0.2, step: 0.001 },
    { name: 'u_rotation', type: 'float', label: 'Rotation (°)', default: 0, min: 0, max: 360, step: 1 },
    { name: 'u_pos_x', type: 'float', label: 'Position X', default: 0.5, min: 0, max: 1, step: 0.005 },
    { name: 'u_pos_y', type: 'float', label: 'Position Y', default: 0.5, min: 0, max: 1, step: 0.005 },
    { name: 'u_fill_color', type: 'vec3', label: 'Colour', default: [1, 1, 1] },
    { name: 'u_bg_color', type: 'vec3', label: 'Background colour', default: [0, 0, 0] },
  ],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  // Square units across the short side, so a circle stays round at any aspect.
  vec2 p = (fragCoord - vec2(u_pos_x, u_pos_y) * iResolution.xy) / iResolution.y;
  float a = radians(u_rotation);
  p = mat2(cos(a), sin(a), -sin(a), cos(a)) * p;
  float r = u_size * 0.5;
  float d;
  if (u_shape == 1) {
    vec2 q = abs(p) - vec2(r);
    d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  } else if (u_shape == 2) {
    float n = max(floor(u_sides), 3.0);
    float seg = 6.2831853 / n;
    float ang = atan(p.y, p.x) + 3.14159265;
    d = cos(floor(0.5 + ang / seg) * seg - ang) * length(p) - r * cos(seg * 0.5);
  } else if (u_shape == 3) {
    d = abs(length(p) - r) - u_thickness * 0.5;
  } else {
    d = length(p) - r;
  }
  float s = max(u_softness, 0.0005);
  float inside = 1.0 - smoothstep(-s, s, d);
  fragColor = vec4(mix(u_bg_color, u_fill_color, inside), 1.0);
}`,
}

export default shapeTexture
