/**
 * Your own Copy flow / Export (roadmap decision 18): a flow whose nodes hold secrets (passwords,
 * tokens, API keys) asks before they go into a file or the clipboard, and leaves them out unless you
 * say otherwise. A flow without secrets exports at once. The prompt is a modal that registers itself
 * (ExportSecretsModal), like the import trust prompt; without it, secrets are left out.
 */
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'

export type SecretsChoice = 'remove' | 'keep' | 'cancel'
export interface SecretsAsk { flowName: string; count: number; action: 'export' | 'copy' | 'export-all' }

let asker: (a: SecretsAsk) => Promise<SecretsChoice> = async () => 'remove'
export function setSecretsAsker(fn: (a: SecretsAsk) => Promise<SecretsChoice>): void {
  asker = fn
}
export function resetSecretsAsker(): void {
  asker = async () => 'remove'
}

async function choose(flowId: string | null, action: SecretsAsk['action']): Promise<'remove' | 'keep' | null> {
  const flows = useFlowsStore()
  const count = flows.secretsInExport(flowId)
  if (!count) return 'keep'
  const name = flowId ? (flows.getFlowById(flowId)?.name ?? 'This flow') : 'Your flows'
  const choice = await asker({ flowName: name, count, action })
  return choice === 'cancel' ? null : choice
}

/** Download a flow as a file, asking about its secrets first. */
export async function exportFlowFile(flowId: string): Promise<void> {
  const secrets = await choose(flowId, 'export')
  if (secrets) useFlowsStore().exportFlowFile(flowId, { secrets })
}

/** Download every flow (a backup of the library), asking about secrets first. */
export async function exportAllFlows(): Promise<void> {
  const secrets = await choose(null, 'export-all')
  if (secrets) useFlowsStore().exportAllFlows({ secrets })
}

/** Copy a flow to the clipboard, asking about its secrets first. */
export async function copyFlow(flowId: string): Promise<boolean> {
  const secrets = await choose(flowId, 'copy')
  if (!secrets) return false
  try {
    await navigator.clipboard.writeText(useFlowsStore().exportFlow(flowId, { secrets }))
    useUIStore().notify(
      secrets === 'remove' ? 'Flow copied, without its secrets. Paste it into LATCH (⌘V / Ctrl+V) or share the text.' : 'Flow copied, secrets included. Paste it into LATCH (⌘V / Ctrl+V).',
      'success',
    )
    return true
  } catch {
    useUIStore().notify('Could not copy to the clipboard. Use Export Flow instead.', 'error')
    return false
  }
}
