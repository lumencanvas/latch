import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { defineNodeState } from '@/engine/nodeState'
import type { BatchedRenderer, ParticleSystem, Vector3 as QVector3 } from 'three.quarks'

/** three.quarks is imported on first use, so flows without particles don't load it. */
type Quarks = typeof import('three.quarks')
let quarks: Quarks | null = null
let quarksLoad: Promise<Quarks> | null = null
export function loadQuarks(): Promise<Quarks> {
  quarksLoad ??= import('three.quarks').then((q) => (quarks = q))
  return quarksLoad
}

/**
 * Particles 3D (parity plan 5.8), on three.quarks: sparks, embers, smoke, snow, fountains. The node
 * outputs a group holding the particle system's emitter and its own batched renderer, so it goes
 * into Scene 3D like any object and moves with a Transform 3D. Settings that change how each
 * particle is born rebuild the system; Rate changes live, and Burst adds particles at once.
 * Until three.quarks has loaded (a frame or two, the first time) the node outputs nothing.
 */
interface Rig {
  group: THREE.Group
  batch: BatchedRenderer
  system: ParticleSystem | null
  material: THREE.MeshBasicMaterial
  /** Gravity's direction in the emitter's own frame (null without gravity), kept pointing at world down. */
  gravity: QVector3 | null
  key: string
}

function dropSystem(rig: Rig): void {
  if (!rig.system) return
  rig.batch.deleteSystem(rig.system)
  rig.group.remove(rig.system.emitter)
  rig.system.dispose()
  rig.system = null
  rig.gravity = null
}

export const particleRigs = defineNodeState<Rig>({
  label: 'particles-3d',
  dispose: (rig) => {
    dropSystem(rig)
    // The batched renderer's batches have their own instanced geometry and material copies.
    for (const b of rig.batch.batches) {
      b.dispose()
      ;(b.material as THREE.Material).dispose?.()
    }
    rig.group.parent?.remove(rig.group)
    rig.material.dispose()
  },
})

/** A soft round sprite, made once (a plain white square where there is no 2D canvas, as in tests). */
let sprite: THREE.Texture | null = null
function spriteTexture(): THREE.Texture {
  if (sprite) return sprite
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null
  const g = canvas?.getContext('2d')
  if (canvas) canvas.width = canvas.height = 64
  const grad = g?.createRadialGradient?.(32, 32, 0, 32, 32, 32)
  if (canvas && g && grad) {
    grad.addColorStop(0, 'rgba(255,255,255,1)')
    grad.addColorStop(0.4, 'rgba(255,255,255,0.6)')
    grad.addColorStop(1, 'rgba(255,255,255,0)')
    g.fillStyle = grad
    g.fillRect(0, 0, 64, 64)
    sprite = new THREE.CanvasTexture(canvas)
  } else {
    sprite = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
    sprite.needsUpdate = true
  }
  return sprite
}

const rgb = (hex: string) => new THREE.Color(hex)
const tmpQ = new THREE.Quaternion()
const tmpV = new THREE.Vector3()

function inScene(o: THREE.Object3D): boolean {
  let root = o
  while (root.parent) root = root.parent
  return (root as THREE.Scene).isScene === true
}

const definition: NodeDefinition = {
  id: 'particles-3d',
  name: 'Particles 3D',
  version: '1.0.0',
  category: '3d',
  description: 'A particle emitter: sparks, embers, smoke, snow, fountains, bursts on a beat.',
  icon: 'sparkles',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'rate', type: 'number', label: 'Rate', description: 'Particles a second; overrides the Rate control' },
    { id: 'burst', type: 'trigger', label: 'Burst', description: 'Throws out Burst count particles at once' },
    { id: 'posX', type: 'number', label: 'Pos X' },
    { id: 'posY', type: 'number', label: 'Pos Y' },
    { id: 'posZ', type: 'number', label: 'Pos Z' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object' },
    { id: 'count', type: 'number', label: 'Alive', description: 'Particles alive now' },
  ],
  controls: [
    {
      id: 'shape', type: 'select', label: 'Shape', default: 'cone', description: 'Where particles start and which way they go',
      props: { options: [{ value: 'cone', label: 'Cone (a jet)' }, { value: 'sphere', label: 'Sphere (all ways)' }, { value: 'point', label: 'Point' }] },
    },
    { id: 'rate', type: 'number', label: 'Rate (/s)', default: 40, description: 'Particles a second; 0 for bursts only', props: { min: 0, max: 5000, step: 1 } },
    { id: 'burstCount', type: 'number', label: 'Burst count', default: 100, props: { min: 1, max: 5000, step: 1 } },
    { id: 'lifetime', type: 'number', label: 'Lifetime (s)', default: 2, props: { min: 0.05, max: 60, step: 0.05 } },
    { id: 'speed', type: 'number', label: 'Speed', default: 2, props: { min: 0, max: 100, step: 0.1 } },
    { id: 'spread', type: 'number', label: 'Spread (°)', default: 25, description: 'Cone: how wide the jet opens', props: { min: 0, max: 90, step: 1 } },
    { id: 'size', type: 'number', label: 'Size', default: 0.15, props: { min: 0.001, max: 10, step: 0.01 } },
    { id: 'endSize', type: 'number', label: 'End size', default: 0.2, description: 'Size at the end of life, as a share of Size', props: { min: 0, max: 5, step: 0.05 } },
    { id: 'startColor', type: 'color', label: 'Start color', default: '#ffd27a' },
    { id: 'endColor', type: 'color', label: 'End color', default: '#ff3b1f' },
    { id: 'gravity', type: 'number', label: 'Gravity', default: 0, description: 'Downward pull (negative floats up, like smoke)', props: { min: -50, max: 50, step: 0.1 } },
    { id: 'glow', type: 'toggle', label: 'Glow', default: true, description: 'Particles add up into light (sparks, fire); off for smoke and snow' },
  ],
  tags: ['particles', 'particle system', 'emitter', 'sparks', 'fire', 'smoke', 'snow', 'fountain', 'embers', 'confetti', 'vfx', 'burst', 'three.quarks', '3d'],
  info: {
    overview: 'Throws out particles that live a while, drift, change colour and fade: sparks, embers, smoke, snow, fountains. Shape picks a jet (Cone), all directions (Sphere) or a Point; Rate is how many a second, Lifetime how long each lives, Speed how fast they leave. Colour and size go from Start to End over each particle\'s life, and Gravity pulls them down (or up, negative). Burst throws out a batch at once, for hits and beats. Put it in Scene 3D like any object.',
    tips: [
      'Sparks: Cone, Glow on, Gravity 3, short Lifetime. Smoke: Glow off, grey colours, Gravity −0.5, a big End size.',
      'Rate 0 and Burst from an Edge on the audio level gives a puff of particles on every beat.',
      'Snow: Sphere around the scene, white, Glow off, Gravity 0.5, slow Speed and a long Lifetime.',
      'A Transform 3D after it moves and turns the whole emitter.',
    ],
    pairsWith: ['scene-3d', 'transform-3d', 'edge', 'audio-analyzer'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const Q = quarks
  if (!Q) {
    loadQuarks().catch(() => { quarksLoad = null })
    return new Map<string, unknown>([['object', null], ['count', 0]])
  }
  const {
    ApplyForce, BatchedRenderer, Bezier, ColorOverLife, ConeEmitter, ConstantColor, ConstantValue, Gradient,
    IntervalValue, ParticleSystem, PiecewiseBezier, PointEmitter, RenderMode, SizeOverLife, SphereEmitter,
    Vector3: QVector3, Vector4: QVector4,
  } = Q
  let rig = particleRigs.get(ctx.nodeId)
  if (!rig) {
    const group = new THREE.Group()
    const batch = new BatchedRenderer()
    group.add(batch)
    const material = new THREE.MeshBasicMaterial({ map: spriteTexture(), transparent: true, depthWrite: false })
    rig = { group, batch, system: null, material, gravity: null, key: '' }
    particleRigs.set(ctx.nodeId, rig)
  }

  const shape = ctx.str('shape', 'cone')
  const lifetime = Math.max(0.05, ctx.num('lifetime', 2))
  const speed = Math.max(0, ctx.num('speed', 2))
  const spread = Math.min(90, Math.max(0, ctx.num('spread', 25)))
  const size = Math.max(0.001, ctx.num('size', 0.15))
  const endSize = Math.max(0, ctx.num('endSize', 0.2))
  const startColor = ctx.str('startColor', '#ffd27a')
  const endColor = ctx.str('endColor', '#ff3b1f')
  const gravity = ctx.num('gravity', 0)
  const glow = ctx.bool('glow', true)
  const rate = Math.max(0, Math.min(5000, ctx.num('rate', 40)))

  // Anything that sets how a particle is born or changes rebuilds the system.
  const key = JSON.stringify([shape, lifetime, speed, spread, size, endSize, startColor, endColor, gravity, glow])
  if (key !== rig.key || !rig.system) {
    dropSystem(rig)
    rig.material.blending = glow ? THREE.AdditiveBlending : THREE.NormalBlending
    rig.material.needsUpdate = true
    const s = rgb(startColor)
    const e = rgb(endColor)
    const system = new ParticleSystem({
      duration: 1,
      looping: true,
      shape: shape === 'sphere' ? new SphereEmitter({ radius: 0.1 }) : shape === 'point' ? new PointEmitter() : new ConeEmitter({ radius: 0.05, angle: (spread * Math.PI) / 180 }),
      startLife: new IntervalValue(lifetime * 0.6, lifetime),
      startSpeed: new IntervalValue(speed * 0.7, speed),
      startSize: new IntervalValue(size * 0.7, size),
      startColor: new ConstantColor(new QVector4(1, 1, 1, 1)),
      emissionOverTime: new ConstantValue(rate),
      material: rig.material,
      renderMode: RenderMode.BillBoard,
      worldSpace: false,
    })
    system.addBehavior(new ColorOverLife(new Gradient(
      [[new QVector3(s.r, s.g, s.b), 0], [new QVector3(e.r, e.g, e.b), 1]],
      [[1, 0], [0.8, 0.6], [0, 1]],
    )))
    system.addBehavior(new SizeOverLife(new PiecewiseBezier([[new Bezier(1, 1, endSize, endSize), 0]])))
    if (gravity !== 0) {
      rig.gravity = new QVector3(0, -1, 0)
      system.addBehavior(new ApplyForce(rig.gravity, new ConstantValue(gravity)))
    }
    // The emitter points up (+Y): a fountain, a flame.
    system.emitter.rotation.x = -Math.PI / 2
    rig.group.add(system.emitter)
    rig.batch.addSystem(system)
    rig.system = system
    rig.key = key
  }
  const system = rig.system
  system.emissionOverTime = new ConstantValue(rate)
  if (ctx.trig('burst')) system.emissionState.waitEmiting += Math.max(1, Math.min(5000, ctx.num('burstCount', 100)))

  rig.group.position.set(ctx.num('posX', 0), ctx.num('posY', 0), ctx.num('posZ', 0))
  if (rig.gravity) {
    // Particles live in the emitter's frame, which is turned (to point up, and by any Transform 3D),
    // so the force is world down seen from the emitter, or it would pull sideways.
    system.emitter.getWorldQuaternion(tmpQ).invert()
    tmpV.set(0, -1, 0).applyQuaternion(tmpQ)
    rig.gravity.set(tmpV.x, tmpV.y, tmpV.z)
  }
  // Step it only inside a scene: a three.quarks system whose emitter isn't in a Scene disposes
  // itself on update, and on the first frame this node runs before Scene 3D has added the group.
  if (inScene(rig.group)) rig.batch.update(Math.max(0, Math.min(0.1, ctx.deltaTime)))
  return new Map<string, unknown>([['object', rig.group], ['count', system.particleNum]])
}

export default defineNode({ definition, executor })
