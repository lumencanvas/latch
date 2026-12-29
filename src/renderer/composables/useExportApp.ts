import { connectionsOf } from '@/composables/usePersistence'
import { kokoroAgreedNatively } from '@/services/ai/kokoro'
import { flowForApp } from '@/services/security/exportSecrets'
import { useConnectionsStore } from '@/stores/connections'
import { useFlowsStore } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import type { AppChoice, AppPlan, AppSystem } from '@/services/exportApp'

type Api = NonNullable<NonNullable<Window['electronAPI']>['player']>
/** How the app shows its Main Output. */
export type AppWindow = Parameters<Api['exportApp']>[1]

/**
 * Why a flow can't be an app here: it has no Main Output to show (nobody could close it), this copy of the
 * desktop app came without the native player an app is a copy of, or a browser can't reach that player.
 */
export type NoApp = 'output' | 'player' | 'unreachable'
/** Whether a flow can be an app; in a browser, also which systems it can be one for. */
export interface AppOffer {
  blocked?: NoApp
  plan?: AppPlan
}
export async function offerApp(flowId: string): Promise<AppOffer> {
  if (!useFlowsStore().getFlowById(flowId)?.nodes.some((n) => n.data?.nodeType === 'main-output')) return { blocked: 'output' }
  const player = window.electronAPI?.player
  if (player) return (await player.get()).available ? {} : { blocked: 'player' }
  try {
    return { plan: await (await import('@/services/exportApp')).planApp(flowId) }
  } catch (e) {
    console.warn('[Export App]', e)
    return { blocked: 'unreachable' }
  }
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

const NOT_NOTARIZED = 'Open it once, then allow it in System Settings → Privacy & Security → Open Anyway.'
const FIRST_OPENING: Record<AppSystem, string> = {
  'mac-arm64': NOT_NOTARIZED,
  'mac-x64': NOT_NOTARIZED,
  win: 'Unzip it, then open the program in the folder. If SmartScreen asks: More info → Run anyway.',
  linux: 'Unzip it, then open the program in the folder.',
}

/** The same in a browser, for the system picked: saved as a download. `said` hears how much of the player has arrived (0 to 1). */
export async function exportAppHere(flowId: string, window: AppWindow, { system, notarized }: AppChoice, said: (part: number) => void): Promise<boolean> {
  const flow = useFlowsStore().getFlowById(flowId)
  if (!flow) return false
  const ui = useUIStore()
  const show = await flowForApp(flowId, await connectionsOf(flowId), useConnectionsStore().getType)
  if (!show) return false
  try {
    const { saveApp } = await import('@/services/exportApp')
    const file = await saveApp({ ...show, name: flow.name, window, system }, said)
    const opening = notarized ? 'Unzip it and open the app. It asks before it plays the first time.' : FIRST_OPENING[system]
    ui.notify(`Exported ${file}. ${opening}`, 'success', 20000)
    return true
  } catch (e) {
    ui.notify(`Export App: ${e instanceof Error ? e.message : String(e)}.`, 'error', 0)
    return false
  }
}
