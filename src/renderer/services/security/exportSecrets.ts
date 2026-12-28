/**
 * Your own Copy flow / Export (roadmap decisions 18 and 28): a flow whose nodes hold secrets
 * (passwords, tokens, API keys, credentials typed into text) asks before they go into a file or the
 * clipboard, lists them, and leaves out every one the person doesn't tick. A flow without secrets
 * exports at once. The prompt is a modal that registers itself (ExportSecretsModal), like the import
 * trust prompt; without it, secrets are left out.
 */
import { useFlowsStore, type ExportOptions } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { leaveOutConnectionSecrets, listConnectionSecrets, type ConnectionTypeOf } from '@/services/connections/exportSecrets'
import { deviceNames } from '@/services/deviceNames'
import type { BaseConnectionConfig } from '@/services/connections/types'
import type { DocSecret } from '@/utils/secretControls'

/** The answer: Cancel, or the keys of the listed values to include (none: all left out). */
export type SecretsChoice = 'cancel' | { keep: ReadonlySet<string> }
export interface SecretsAsk {
  flowName: string
  /** The values holding secrets, in flow order. */
  items: DocSecret[]
  action: 'export' | 'copy' | 'export-all'
}

const leaveAllOut = async (): Promise<SecretsChoice> => ({ keep: new Set() })
let asker: (a: SecretsAsk) => Promise<SecretsChoice> = leaveAllOut
export function setSecretsAsker(fn: (a: SecretsAsk) => Promise<SecretsChoice>): void {
  asker = fn
}
export function resetSecretsAsker(): void {
  asker = leaveAllOut
}

interface Chosen { secrets: ExportOptions['secrets']; keep: ReadonlySet<string>; kept: number; total: number }

/** Asks about a flow's secrets (every flow's, with none named), and about `more` that go with it. */
async function choose(flowId: string | null, action: SecretsAsk['action'], more: DocSecret[] = []): Promise<Chosen | null> {
  const flows = useFlowsStore()
  const items = [...flows.secretsInExport(flowId), ...more]
  if (!items.length) return { secrets: 'keep', keep: new Set(), kept: 0, total: 0 }
  const flowName = flowId ? (flows.getFlowById(flowId)?.name ?? 'This flow') : 'Your flows'
  const choice = await asker({ flowName, items, action })
  if (choice === 'cancel') return null
  // Only what was listed and ticked: a secret added since the list was made is left out.
  const keep = new Set(items.map((i) => i.key).filter((k) => choice.keep.has(k)))
  return { secrets: keep.size ? { keep } : 'remove', keep, kept: keep.size, total: items.length }
}

/** Download a flow as a file, asking about its secrets first. */
export async function exportFlowFile(flowId: string): Promise<void> {
  const c = await choose(flowId, 'export')
  if (c) useFlowsStore().exportFlowFile(flowId, { secrets: c.secrets })
}

/** Download every flow (a backup of the library), asking about secrets first. */
export async function exportAllFlows(): Promise<void> {
  const c = await choose(null, 'export-all')
  if (c) useFlowsStore().exportAllFlows({ secrets: c.secrets })
}

/**
 * A flow and those of `connections` it uses, for an app of its own (Export App), asking about the
 * secrets of both first. Null when the person cancels.
 */
export async function flowForApp(
  flowId: string,
  connections: readonly BaseConnectionConfig[],
  typeOf: ConnectionTypeOf,
): Promise<{ flow: string; connections: BaseConnectionConfig[] } | null> {
  const flows = useFlowsStore()
  const text = flows.exportFlow(flowId)
  // A node names its connection by id.
  const used = connections.filter((c) => text.includes(JSON.stringify(c.id)))
  const c = await choose(flowId, 'export', listConnectionSecrets(used, typeOf, flows.getFlowById(flowId)?.name ?? ''))
  return c && {
    flow: flows.exportFlow(flowId, { secrets: c.secrets, deviceNames: await deviceNames() }),
    connections: leaveOutConnectionSecrets(used, typeOf, c.keep),
  }
}

const PASTE_HINT = 'Paste it into LATCH (⌘V / Ctrl+V)'

/** Copy a flow to the clipboard, asking about its secrets first. */
export async function copyFlow(flowId: string): Promise<boolean> {
  const c = await choose(flowId, 'copy')
  if (!c) return false
  try {
    await navigator.clipboard.writeText(useFlowsStore().exportFlow(flowId, { secrets: c.secrets }))
    const note = !c.total
      ? `Flow copied. ${PASTE_HINT}.`
      : !c.kept
        ? `Flow copied, without its secrets. ${PASTE_HINT} or share the text.`
        : c.kept === c.total
          ? `Flow copied, secrets included. ${PASTE_HINT}.`
          : `Flow copied with ${c.kept} of its ${c.total} secrets. ${PASTE_HINT}.`
    useUIStore().notify(note, 'success')
    return true
  } catch {
    useUIStore().notify('Could not copy to the clipboard. Use Export flow file instead.', 'error')
    return false
  }
}
