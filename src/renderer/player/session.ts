/**
 * The standalone player's flow (roadmap decision 8′): read what a link carries, say what it can
 * reach, and load it only when the viewer presses Start, through the import trust rules (code nodes
 * off unless the viewer chooses "Trust and run"). Nothing here touches the viewer's library: the
 * flows store is in memory, and storage is scoped to the flow before this module loads.
 */
import { useFlowsStore } from '@/stores/flows'
import { useControlPanelStore } from '@/stores/controlPanel'
import { useNodesStore } from '@/stores/nodes'
import * as fileFormat from '@/services/fileFormat'
import {
  needsTrustPrompt,
  requestImportTrust,
  summarizeFlowTrust,
  type FlowTrustSummary,
} from '@/services/security/flowTrust'

export interface PlayerFlow {
  name: string
  description: string
  /** The flow the link opens (the others are its subflows). */
  mainId: string
  summary: FlowTrustSummary
}

/** What a link's flow is and can do, before anything runs. Throws an Error with a message for people. */
export function readPlayerFlow(json: string): PlayerFlow {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    throw new Error('This link is damaged: part of it may have been cut off when it was copied.')
  }
  if (!fileFormat.looksLikeLatchFile(raw)) throw new Error("This link doesn't hold a LATCH flow.")
  const exported = fileFormat.migrateToExport(raw)
  const docs = exported.exportedFlows
  if (!docs.length) throw new Error("This link doesn't hold a LATCH flow.")
  const main =
    docs.find((d) => d.flow.id === exported.activeFlowId && d.flow.kind !== 'subflow') ??
    docs.find((d) => d.flow.kind !== 'subflow') ??
    docs[0]
  return {
    name: main.flow.name || 'Untitled flow',
    description: main.flow.description ?? '',
    mainId: main.flow.id,
    summary: summarizeFlowTrust(docs, useNodesStore().getDefinition),
  }
}

/**
 * Load the flow to play: asks about code first when it has any (cancel → null). The flows store
 * then holds only the link's flows (the one to play and its subflows), with code nodes off unless
 * trusted, and the Control Panel shows what their author put on it.
 */
export async function loadPlayerFlow(json: string, flow: PlayerFlow): Promise<{ codeRuns: boolean } | null> {
  let codePolicy: 'trust' | 'disable' = 'disable'
  if (needsTrustPrompt(flow.summary)) {
    const decision = await requestImportTrust(flow.summary)
    if (decision === 'cancel') return null
    codePolicy = decision
  }
  const flows = useFlowsStore()
  const report = flows.importFlows(json, { replace: true, codePolicy })
  if (!report.success) throw new Error(report.message)
  const main = flows.flows.find((f) => f.id === flow.mainId) ?? flows.flows.find((f) => !f.isSubflow) ?? flows.flows[0]
  if (!main) throw new Error("This link doesn't hold a LATCH flow.")
  flows.setActiveFlow(main.id)
  flows.syncSubflowInstances()
  // The editor fills the panel from saved flows as it loads them; here, from the link's flows only
  // (never the browser's old panel entries, which belong to the viewer's own flows).
  const controlPanel = useControlPanelStore()
  for (const f of flows.flows) controlPanel.replaceControlPanelForFlow(f)
  return { codeRuns: codePolicy === 'trust' }
}

/** The playing flow's first Main Output, shown large beside its Control Panel. */
export function mainOutputId(): string | null {
  const node = useFlowsStore().activeFlow?.nodes.find((n) => n.data?.nodeType === 'main-output')
  return node?.id ?? null
}
