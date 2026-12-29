/**
 * Render 3D's depth as a picture any node can read: white at the camera, black at `range` and
 * beyond, evenly in between (nearer is brighter, as Depth Estimation's map is).
 *
 * three.js keeps a draw's depth in a texture of its own WebGL context, which LATCH's other renderers
 * can't read, along a curve that crowds nearly everything into its last percent. So the scene is
 * drawn once more into a target with a depth texture, and a pass writes each distance out as a grey.
 */
import * as THREE from 'three'
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js'
import type { ThreeRenderer } from './ThreeRenderer'

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

const fragmentShader = /* glsl */ `
#include <packing>
varying vec2 vUv;
uniform highp sampler2D tDepth;
uniform float near;
uniform float far;
uniform float range;
uniform bool perspective;
void main() {
  float depth = texture2D(tDepth, vUv).x;
  float z = perspective ? perspectiveDepthToViewZ(depth, near, far) : orthographicDepthToViewZ(depth, near, far);
  // Nothing drawn is as far as can be, whatever the range.
  float grey = depth >= 1.0 ? 0.0 : 1.0 - clamp(-z / range, 0.0, 1.0);
  gl_FragColor = vec4(vec3(grey), 1.0);
}`

/** One node's depth picture. */
export class DepthPicture {
  private readonly canvas = document.createElement('canvas')
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) })
  private readonly material = new THREE.ShaderMaterial({
    uniforms: { tDepth: { value: this.target.depthTexture }, near: { value: 0 }, far: { value: 0 }, range: { value: 1 }, perspective: { value: true } },
    vertexShader,
    fragmentShader,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
  })
  private readonly quad = new FullScreenQuad(this.material)

  constructor(private readonly three: ThreeRenderer) {}

  /** Draws `scene`'s depth, sized as `renderToCanvas` sizes the picture it goes with. */
  draw(scene: THREE.Scene, camera: THREE.Camera, width: number, height: number, range: number): HTMLCanvasElement {
    this.three.renderToCanvas(scene, camera, width, height, (r) => this.render(r, scene, camera, range))
    // The renderer's canvas is shared: the next draw would be this one.
    const drawn = this.three.getCanvas()
    if (this.canvas.width !== drawn.width) this.canvas.width = drawn.width
    if (this.canvas.height !== drawn.height) this.canvas.height = drawn.height
    this.canvas.getContext('2d')?.drawImage(drawn, 0, 0)
    return this.canvas
  }

  private render(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, range: number): void {
    const { width, height } = r.domElement
    if (this.target.width !== width || this.target.height !== height) this.target.setSize(width, height)
    const { near, far, isPerspectiveCamera } = camera as THREE.PerspectiveCamera
    const u = this.material.uniforms
    u.near.value = near
    u.far.value = far
    u.range.value = range
    u.perspective.value = isPerspectiveCamera === true
    // The picture's own draw has just made this frame's shadow maps, and depth needs none.
    const { autoUpdate } = r.shadowMap
    r.shadowMap.autoUpdate = false
    try {
      r.setRenderTarget(this.target)
      r.render(scene, camera)
      r.setRenderTarget(null)
      this.quad.render(r)
    } finally {
      r.setRenderTarget(null)
      r.shadowMap.autoUpdate = autoUpdate
    }
  }

  dispose(): void {
    this.target.depthTexture?.dispose()
    this.target.dispose()
    this.material.dispose()
    this.quad.dispose()
    this.canvas.width = 0
    this.canvas.height = 0
  }
}

/** Render 3D's Depth Range as given, or its default. */
export function depthRange(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 10
}
