import { defineNode } from '@/engine/defineNode'
import { isPlainData, safeStringify } from '../../shared/data/valueHelpers'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import declaration from '@/registry/data/array-unique/node'

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const array = ctx.inputs.get('array')

  if (!Array.isArray(array)) {
    return new Map<string, unknown>([['result', []]])
  }

  // Primitives dedupe by SameValueZero (keeps 1 and '1', null and 'null' distinct; NaN
  // dedupes). Plain objects/arrays dedupe by JSON content in their OWN key space, so an
  // object never collides with a string that happens to equal its JSON. Non-serializable
  // values (cycles, textures) fall back to identity.
  const seenPrim = new Set<unknown>()
  const seenJson = new Set<string>()
  const result = array.filter((item) => {
    if (item !== null && typeof item === 'object') {
      const key = isPlainData(item) ? safeStringify(item) : undefined
      if (key === undefined) {
        if (seenPrim.has(item)) return false
        seenPrim.add(item)
        return true
      }
      if (seenJson.has(key)) return false
      seenJson.add(key)
      return true
    }
    if (seenPrim.has(item)) return false
    seenPrim.add(item)
    return true
  })

  return new Map<string, unknown>([['result', result]])
}

export default defineNode({ ...declaration, executor })
