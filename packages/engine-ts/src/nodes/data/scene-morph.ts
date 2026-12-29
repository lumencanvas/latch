import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { clearOverride, setOverride } from '@/engine/overrides'
import { findScene, safeSceneValues, writeSceneValues } from '@/services/scenes'
import { morphScenes } from '@/utils/presets'
import declaration from '@/registry/data/scene-morph/node'

interface MorphState {
  /** What was applied last, to skip unchanged frames. */
  key: string
  /** The controls this node is overriding, so it can let go of exactly those. */
  keys: Map<string, Set<string>>
}

function release(s: MorphState): void {
  for (const [nodeId, ids] of s.keys) for (const id of ids) clearOverride(nodeId, id)
  s.keys.clear()
  s.key = ''
}

/** Per node; on Stop or delete its overrides go, and the controls show their saved values again. */
export const sceneMorphState = defineNodeState<MorphState>({ label: 'scene-morph', dispose: release })

const executor = (ctx: ExecutionContext) => {
  const s = sceneMorphState.getOrCreate(ctx.nodeId, () => ({ key: '', keys: new Map() }))
  const a = findScene(ctx.inputs.get('a') ?? ctx.str('a', '0'))
  const b = findScene(ctx.inputs.get('b') ?? ctx.str('b', '1'))
  const amount = Math.min(1, Math.max(0, ctx.num('amount', 0)))
  if (!a || !b) {
    release(s)
    return new Map<string, unknown>([['scene', ''], ['status', 'pick two saved scenes (Control Panel → Save scene)']])
  }
  if (ctx.trig('recall')) {
    release(s)
    writeSceneValues(a.values)
  }
  const key = `${a.id}|${b.id}|${amount}`
  if (key !== s.key) {
    s.key = key
    for (const [nodeId, row] of Object.entries(safeSceneValues(morphScenes(a, b, amount)))) {
      let ids = s.keys.get(nodeId)
      if (!ids) s.keys.set(nodeId, (ids = new Set()))
      for (const [id, value] of Object.entries(row)) {
        setOverride(nodeId, id, value)
        ids.add(id)
      }
    }
  }
  return new Map<string, unknown>([
    ['scene', amount < 0.5 ? a.name : b.name],
    ['status', `${a.name} → ${b.name} at ${Math.round(amount * 100)}%`],
  ])
}

export default defineNode({ ...declaration, executor })
