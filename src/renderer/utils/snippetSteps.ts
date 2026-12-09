/**
 * "Start here" steps that tick themselves off (DEFERRED_WORK_2026-12 "Guided tutorial": the small
 * next step after decision 14's step notes). A step is plain text, or text plus a check that reads
 * the flow and the transport. Checks name the example's own node ids (`sn-2.frequency`); placing
 * the example maps them to the ids the nodes got. A step stays ticked once its check has passed.
 */

/** What makes a step done. */
export type SnippetStepCheck =
  /** The flow is playing. */
  | { play: true }
  /** Any of these controls (`<example node id>.<control id>`) differs from its value when placed. */
  | { changed: string[] }
  /** The flow has a wire the example didn't come with. */
  | { wire: true }

export type SnippetStep = string | { text: string; check: SnippetStepCheck }

export const stepText = (step: SnippetStep): string => (typeof step === 'string' ? step : step.text)
export const stepCheck = (step: SnippetStep): SnippetStepCheck | null => (typeof step === 'string' ? null : step.check)

/** What the steps card keeps about the example it was placed from. */
export interface SnippetStepsTracking {
  /** Example node id → the id it got in the flow. */
  idMap: Record<string, string>
  /** `<flow node id>.<control id>` → the value right after placing. */
  baseline: Record<string, unknown>
  /** The wires the example came with. */
  edgeIds: string[]
}

interface FlowLike {
  nodes: Array<{ id: string; data?: Record<string, unknown> }>
  edges: Array<{ id: string }>
}

/** The control keys a set of steps watches, as `<example id>.<control id>`. */
function watchedControls(steps: SnippetStep[]): string[] {
  const keys: string[] = []
  for (const s of steps) {
    const c = stepCheck(s)
    if (c && 'changed' in c) keys.push(...c.changed)
  }
  return keys
}

function splitKey(key: string): [string, string] {
  const dot = key.indexOf('.')
  return [key.slice(0, dot), key.slice(dot + 1)]
}

/** Snapshot what the checks compare against, straight after the example went in. */
export function trackSnippetSteps(
  steps: SnippetStep[],
  flow: FlowLike,
  idMap: Record<string, string>,
  edgeIds: string[],
): SnippetStepsTracking {
  const baseline: Record<string, unknown> = {}
  for (const key of watchedControls(steps)) {
    const [exampleId, control] = splitKey(key)
    const id = idMap[exampleId]
    const node = id ? flow.nodes.find((n) => n.id === id) : undefined
    if (node) baseline[`${id}.${control}`] = snapshot(node.data?.[control])
  }
  return { idMap: { ...idMap }, baseline, edgeIds: [...edgeIds] }
}

function snapshot(v: unknown): unknown {
  if (v === null || typeof v !== 'object') return v
  try { return JSON.parse(JSON.stringify(v)) } catch { return v }
}

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  try { return JSON.stringify(a) === JSON.stringify(b) } catch { return false }
}

/** Whether a check passes now. */
export function stepCheckMet(
  check: SnippetStepCheck,
  ctx: { running: boolean; flow: FlowLike; tracking: SnippetStepsTracking },
): boolean {
  if ('play' in check) return ctx.running
  if ('wire' in check) {
    const known = new Set(ctx.tracking.edgeIds)
    return ctx.flow.edges.some((e) => !known.has(e.id))
  }
  return check.changed.some((key) => {
    const [exampleId, control] = splitKey(key)
    const id = ctx.tracking.idMap[exampleId]
    const node = id ? ctx.flow.nodes.find((n) => n.id === id) : undefined
    if (!node) return false // deleted: not done by deleting it
    const baseKey = `${id}.${control}`
    return baseKey in ctx.tracking.baseline && !same(node.data?.[control], ctx.tracking.baseline[baseKey])
  })
}
