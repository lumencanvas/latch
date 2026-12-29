import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { nearestContact } from './collide-3d'
import declaration from '@/registry/3d/point-stream-3d/node'

export interface StreamPoint { x: number; y: number; z: number; s: number }

interface StreamState { pts: StreamPoint[]; seed: number; rnd: () => number; last: number; passed: number; key: string; boost: number; lastHit: number; hits: number; touching: boolean }

function rng(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 }
}

const streamState = defineNodeState<StreamState>({ label: 'point-stream-3d' })

interface Cfg { dir: string; spreadX: number; spreadY: number; length: number; end: number; sMin: number; sMax: number }

/** Place a point somewhere along the stream (`along` 0 = far start, 1 = the end). */
function place(p: StreamPoint, c: Cfg, rnd: () => number, along: number) {
  const a = (rnd() * 2 - 1) * (c.spreadX / 2)
  const b = (rnd() * 2 - 1) * (c.spreadY / 2)
  const t = c.end - c.length * (1 - along) // position along the stream axis
  p.s = c.sMin + rnd() * Math.max(0, c.sMax - c.sMin)
  if (c.dir === 'down') { p.x = a; p.z = b; p.y = -t } // falls from +(length-end) down to -end
  else if (c.dir === 'up') { p.x = a; p.z = b; p.y = t }
  else if (c.dir === 'away') { p.x = a; p.y = b; p.z = -t }
  else { p.x = a; p.y = b; p.z = t }
}

/** Progress of a point along its stream axis (grows toward `end`). */
function axisOf(p: StreamPoint, dir: string): number {
  return dir === 'down' ? -p.y : dir === 'up' ? p.y : dir === 'away' ? -p.z : p.z
}
function advance(p: StreamPoint, dir: string, d: number) {
  if (dir === 'down') p.y -= d
  else if (dir === 'up') p.y += d
  else if (dir === 'away') p.z -= d
  else p.z += d
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const c: Cfg = {
    dir: ctx.str('direction', 'toward'),
    spreadX: ctx.num('spreadX', 6),
    spreadY: ctx.num('spreadY', 0),
    length: Math.max(1, ctx.num('length', 60)),
    end: ctx.num('end', 6),
    sMin: ctx.num('sizeMin', 0.6),
    sMax: ctx.num('sizeMax', 1.4),
  }
  const n = Math.max(1, Math.min(3000, Math.round(ctx.num('count', 40))))
  const seed = ctx.num('seed', 7)
  const now = performance.now() / 1000
  const key = `${n}|${seed}|${c.dir}|${c.spreadX}|${c.spreadY}|${c.length}|${c.end}|${c.sMin}|${c.sMax}`
  let st = streamState.get(ctx.nodeId)
  const reset = ctx.trig('reset')
  if (!st || st.key !== key || reset) {
    const rnd = rng(seed)
    const pts: StreamPoint[] = []
    // Spread the first points across the far 85% of the stream so the player gets a moment.
    for (let i = 0; i < n; i++) { const p = { x: 0, y: 0, z: 0, s: 1 }; place(p, c, rnd, rnd() * 0.85); pts.push(p) }
    st = { pts, seed, rnd, last: now, passed: st && !reset ? st.passed : 0, key, boost: st && !reset ? st.boost : 0, lastHit: st?.lastHit ?? -1e9, hits: st && !reset ? st.hits : 0, touching: false }
    streamState.set(ctx.nodeId, st)
  }

  const dt = Math.min(0.1, Math.max(0, now - st.last))
  st.last = now
  const speed = Math.min(ctx.num('maxSpeed', 60), ctx.num('speed', 10) + st.boost)
  let passedNow = 0
  if (!ctx.bool('paused', false) && dt > 0) {
    const d = speed * dt
    for (const p of st.pts) {
      advance(p, c.dir, d)
      if (axisOf(p, c.dir) >= c.end) { place(p, c, st.rnd, 0); passedNow++ }
    }
  }
  st.passed += passedNow
  st.boost += passedNow * Math.max(0, ctx.num('accel', 0))

  // Optional player: contact with any point is a hit (sends that point back, restarts the speed-up)
  let hit = 0
  const cooldown = Math.max(0.05, ctx.num('hitCooldown', 1))
  const px = ctx.inputs.get('playerX'), py = ctx.inputs.get('playerY'), pz = ctx.inputs.get('playerZ')
  if (typeof px === 'number' || typeof py === 'number' || typeof pz === 'number') {
    const r = nearestContact(+(px ?? 0) || 0, +(py ?? 0) || 0, +(pz ?? 0) || 0, st.pts, ctx.num('playerRadius', 0.45), ctx.num('pointSize', 1))
    if (r.touching && !st.touching && now - st.lastHit >= cooldown) {
      hit = 1
      st.lastHit = now
      st.hits++
      st.boost = 0
      if (r.idx >= 0) place(st.pts[r.idx], c, st.rnd, 0)
    }
    st.touching = r.touching
  }
  return new Map<string, unknown>([
    ['currentSpeed', speed],
    ['hit', hit],
    ['impact', Math.max(0, 1 - (now - st.lastHit) / cooldown)],
    ['hits', st.hits],
    ['positions', st.pts.map((p) => ({ ...p }))],
    ['passed', passedNow > 0 ? 1 : 0],
    ['passedCount', st.passed],
  ])
}

export default defineNode({ ...declaration, executor })
