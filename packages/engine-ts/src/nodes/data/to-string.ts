import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/to-string/node'

/** Typed arrays / ArrayBuffers serialize as `{"0":12,…}`; render them as plain arrays. */
function normalizeBytes(v: unknown): unknown {
  if (v instanceof ArrayBuffer) return Array.from(new Uint8Array(v))
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return Array.from(v as unknown as ArrayLike<number>)
  return v
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const value = ctx.inputs.get('value')
  const format = (ctx.controls.get('format') as string) ?? 'default'
  // toFixed throws RangeError outside 0-100 — every frame — so clamp.
  const precision = Math.max(0, Math.min(100, Math.floor(ctx.num('precision', 2))))

  let result: string

  switch (format) {
    case 'json':
      try {
        // JSON.stringify(undefined) is undefined (not a string): fall back to String().
        result = JSON.stringify(normalizeBytes(value), null, 2) ?? String(value)
      } catch {
        result = String(value)
      }
      break
    case 'fixed':
      // Numeric strings format too (a "3.14159" string from an `any` source).
      if (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)))) {
        result = Number(value).toFixed(precision)
      } else {
        result = String(value)
      }
      break
    default:
      if (value === null) {
        result = 'null'
      } else if (value === undefined) {
        result = 'undefined'
      } else if (typeof value === 'object') {
        try {
          result = JSON.stringify(normalizeBytes(value)) ?? String(value)
        } catch {
          result = String(value)
        }
      } else {
        result = String(value)
      }
  }

  return new Map<string, unknown>([['result', result]])
}

export default defineNode({ ...declaration, executor })
