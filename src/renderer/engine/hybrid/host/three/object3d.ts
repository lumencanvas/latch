/** Scene objects for the core's 3D nodes: meshes, lights, cameras, scenes. */
import * as THREE from 'three'
import { spark, sparkHook, type SplatMesh } from '@/services/visual/splats'
import { isColorValue, setColor, setParts, type Numbers, type Props } from './values'

const typed = <T extends THREE.Object3D>(object: T, type: string): T => Object.assign(object, { type })

/** Kinds that aren't one of three's classes made with nothing given. */
const MADE: Record<string, (p: Props) => THREE.Object3D> = {
  InstancedMesh: (p) => new THREE.InstancedMesh(undefined, undefined, (p.instanceMatrix as Numbers).length / 16),
  GridHelper: () => typed(new THREE.LineSegments(), 'GridHelper'),
  // three.quarks' own classes only move the particles, which the core does.
  VFXBatch: () => Object.assign(typed(new THREE.Mesh(), 'VFXBatch'), { frustumCulled: false }),
  BatchedRenderer: () => typed(new THREE.Object3D(), 'BatchedRenderer'),
  ParticleEmitter: () => typed(new THREE.Object3D(), 'ParticleEmitter'),
}

export function buildObject(kind: string, p: Props): THREE.Object3D {
  // Beside splats, which Spark read, so it's here.
  if (p.name === 'spark-hook') return sparkHook(spark.get()!)
  const made = MADE[kind]
  return made ? made(p) : new (THREE as unknown as Record<string, new () => THREE.Object3D>)[kind]()
}

const CAMERA_VALUES = ['fov', 'aspect', 'near', 'far', 'zoom', 'focus', 'filmGauge', 'filmOffset', 'left', 'right', 'top', 'bottom']

/** What is set as it's given. */
const PLAIN = new Set([
  'name', 'visible', 'castShadow', 'receiveShadow', 'renderOrder', 'frustumCulled', 'userData', 'geometry', 'material',
  'morphTargetInfluences', 'morphTargetDictionary', 'count', 'bindMode', 'animations',
  'intensity', 'distance', 'decay', 'angle', 'penumbra', 'width', 'height',
  'backgroundBlurriness', 'backgroundIntensity', 'environmentIntensity', 'environment',
  ...CAMERA_VALUES,
])

const WRITE: Record<string, (o: THREE.Object3D, v: unknown) => void> = {
  position: (o, v) => setParts(o.position, v),
  scale: (o, v) => setParts(o.scale, v),
  quaternion: (o, v) => setParts(o.quaternion, v),
  // After the quaternion, which has its own angles: the ones it was turned by, exactly.
  rotation: (o, v) => {
    const [x, y, z] = v as number[]
    Object.assign(o.rotation, { _x: x, _y: y, _z: z })
  },
  color: (o, v) => setColor((o as THREE.Light).color, v),
  groundColor: (o, v) => setColor((o as THREE.HemisphereLight).groundColor, v),
  // In no scene, so nothing else brings its matrix up to date.
  target: (o, v) => {
    const { target } = o as THREE.SpotLight
    setParts(target.position, v)
    target.updateMatrixWorld()
  },
  shadow: (o, v) => writeShadow((o as THREE.DirectionalLight).shadow, v as Props),
  background: (o, v) => {
    const scene = o as THREE.Scene
    if (!isColorValue(v)) scene.background = (v as THREE.Texture | null) ?? null
    else {
      if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color()
      setColor(scene.background, v)
    }
  },
  fog: (o, v) => {
    ;(o as THREE.Scene).fog = v ? fogOf(v as Props) : null
  },
  instanceMatrix: (o, v) => {
    const mesh = o as THREE.InstancedMesh
    mesh.instanceMatrix.array.set(v as Numbers)
    mesh.instanceMatrix.needsUpdate = true
    // Measured once by three, and the copies have moved.
    mesh.boundingSphere = null
  },
  instanceColor: (o, v) => {
    const mesh = o as THREE.InstancedMesh
    const values = v as Numbers
    mesh.instanceColor ??= new THREE.InstancedBufferAttribute(new Float32Array(values.length), 3)
    mesh.instanceColor.array.set(values)
    mesh.instanceColor.needsUpdate = true
  },
  splats: (o, v) => {
    const mesh = o as SplatMesh
    const { opacity, recolor } = v as { opacity: number; recolor: number[] }
    mesh.opacity = opacity
    setColor(mesh.recolor, recolor)
  },
}

function writeShadow(shadow: THREE.LightShadow, v: Props): void {
  const { mapSize, camera, ...numbers } = v
  if (Array.isArray(mapSize) && (shadow.mapSize.x !== mapSize[0] || shadow.mapSize.y !== mapSize[1])) {
    shadow.mapSize.set(mapSize[0] as number, mapSize[1] as number)
    // three makes the map once, at the size it had.
    shadow.map?.dispose()
    shadow.map = null
  }
  Object.assign(shadow, numbers)
  if (camera) {
    Object.assign(shadow.camera, camera)
    ;(shadow.camera as THREE.PerspectiveCamera).updateProjectionMatrix()
  }
}

function fogOf(v: Props): THREE.Fog | THREE.FogExp2 {
  const fog = v.kind === 'FogExp2' ? new THREE.FogExp2(0, v.density as number) : new THREE.Fog(0, v.near as number, v.far as number)
  setColor(fog.color, v.color)
  return fog
}

export function writeObject(o: THREE.Object3D, p: Props): void {
  let projection = false
  for (const [key, v] of Object.entries(p)) {
    if (PLAIN.has(key)) {
      ;(o as unknown as Props)[key] = v
      projection ||= CAMERA_VALUES.includes(key)
    } else WRITE[key]?.(o, v)
  }
  if (projection && (o as THREE.Camera).isCamera) (o as THREE.PerspectiveCamera).updateProjectionMatrix()
}

/** A skinned mesh put on its bones, which are made by now. (A stage's root only names its own.) */
export function writeSkeleton(o: THREE.Object3D, skeleton: { bones: THREE.Bone[]; boneInverses: number[][] }, bind: number[] | undefined): void {
  if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return
  const inverses = skeleton.boneInverses.map((m) => new THREE.Matrix4().fromArray(m))
  ;(o as THREE.SkinnedMesh).bind(new THREE.Skeleton(skeleton.bones, inverses), new THREE.Matrix4().fromArray(bind ?? new THREE.Matrix4().elements))
}

/**
 * `o`'s children, in the core's order. One the core doesn't know stays (`mine` says which it knows): Spark
 * puts its renderer in a scene with splats.
 */
export function arrange(o: THREE.Object3D, children: THREE.Object3D[], mine: (c: THREE.Object3D) => boolean): void {
  const wanted = new Set(children)
  for (const c of [...o.children]) if (mine(c) && !wanted.has(c)) o.remove(c)
  for (const c of children) if (c.parent !== o) o.add(c)
  o.children = [...children, ...o.children.filter((c) => !wanted.has(c))]
}
