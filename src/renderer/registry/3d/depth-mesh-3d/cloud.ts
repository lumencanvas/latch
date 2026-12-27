/** The point cloud Depth to 3D draws: each point its own pixel's colour, scattered on the GPU. */
import * as THREE from 'three'

const POINT_VERTEX = /* glsl */ `
uniform float uSize;
uniform float uScale;
uniform float uScatter;
uniform float uTime;
attribute vec2 aUv;
varying vec2 vUv;
vec3 hash3(vec2 p) {
  vec3 q = vec3(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)), dot(p, vec2(419.2, 371.9)));
  return fract(sin(q) * 43758.5453) * 2.0 - 1.0;
}
void main() {
  vUv = aUv;
  vec3 p = position;
  if (uScatter > 0.0) {
    // Each point its own way out (from its pixel), swaying on its own clock, drifting up a little.
    vec3 r = hash3(aUv * 911.0);
    float ph = uTime * (0.7 + 0.5 * r.x) + r.y * 6.2832;
    vec3 sway = vec3(sin(ph + p.y * 3.0), cos(ph * 0.8 + p.x * 3.0), sin(ph * 1.3 + r.z * 6.2832));
    p += (r * 0.6 + sway * 0.3 + vec3(0.0, 0.3, 0.0)) * uScatter;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uSize * (uScale / -mv.z);
  gl_Position = projectionMatrix * mv;
}`

const POINT_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform bool uHasMap;
uniform bool uDecode;
uniform vec3 uColor;
varying vec2 vUv;
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
void main() {
  vec2 c = gl_PointCoord - 0.5;
  if (dot(c, c) > 0.25) discard;
  vec3 col = uColor;
  if (uHasMap) {
    col = texture2D(uMap, vUv).rgb;
    if (uDecode) col = srgbToLinear(col);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`

export function cloudMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: POINT_VERTEX,
    fragmentShader: POINT_FRAGMENT,
    uniforms: {
      uSize: { value: 0.02 },
      uScale: { value: 300 },
      uScatter: { value: 0 },
      uTime: { value: 0 },
      uMap: { value: null },
      uHasMap: { value: false },
      uDecode: { value: false },
      uColor: { value: new THREE.Color('#9ad7ff') },
    },
  })
}

/** Points sized by three's own rule (Points 3D's): world size times half the drawing height over depth. */
export function sizeWithDistance(points: THREE.Points, material: THREE.ShaderMaterial): void {
  const size = new THREE.Vector2()
  points.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(size)
    material.uniforms.uScale.value = size.y / 2
  }
}

export function cloudPoints(material: THREE.ShaderMaterial): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const points = new THREE.Points(new THREE.BufferGeometry(), material)
  sizeWithDistance(points, material)
  return points
}
