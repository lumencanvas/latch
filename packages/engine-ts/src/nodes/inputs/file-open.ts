import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { openedFile, preloadFileAccess, reloadFile } from '@/services/files/fileAccess'
import declaration from '@/registry/inputs/file-open/node'

/** Per node: the file version last announced (Loaded fires once per load). The file itself stays open across Stop. */
export const fileOpenState = defineNodeState<{ version: number; reloading: boolean }>({ label: 'file-open' })

const executor = (ctx: ExecutionContext) => {
  const s = fileOpenState.getOrCreate(ctx.nodeId, () => ({ version: 0, reloading: false }))
  preloadFileAccess()
  if (ctx.trig('reload') && !s.reloading) {
    s.reloading = true
    void reloadFile(ctx.nodeId).finally(() => { s.reloading = false })
  }
  const f = openedFile(ctx.nodeId)
  const fresh = !!f && f.version !== s.version
  if (f) s.version = f.version
  return new Map<string, unknown>([
    ['text', f?.text ?? ''],
    ['json', f?.json ?? null],
    ['bytes', f?.bytes ?? null],
    ['url', f?.url ?? ''],
    ['name', f?.name ?? ''],
    ['size', f?.size ?? 0],
    ['loaded', fresh ? TRIGGER : 0],
    ['error', f?.error ?? ''],
  ])
}

export default defineNode({ ...declaration, executor })
