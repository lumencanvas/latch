import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import {
  canSaveInPlace,
  latestSave,
  preloadFileAccess,
  rememberSave,
  saveTarget,
  saveTo,
  toBlob,
  type SaveFormat,
} from '@/services/files/fileAccess'
import declaration from '@/registry/outputs/file-save/node'

interface SaveState {
  busy: boolean
  again: boolean
  done: boolean
  error: string | null
}

/** Per node: a write in progress, and whether one finished since the last frame. */
export const fileSaveState = defineNodeState<SaveState>({ label: 'file-save' })

const formatOf = (ctx: ExecutionContext): SaveFormat => {
  const f = ctx.str('format', 'auto')
  return f === 'text' || f === 'json' ? f : 'auto'
}

const executor = (ctx: ExecutionContext) => {
  const s = fileSaveState.getOrCreate(ctx.nodeId, () => ({ busy: false, again: false, done: false, error: null }))
  preloadFileAccess()
  const nodeId = ctx.nodeId
  const fileName = ctx.str('fileName', 'latch-data.json').trim() || 'latch-data.json'
  rememberSave(nodeId, ctx.inputs.get('data'), fileName, formatOf(ctx))
  // Reads Data and the name when the write happens: a Save queued during a write saves the latest.
  const write = () => {
    const cur = latestSave(nodeId)
    s.busy = true
    saveTo(nodeId, toBlob(cur?.data, cur?.format ?? 'auto'), cur?.fileName ?? fileName).then(
      () => {
        s.done = true
        s.error = null
      },
      (e) => { s.error = String((e as Error)?.message ?? e) },
    ).finally(() => {
      s.busy = false
      if (s.again) {
        s.again = false
        write()
      }
    })
  }
  if (ctx.trig('save')) {
    if (s.busy) s.again = true // save once more when this write finishes
    else write()
  }
  const saved = s.done
  s.done = false
  const target = saveTarget(ctx.nodeId)
  return new Map<string, unknown>([
    ['done', saved ? TRIGGER : 0],
    ['file', target ? target.name : canSaveInPlace() ? 'choose a file' : `${fileName} (downloads)`],
    ['error', s.error ?? ''],
  ])
}

export default defineNode({ ...declaration, executor })
