/** Which of the player's libraries a flow needs, by the list `latch export` goes by too. */
import needs from '../../../../native/export/libraries.json'
import type { AppSystem } from './parts'

export interface AppNode {
  type: string
  controls?: Record<string, unknown>
}

const { nodes, families, engines, offMac } = needs as {
  nodes: Record<string, string[]>
  families: Record<string, string[]>
  engines: Record<string, Record<string, string[]>>
  offMac: Record<string, string[]>
}

export function librariesOf({ type, controls }: AppNode, system: AppSystem): string[] {
  const family = Object.keys(families).find((start) => type.startsWith(start))
  return [
    ...(nodes[type] ?? []),
    ...(engines[type]?.[String(controls?.engine)] ?? []),
    ...(family ? families[family] : []),
    ...(system.startsWith('mac') ? [] : (offMac[type] ?? [])),
  ]
}
