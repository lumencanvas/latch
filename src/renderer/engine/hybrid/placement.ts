/**
 * Mix and match: node types to run in TypeScript although the Rust core has them too. Kept on
 * this machine, not in the flow: both give the same outputs, so it's a choice for whoever is
 * comparing them, or changing one, and not part of what the flow is.
 */
import { shallowRef } from 'vue'

const KEPT = 'latch.tsNodes'

function kept(): ReadonlySet<string> {
  try {
    const list: unknown = JSON.parse(globalThis.localStorage?.getItem(KEPT) ?? '[]')
    return new Set(Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string') : [])
  } catch {
    return new Set()
  }
}

/** The types chosen to run in TypeScript. A new set on each change; the engine takes it at Play. */
export const typesInTypeScript = shallowRef<ReadonlySet<string>>(kept())

export function runInTypeScript(type: string, yes: boolean): void {
  const next = new Set(typesInTypeScript.value)
  if (yes) next.add(type)
  else next.delete(type)
  typesInTypeScript.value = next
  try {
    globalThis.localStorage?.setItem(KEPT, JSON.stringify([...next]))
  } catch {
    // Kept for this page only.
  }
}
