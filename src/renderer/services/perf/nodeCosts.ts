/**
 * The Performance view (plan P1): what each node costs per frame. The engine already times every
 * node's executor (`runtime.nodeMetrics[].executionTime`, ms, the synchronous part: deferred work in
 * workers isn't counted). This smooths those times so the list doesn't jitter, ranks them, and says
 * how much of the frame budget (1000 / target FPS) they take.
 */

export interface NodeCost {
  nodeId: string
  label: string
  /** Smoothed milliseconds per frame. */
  ms: number
  /** Share of the frame budget, 0–1 (can pass 1). */
  share: number
}

export interface CostReport {
  rows: NodeCost[]
  /** Smoothed total of every node, ms. */
  totalMs: number
  budgetMs: number
}

/** How much a new reading moves the smoothed value (an exponential moving average). */
export const SMOOTHING = 0.3

/**
 * One update of the report. `ema` carries the smoothed times between calls (pass the same map back);
 * nodes no longer measured fall out of it.
 */
export function costReport(
  times: Iterable<[string, number]>,
  labelOf: (nodeId: string) => string,
  targetFps: number,
  ema: Map<string, number>,
  limit = 8,
): CostReport {
  const seen = new Set<string>()
  for (const [id, raw] of times) {
    const t = Number.isFinite(raw) && raw > 0 ? raw : 0
    const prev = ema.get(id)
    ema.set(id, prev === undefined ? t : prev + (t - prev) * SMOOTHING)
    seen.add(id)
  }
  for (const id of [...ema.keys()]) if (!seen.has(id)) ema.delete(id)
  const budgetMs = 1000 / Math.max(1, targetFps)
  let totalMs = 0
  for (const v of ema.values()) totalMs += v
  const rows = [...ema.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([nodeId, ms]) => ({ nodeId, label: labelOf(nodeId), ms, share: ms / budgetMs }))
  return { rows, totalMs, budgetMs }
}

/** "0.42 ms", "12 ms": two significant figures below 10. */
export function formatMs(ms: number): string {
  return ms >= 10 ? `${Math.round(ms)} ms` : `${ms.toFixed(ms >= 1 ? 1 : 2)} ms`
}
