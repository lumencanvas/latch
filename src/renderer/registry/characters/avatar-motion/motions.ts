/**
 * Motion files into `@hackbuild/retarget`'s HumanoidMotion: per humanoid bone, local rotations in
 * the normalized space every LATCH avatar has (identity rest, +Z forward, left on +X), and hip travel
 * in hip heights. BVH and VMD parse here; VRMA reads straight into a motion; GLB/glTF/FBX (an
 * animation file, or an avatar's own file) are loaded by three.js and each clip is sampled on its
 * own skeleton and measured by a RetargetRig, so any rig's clips fit any avatar. The libraries load
 * lazily, with the first Motion node.
 */
import type { HumanoidMotion } from '@hackbuild/retarget'

export interface NamedMotion {
  name: string
  motion: HumanoidMotion
  duration: number
}

export type MotionFormat = 'bvh' | 'vmd' | 'vrma' | 'glb' | 'gltf' | 'fbx' | 'vrm' | 'unknown'

let ready: Promise<void> | null = null
function retargetReady(): Promise<void> {
  if (!ready) {
    const p = import('@hackbuild/retarget').then((r) => r.load())
    ready = p
    p.catch(() => {
      if (ready === p) ready = null
    })
  }
  return ready
}

/** From the content first (BVH's HIERARCHY, VMD's header, glTF/FBX magic), then the name. */
export async function motionFormat(bytes: Uint8Array, name?: string): Promise<MotionFormat> {
  const head = new TextDecoder().decode(bytes.subarray(0, 32))
  if (/^\s*HIERARCHY/.test(head)) return 'bvh'
  if (head.startsWith('Vocaloid Motion Data')) return 'vmd'
  const { sniffFormat } = await import('@hackbuild/avatar')
  const f = sniffFormat(bytes, name)
  if (f !== 'unknown') return f
  if (name && /\.bvh$/i.test(name)) return 'bvh'
  if (name && /\.vmd$/i.test(name)) return 'vmd'
  return 'unknown'
}

/** Frees a parsed scene's geometry, materials and textures. */
function freeScene(root: import('three').Object3D): void {
  root.traverse((o) => {
    const m = o as import('three').Mesh
    m.geometry?.dispose()
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
      for (const v of Object.values(mat)) if (v && typeof v === 'object' && 'isTexture' in v) (v as import('three').Texture).dispose()
      mat.dispose()
    }
  })
}

const stem = (name?: string) => (name ? name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '') : '') || 'Motion'

function duration(m: HumanoidMotion): number {
  const n = m.times.length
  return n > 1 ? m.times[n - 1] - m.times[0] : 0
}

/** Every motion in a file: one for BVH, VMD and VRMA, one per clip for GLB/glTF/FBX. */
export async function loadMotions(buffer: ArrayBuffer, name?: string): Promise<NamedMotion[]> {
  const bytes = new Uint8Array(buffer)
  const format = await motionFormat(bytes, name)
  await retargetReady()
  const rt = await import('@hackbuild/retarget')
  const named = (motion: HumanoidMotion, n = stem(name)): NamedMotion => ({ name: n, motion, duration: duration(motion) })
  const measure = (skeleton: import('@hackbuild/retarget').Skeleton, clip: import('@hackbuild/retarget').Clip, unit?: number) => {
    const rig = new rt.RetargetRig(skeleton, unit ? { unit } : undefined)
    try {
      return rig.toHumanoid(clip, { settle: true, startAtOrigin: true })
    } finally {
      rig.dispose()
    }
  }

  if (format === 'bvh') {
    const parsed = rt.parseBvh(new TextDecoder().decode(bytes))
    const { skeleton, clip } = rt.restForRetarget(parsed.skeleton, parsed.clip)
    return [named(measure(skeleton, clip))]
  }
  if (format === 'vmd') {
    const v = rt.parseVmd(bytes)
    return [named(measure(v.skeleton, v.clip, v.unit))]
  }
  const three = await import('@hackbuild/retarget/three')
  if (format === 'vrma') return [named((await three.readVrma(buffer)).motion)]
  if (format === 'glb' || format === 'gltf' || format === 'vrm' || format === 'fbx') {
    let root: import('three').Object3D
    let clips: import('three').AnimationClip[]
    if (format === 'fbx') {
      const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js')
      root = new FBXLoader().parse(buffer, '')
      clips = root.animations
    } else {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
      const gltf = await new GLTFLoader().parseAsync(buffer, '')
      root = gltf.scene
      clips = gltf.animations
    }
    try {
      if (!clips.length) throw new Error('the file has no animations')
      return clips.map((anim, i) => {
        const scene = three.skeletonFromObject3D(root)
        const sampled = three.sampleAnimationClip(anim, root, scene)
        const { skeleton, clip } = rt.restForRetarget(scene.skeleton, sampled)
        return named(measure(skeleton, clip), anim.name || `Clip ${i + 1}`)
      })
    } finally {
      freeScene(root) // only its clips were wanted
    }
  }
  throw new Error('not a motion file (BVH, VMD, VRMA, FBX or GLB)')
}

export async function fetchMotions(url: string, name?: string): Promise<NamedMotion[]> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`the file didn't load (${res.status})`)
  return loadMotions(await res.arrayBuffer(), name)
}
