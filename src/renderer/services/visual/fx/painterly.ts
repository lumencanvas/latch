/**
 * Painterly FX (1.2): a Kuwahara filter. For each pixel, the flattest of four neighbouring
 * squares wins, so areas go flat like brush strokes while edges stay sharp.
 */
import type { ShaderPreset } from '../ShaderPresets'

const painterly: ShaderPreset = {
  id: 'painterly',
  name: 'Painterly',
  category: 'effect',
  description: 'Flat brush-stroke areas with sharp edges (Kuwahara)',
  uniforms: [
    { name: 'u_radius', type: 'float', label: 'Brush size', default: 3, min: 1, max: 5, step: 1 },
  ],
  // The filter runs at half size and the last pass scales it back up: its flat patches lose
  // nothing, and it costs a quarter (measured 1.4 ms at 1080p full size).
  passes: [{
    scale: 0.5,
    fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 t = 1.0 / iResolution.xy;
  // Each quadrant is a (2k)×(2k) block read k×k times at half-texel offsets: a bilinear read
  // there averages 2×2 texels, a quarter of the reads of sampling every texel.
  int k = int(clamp(floor((u_radius + 2.0) * 0.5), 1.0, 3.0));
  vec3 m0 = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), m3 = vec3(0.0);
  vec3 s0 = vec3(0.0), s1 = vec3(0.0), s2 = vec3(0.0), s3 = vec3(0.0);
  // Constant loop bounds (GLSL ES 1.0); the brush size trims them.
  for (int j = 0; j < 3; j++) {
    if (j >= k) break;
    for (int i = 0; i < 3; i++) {
      if (i >= k) break;
      vec2 o = (vec2(float(i), float(j)) * 2.0 + 0.5) * t;
      vec3 c0 = texture2D(iChannel0, uv + vec2(-o.x, -o.y)).rgb; m0 += c0; s0 += c0 * c0;
      vec3 c1 = texture2D(iChannel0, uv + vec2(o.x, -o.y)).rgb;  m1 += c1; s1 += c1 * c1;
      vec3 c2 = texture2D(iChannel0, uv + vec2(o.x, o.y)).rgb;   m2 += c2; s2 += c2 * c2;
      vec3 c3 = texture2D(iChannel0, uv + vec2(-o.x, o.y)).rgb;  m3 += c3; s3 += c3 * c3;
    }
  }
  float n = float(k * k);
  m0 /= n; m1 /= n; m2 /= n; m3 /= n;
  float v0 = dot(s0 / n - m0 * m0, vec3(1.0));
  float v1 = dot(s1 / n - m1 * m1, vec3(1.0));
  float v2 = dot(s2 / n - m2 * m2, vec3(1.0));
  float v3 = dot(s3 / n - m3 * m3, vec3(1.0));
  vec3 col = m0; float best = v0;
  if (v1 < best) { best = v1; col = m1; }
  if (v2 < best) { best = v2; col = m2; }
  if (v3 < best) { col = m3; }
  fragColor = vec4(col, texture2D(iChannel0, uv).a);
}`,
  }],
  fragmentCode: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  fragColor = texture2D(iChannel0, fragCoord / iResolution.xy);
}`,
}

export default painterly
