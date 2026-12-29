import { connectionsOf } from '@/composables/usePersistence'
import { kokoroAgreedNatively } from '@/services/ai/kokoro'
import { flowForApp } from '@/services/security/exportSecrets'
import { useConnectionsStore } from '@/stores/connections'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'

type Api = NonNullable<NonNullable<Window['electronAPI']>['player']>
/** How the app shows its Main Output. */
export type AppWindow = Parameters<Api['exportApp']>[1]

/**
 * Why a flow can't be an app here: a browser can't make one, this copy came without the native player
 * an app is a copy of, or the flow has no Main Output to show (nobody could close it).
 */
export type NoApp = 'browser' | 'player' | 'output'
export async function whyNoApp(flowId: string): Promise<NoApp | null> {
  const player = window.electronAPI?.player
  if (!player) return 'browser'
  if (!(await player.get()).available) return 'player'
  return useFlowsStore().getFlowById(flowId)?.nodes.some((n) => n.data?.nodeType === 'main-output') ? null : 'output'
}

/**
 * Export App (desktop): a flow as a program of its own (main: `src/main/exportApp.ts`), asking first
 * which of its secrets go along. Resolves to whether it was made.
 */
export async function exportApp(flowId: string, window: AppWindow): Promise<boolean> {
  const api: Api | undefined = globalThis.window.electronAPI?.player
  const flow = useFlowsStore().getFlowById(flowId)
  if (!api || !flow) return false
  const ui = useUIStore()
  const show = await flowForApp(flowId, await connectionsOf(flowId), useConnectionsStore().getType)
  if (!show) return false
  const request = { flowId, name: flow.name, flow: show.flow, connections: JSON.stringify(show.connections), kokoro: kokoroAgreedNatively() }
  const made = await api.exportApp(request, window)
  if (made.error) ui.notify(`Export App: ${made.error}`, 'error', 0)
  else if (made.path) ui.notify(`Exported ${made.path}`, 'success', 8000)
  return !!made.path
}
