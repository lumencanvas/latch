import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { readPositions } from './instances-3d'
import declaration from '@/registry/3d/collide-3d/node'

interface CollideState { touching: boolean; lastHit: number; hits: number }
const collideState = defineNodeState<CollideState>({ label: 'collide-3d' })

/** Nearest target and whether the player overlaps it. Pure (tested). */
export function nearestContact(px: number, py: number, pz: number, targets: { x: number; y: number; z: number; s?: number }[], radius: number, targetSize: number) {
  let best = Infinity
  let idx = -1
  let touching = false
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]
    const reach = radius + (targetSize * (t.s ?? 1)) / 2
    const gap = Math.hypot(t.x - px, t.y - py, t.z - pz) - reach
    if (gap < best) { best = gap; idx = i }
    if (gap <= 0) touching = true
  }
  return { gap: Math.max(0, best), idx, touching }
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const st = collideState.getOrCreate(ctx.nodeId, () => ({ touching: false, lastHit: -1e9, hits: 0 }))
  const targets = readPositions(ctx.inputs.get('positions')) ?? []
  const r = nearestContact(ctx.num('x', 0), ctx.num('y', 0), ctx.num('z', 0), targets, ctx.num('radius', 0.5), ctx.num('targetSize', 0.8))
  const now = performance.now() / 1000
  let hit = 0
  if (r.touching && !st.touching && now - st.lastHit >= ctx.num('cooldown', 0.8)) {
    hit = 1
    st.lastHit = now
    st.hits++
  }
  st.touching = r.touching
  const cd = Math.max(0.05, ctx.num('cooldown', 0.8))
  const impact = Math.max(0, 1 - (now - st.lastHit) / cd)
  return new Map<string, unknown>([
    ['hit', hit], ['touching', r.touching], ['impact', impact], ['hits', st.hits],
    ['nearest', Number.isFinite(r.gap) ? r.gap : 999], ['nearestIndex', r.idx],
  ])
}

export default defineNode({ ...declaration, executor })
