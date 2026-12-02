/** A Subflow Input's Default (typed as text) as its port's type; '' = no default. A leaf module: the flows store reads it too. */
export function subflowDefault(raw: unknown, portType: string): unknown {
  if (raw === undefined || raw === null || raw === '') return undefined
  if (portType === 'number') {
    const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
    return Number.isFinite(n) ? n : undefined
  }
  if (portType === 'boolean') return raw === true || String(raw).trim().toLowerCase() === 'true'
  if (portType === 'trigger') return undefined
  return raw
}
