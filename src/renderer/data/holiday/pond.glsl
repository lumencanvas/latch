uniform float u_mood; // slowly moves on through the night; a song or a treasure bubble nudges it
vec3 pal(float t) { return 0.5 + 0.5 * cos(6.28318 * (vec3(0.55, 0.45, 0.28) + t * vec3(0.23, 0.17, 0.11))); }
void mainImage(out vec4 c, in vec2 p) {
  vec2 uv = p / iResolution.xy, q = vec2(uv.x * 1.78, uv.y);
  vec3 col = mix(vec3(0.01, 0.06, 0.14), mix(vec3(0.04, 0.22, 0.34), pal(u_mood) * 0.55, 0.45), smoothstep(-0.1, 1.15, uv.y));
  for (int i = 0; i < 4; i++) { float f = float(i); float x = q.x + sin(iTime * 0.1 + f * 2.1) * 0.5 + uv.y * 0.35 - f * 0.45; col += pal(u_mood + f * 0.2) * 0.07 * exp(-40.0 * x * x) * uv.y; }
  vec2 w = q * 5.0; for (int i = 0; i < 4; i++) w += vec2(sin(w.y + iTime * 0.35), cos(w.x - iTime * 0.28)) * 0.6;
  col += vec3(0.25, 0.55, 0.6) * pow(abs(sin(w.x + w.y)), 14.0) * 0.16 * uv.y;
  for (int i = 0; i < 3; i++) { float f = float(i), x = q.x * (6.0 + f * 3.0) + sin(uv.y * 7.0 + iTime * 0.7 + f) * 0.25 * uv.y * 4.0; float h = 0.13 + 0.09 * sin(floor(x) * 7.3 + f * 4.0); float s = smoothstep(0.32, 0.0, abs(fract(x) - 0.5) + max(0.0, uv.y - h) * 6.0); col = mix(col, vec3(0.01, 0.09 + f * 0.03, 0.12), s * 0.8); }
  c = vec4(col, 1.0);
}
