uniform float u_hue; // the colour of the night light, drifting
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float height(vec2 uv) { vec2 q = uv * vec2(16.0, 9.0); return texture(iChannel0, uv).r * 1.0 + noise(q * 0.7) * 0.35 + noise(q * 4.0) * 0.06; }
void mainImage(out vec4 c, in vec2 p) {
  vec2 uv = p / iResolution.xy, e = vec2(1.0 / 480.0, 0.0), f = vec2(0.0, 1.0 / 270.0);
  float h = height(uv), snow = texture(iChannel0, uv).r;
  vec3 n = normalize(vec3((height(uv - e) - height(uv + e)) * 2.4, (height(uv - f) - height(uv + f)) * 2.4, 1.0));
  float lit = clamp(dot(n, normalize(vec3(-0.6, 0.7, 0.75))), 0.0, 1.0);
  vec3 tint = 0.5 + 0.5 * cos(6.28318 * (vec3(0.62, 0.5, 0.35) + u_hue * 0.13));
  vec3 shade = mix(vec3(0.16, 0.24, 0.5), tint * 0.5, 0.35), bright = mix(vec3(0.9, 0.95, 1.0), tint, 0.16);
  vec3 col = mix(shade, bright, lit * (0.55 + 0.45 * snow));
  col = mix(shade * 0.75, col, 0.35 + 0.65 * snow);
  vec2 g = floor(p / 3.0); float s = hash(g); col += step(0.9965, s) * pow(0.5 + 0.5 * sin(iTime * 2.5 + s * 9000.0), 6.0) * 0.9;
  col *= 1.0 - 0.35 * dot(uv - 0.5, uv - 0.5) * 2.0;
  c = vec4(col, 1.0);
}
