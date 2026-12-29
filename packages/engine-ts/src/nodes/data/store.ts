import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { wiredOrTyped } from '@/engine/wiredOrTyped'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import {
  clearStored,
  readStored,
  reloadStored,
  scopeFor,
  writeStored,
  type StoreScope,
} from '@/services/data/store'
import { itemArrived } from '../../shared/data/sequenceHelpers'
import declaration from '@/registry/data/store/node'

interface StoreState {
  version: number
  id: string
  error: string | null
  last?: unknown
  seen?: boolean
}

/** Per node: the stored version it last saw (Changed fires on a new one). */
export const storeState = defineNodeState<StoreState>({ label: 'store' })

const executor = (ctx: ExecutionContext) => {
  const s = storeState.getOrCreate(ctx.nodeId, () => ({ version: -1, id: '', error: null }))
  // An empty wired name used to write to the default "my-value", shared with every Store left on it.
  const key = wiredOrTyped(ctx, 'key', 'my-value')
  const scope = scopeFor(ctx.nodeId, ctx.str('scope', 'flow') === 'all' ? 'all' : ('flow' as StoreScope))
  if (scope === null) {
    return new Map<string, unknown>([['value', undefined], ['exists', false], ['ready', false], ['changed', 0], ['error', '']])
  }
  const id = `${scope}:${key}`
  if (id !== s.id) {
    s.id = id
    s.version = -1
    s.seen = false
  }
  if (ctx.trig('clear')) clearStored(scope, key)
  if (ctx.trig('get')) reloadStored(scope, key)
  const entry = readStored(scope, key)
  // Set wired: on its trigger. Unwired: whenever Value changes after loading; the value already
  // there when it loads is only the baseline, so an upstream node starting over after a reload
  // (a Counter back at 0) doesn't overwrite what was remembered.
  let wantsWrite = false
  if (ctx.inputs.has('set')) wantsWrite = ctx.trig('set') && ctx.inputs.get('value') !== undefined
  else if (ctx.inputs.has('value') && entry.loaded) {
    const first = !s.seen
    wantsWrite = itemArrived(ctx, s, 'value', 'set') && !first
  }
  if (wantsWrite) s.error = writeStored(scope, key, ctx.inputs.get('value'))
  const changed = entry.loaded && entry.version !== s.version && s.version !== -1
  if (entry.loaded) s.version = entry.version
  return new Map<string, unknown>([
    ['value', entry.value],
    ['exists', entry.exists],
    ['ready', entry.loaded],
    ['changed', changed ? TRIGGER : 0],
    ['error', s.error ?? ''],
  ])
}

export default defineNode({ ...declaration, executor })
