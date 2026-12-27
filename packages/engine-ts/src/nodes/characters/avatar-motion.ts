import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { THREE } from '@/services/visual/ThreeRenderer'
import { assetStorageManager } from '@/services/assets/AssetStorage'
import { avatarOf, type AvatarHandle } from '@/services/visual/avatars'
import type { Avatar } from '@hackbuild/avatar/three'
import { fetchMotions, type NamedMotion } from '@/registry/characters/avatar-motion/motions'
import { findMotion, frameAt, pickMotion, step } from './avatar-motion/sample'
import declaration from '@/registry/characters/avatar-motion/node'

/**
 * Motion (parity plan 6.6): plays motion on an avatar. A BVH, VMD (MikuMikuDance), VRMA (VRM
 * animation), FBX or GLB file from the library or a URL, or with none given, the avatar's own
 * clips. `@hackbuild/retarget` turns each into motion on the normalized skeleton every avatar has, so
 * any rig's clips fit any avatar. It writes the pose each frame; Alive, Look At, Reach and Face →
 * Avatar after it add to that pose. A gesture plays once over the clip and blends back to it.
 */

interface Fade {
  from: Map<THREE.Object3D, THREE.Quaternion>
  t: number
  length: number
}

/** A gesture playing over the clip: its time, and the pose it started from. */
interface Gesture {
  motion: NamedMotion
  t: number
  from: Map<THREE.Object3D, THREE.Quaternion>
  /** Seconds it takes to blend in, and back out. */
  fade: number
}

interface MotionState {
  avatar: Avatar | null
  /** Where the motions come from; a new one loads again. */
  key: string
  gen: number
  loading: boolean
  error: string
  motions: NamedMotion[]
  current: NamedMotion | null
  t: number
  playing: boolean
  started: boolean
  fade: Fade | null
  gesture: Gesture | null
  /** Bones this node posed (back to rest when it goes), and the hips' place at rest. */
  touched: Set<THREE.Object3D>
  hipsRest: THREE.Vector3 | null
  hipHeight: number
}

function restore(st: MotionState): void {
  for (const b of st.touched) b.quaternion.identity() // normalized bones rest at identity
  const hips = st.avatar?.bones.hips
  if (hips && st.hipsRest) hips.position.copy(st.hipsRest)
  st.touched.clear()
}

export const motionStates = defineNodeState<MotionState>({
  label: 'avatar-motion',
  dispose: (st) => {
    st.gen++
    restore(st)
  },
})

/** Parsed files, by where they came from, so a Stop and Play doesn't fetch and parse again. */
const cache = new Map<string, Promise<NamedMotion[]>>()
const CACHE = 8

function motionsFrom(key: string, url: string, name?: string): Promise<NamedMotion[]> {
  const hit = cache.get(key)
  if (hit) return hit
  const p = fetchMotions(url, name)
  cache.set(key, p)
  p.catch(() => {
    if (cache.get(key) === p) cache.delete(key)
  })
  while (cache.size > CACHE) cache.delete(cache.keys().next().value as string)
  return p
}

/** Tests: forget parsed files. */
export function __clearMotionCacheForTest(): void {
  cache.clear()
}

const looksLikeUrl = (s: string) => /^(https?:|blob:|data:|\/)/.test(s)
const nameOf = (url: string) => {
  const path = url.split(/[?#]/)[0]
  return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1)) || undefined
}

async function load(st: MotionState, key: string, url: string, asset: string, own: AvatarHandle['source']): Promise<void> {
  const gen = st.gen
  st.loading = true
  try {
    let src = url
    let name = url ? nameOf(url) : undefined
    if (!src && asset) {
      src = looksLikeUrl(asset) ? asset : ((await assetStorageManager.getAssetUrl(asset)) ?? '')
      if (!src) throw new Error("the file isn't in this browser's library")
      name = undefined
    }
    if (!src && own) {
      src = own.url
      name = own.name
    }
    const motions = await motionsFrom(key, src, name)
    if (gen !== st.gen) return
    st.motions = motions
    st.error = ''
  } catch (e) {
    if (gen !== st.gen) return
    st.motions = []
    st.error = e instanceof Error ? e.message : String(e)
  } finally {
    if (gen === st.gen) st.loading = false
  }
}

const q = new THREE.Quaternion()
const target = new THREE.Quaternion()
const flat = [0, 0, 0, 0]
const v = new THREE.Vector3()

/** Writes one frame of `m` onto the avatar's normalized bones (and the hips' travel). */
function pose(st: MotionState, avatar: Avatar, m: NamedMotion, travel: boolean): void {
  const { i0, i1, a } = frameAt(m.motion.times, st.t)
  const k = st.fade ? Math.min(1, st.fade.t / Math.max(1e-6, st.fade.length)) : 1
  const bones = avatar.bones as Partial<Record<string, THREE.Object3D>>
  for (const [name, arr] of Object.entries(m.motion.rotations)) {
    const b = bones[name]
    if (!b || !arr) continue
    THREE.Quaternion.slerpFlat(flat, 0, arr as unknown as number[], i0 * 4, arr as unknown as number[], i1 * 4, a)
    q.fromArray(flat)
    const from = st.fade?.from.get(b)
    if (from && k < 1) q.copy(from).slerp(target.fromArray(flat), k)
    b.quaternion.copy(q)
    st.touched.add(b)
  }
  const hips = bones.hips
  const h = m.motion.hips
  if (hips && st.hipsRest && h) {
    const off = [0, 1, 2].map((c) => h[i0 * 3 + c] + (h[i1 * 3 + c] - h[i0 * 3 + c]) * a)
    hips.position.set(
      travel ? st.hipsRest.x + off[0] * st.hipHeight : st.hipsRest.x,
      st.hipsRest.y + off[1] * st.hipHeight,
      travel ? st.hipsRest.z + off[2] * st.hipHeight : st.hipsRest.z,
    )
  }
}

/**
 * Writes the gesture's frame over the clip's, just posed: blending in from the pose it started
 * from, then back out to the clip near its end. The gesture and the clip come from one file, and
 * retargeting gives every clip of a file the same bones, so the clip has posed each bone it moves.
 */
function poseGesture(avatar: Avatar, st: MotionState, g: Gesture): void {
  const start = g.motion.motion.times[0] ?? 0
  const into = g.t - start
  const k = g.fade > 0 ? Math.min(1, into / g.fade) : 1
  const back = g.fade > 0 ? Math.min(1, Math.max(0, (g.motion.duration - into) / g.fade)) : 1
  const { i0, i1, a } = frameAt(g.motion.motion.times, g.t)
  const bones = avatar.bones as Partial<Record<string, THREE.Object3D>>
  for (const [name, arr] of Object.entries(g.motion.motion.rotations)) {
    const b = bones[name]
    if (!b || !arr) continue
    THREE.Quaternion.slerpFlat(flat, 0, arr as unknown as number[], i0 * 4, arr as unknown as number[], i1 * 4, a)
    target.fromArray(flat)
    if (k < 1) b.quaternion.copy(g.from.get(b) ?? b.quaternion).slerp(target, k)
    else b.quaternion.slerp(target, back)
    st.touched.add(b)
  }
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const out = new Map<string, unknown>([
    ['object', obj ?? null], ['time', 0], ['duration', 0], ['done', 0], ['playing', false],
    ['clipName', ''], ['clips', []], ['status', ''], ['gesturing', false],
  ])
  if (!obj) return out
  const handle = avatarOf(obj)
  if (!handle) {
    out.set('_error', 'Wire an Avatar into Avatar (for a plain 3D model\'s own animations, use Clip Player)')
    return out
  }

  let st = motionStates.get(ctx.nodeId)
  if (!st) {
    st = { avatar: null, key: '', gen: 0, loading: false, error: '', motions: [], current: null, t: 0, playing: false, started: false, fade: null, gesture: null, touched: new Set(), hipsRest: null, hipHeight: 1 }
    motionStates.set(ctx.nodeId, st)
  }
  const avatar = handle.avatar
  if (st.avatar !== avatar) {
    restore(st)
    st.avatar = avatar
    const hips = avatar.bones.hips
    st.hipsRest = hips ? hips.position.clone() : null
    if (hips) {
      avatar.root.updateWorldMatrix(true, true)
      st.hipHeight = Math.max(0.1, avatar.root.worldToLocal(hips.getWorldPosition(v)).y)
    }
    st.current = null
    st.started = false
    st.gesture = null
  }

  const url = ctx.str('url', '').trim()
  const asset = ctx.controls.get('file')
  const assetId = typeof asset === 'string' ? asset : ''
  const key = url ? `url:${url}` : assetId ? `asset:${assetId}` : handle.source ? `own:${handle.source.url}` : ''
  if (key !== st.key) {
    st.key = key
    st.gen++
    st.motions = []
    st.current = null
    st.gesture = null
    st.error = ''
    st.started = false
    if (key) void load(st, key, url, assetId, handle.source)
  }

  const speed = ctx.num('speed', 1)
  const m = pickMotion(st.motions, ctx.inputs.get('clip') ?? ctx.controls.get('clip'))
  if (m !== st.current) {
    if (st.current && m) { // from whatever pose shows, playing or held at an end
      const from = new Map<THREE.Object3D, THREE.Quaternion>()
      for (const b of st.touched) from.set(b, b.quaternion.clone())
      st.fade = { from, t: 0, length: Math.max(0, ctx.num('fade', 0.3)) }
    }
    st.current = m
    st.started = false // a new clip is a new start: Play on start plays it, else it waits for Play
    if (!ctx.bool('autoPlay', true)) st.playing = false
    if (m) st.t = speed < 0 ? m.motion.times[0] + m.duration : m.motion.times[0]
  }

  let done = false
  if (m) {
    const start = m.motion.times[0] ?? 0
    if (ctx.trig('play') || (!st.started && ctx.bool('autoPlay', true))) {
      st.t = speed < 0 ? start + m.duration : start
      st.playing = true
    }
    st.started = true
    if (ctx.trig('stop')) st.playing = false
    const dt = Math.min(0.1, Math.max(0, ctx.deltaTime))
    if (st.playing) {
      const r = step(st.t, dt * speed, start, m.duration, ctx.bool('loop', true))
      st.t = r.t
      if (r.ended) {
        st.playing = false
        done = true
      }
    }
    if (ctx.trig('playGesture')) {
      const wired = ctx.inputs.get('gesture')
      const which = typeof wired === 'number' || (typeof wired === 'string' && wired.trim()) ? wired : ctx.controls.get('gesture')
      const g = findMotion(st.motions, which)
      if (g) {
        const from = new Map<THREE.Object3D, THREE.Quaternion>()
        for (const b of st.touched) from.set(b, b.quaternion.clone())
        // From the pose showing, so one gesture over another starts where the last one was.
        const fade = Math.min(Math.max(0, ctx.num('fade', 0.3)), g.duration / 3)
        st.gesture = { motion: g, t: g.motion.times[0] ?? 0, from, fade }
      }
    }
    if (st.fade) {
      st.fade.t += dt
      if (st.fade.t >= st.fade.length) st.fade = null
    }
    pose(st, avatar, m, ctx.bool('travel', false))
    if (st.gesture) {
      const g = st.gesture
      if (g.t >= (g.motion.motion.times[0] ?? 0) + g.motion.duration) st.gesture = null
      else {
        poseGesture(avatar, st, g)
        g.t += dt * (Math.abs(speed) || 1)
      }
    }
    out.set('time', st.t - start)
    out.set('duration', m.duration)
    out.set('clipName', m.name)
  }

  out.set('done', done ? TRIGGER : 0)
  out.set('playing', st.playing)
  out.set('gesturing', st.gesture !== null)
  out.set('clips', st.motions.map((x) => x.name))
  const status = st.loading
    ? 'Loading…'
    : st.error
      ? `Couldn't play it: ${st.error}`
      : !key
        ? 'Choose a motion file or give a URL'
        : m
          ? `${m.name} (${m.duration.toFixed(1)} s)${st.motions.length > 1 ? `, ${st.motions.length} clips` : ''}`
          : ''
  out.set('status', status)
  if (st.error) out.set('_error', status)
  return out
}

export default defineNode({ ...declaration, executor })
