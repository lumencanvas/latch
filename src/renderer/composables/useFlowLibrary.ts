import { useFlowsStore, type ImportReport } from '@/stores/flows'
import { useUIStore } from '@/stores/ui'
import { useRuntimeStore } from '@/stores/runtime'
import { getExecutionEngine } from '@/services/engine'
import { useControlPanelStore } from '@/stores/controlPanel'
import { usePersistence } from '@/composables/usePersistence'
import * as fileFormat from '@/services/fileFormat'
import { copyFlow, exportAllFlows, exportFlowFile } from '@/services/security/exportSecrets'

/** True when text is a LATCH flow or project file (what Copy flow JSON and Export flow file produce). */
export function looksLikeFlowText(text: string): boolean {
  const t = text.trim()
  if (!t.startsWith('{')) return false
  try {
    return fileFormat.looksLikeLatchFile(JSON.parse(t))
  } catch {
    return false
  }
}

/**
 * Flow library actions shared by the Flows sidebar, the tab menu, the header and paste:
 * everything that opens, closes, shares or brings in a flow, persisted as it happens.
 */
export function useFlowLibrary() {
  const flows = useFlowsStore()
  const ui = useUIStore()
  const controlPanel = useControlPanelStore()
  const { saveFlow, saveChangedFlows, deleteFlow: deleteFromDb } = usePersistence()

  /**
   * An imported flow never starts by itself (decision 53): the import can switch the active flow,
   * and switching while playing runs the new one at once, camera, devices and all. So playback
   * stops before anything is imported, and Play runs it.
   */
  let stoppedForImport = false
  function stopForImport(): void {
    stoppedForImport = useRuntimeStore().status !== 'stopped'
    if (stoppedForImport) getExecutionEngine().stop()
  }

  /** After an import: persist, switch to the first new flow, report the outcome. */
  async function finishImport(result: ImportReport): Promise<void> {
    const stopped = stoppedForImport
    stoppedForImport = false
    if (result.success) {
      // Imported flows live only in the store until written (autosave covers just the active flow);
      // the import marks them dirty, so this writes them (and nothing this tab hasn't changed).
      await saveChangedFlows()
      const first = result.flowIds?.[0]
      if (first) flows.setActiveFlow(first)
      const hadIssues = !!(result.unknownNodes || result.droppedEdges || result.warnings?.length)
      ui.notify(stopped ? `${result.message}. Stopped: press Play to run it` : result.message, hadIssues ? 'warning' : 'success')
    } else if (result.message !== 'Import cancelled' && result.message !== 'No file selected') {
      ui.notify(result.message, 'error', 0)
    }
  }

  async function importFile(): Promise<void> {
    await finishImport(await flows.promptImport({ replace: false, beforeImport: stopForImport }))
  }

  /** Open pasted flow JSON as new flow tab(s). Returns false (and does nothing) if it isn't flow JSON. */
  /**
   * Open pasted or supplied flow JSON as new tabs. `untrusted` (text an AI agent wrote) skips the
   * trust prompt and always imports code nodes disabled: only a person clicking Enable code runs them.
   */
  async function importText(text: string, options: { untrusted?: boolean } = {}): Promise<boolean> {
    if (!looksLikeFlowText(text)) return false
    // An agent's import was asked for already (its tool asks the person before every call).
    if (options.untrusted) stopForImport()
    const result = options.untrusted
      ? flows.importFlows(text.trim(), { replace: false, codePolicy: 'disable' })
      : await flows.importFlowsWithTrustPrompt(text.trim(), { replace: false, beforeImport: stopForImport })
    await finishImport(result)
    return result.success
  }

  async function newFlow(): Promise<void> {
    const flow = flows.createFlow('Untitled Flow')
    await saveFlow(flow.id)
  }

  async function openFlow(id: string): Promise<void> {
    const wasClosed = flows.getFlowById(id)?.open === false
    flows.openFlow(id)
    if (wasClosed) await saveFlow(id)
  }

  async function closeFlow(id: string): Promise<void> {
    for (const changed of flows.closeFlow(id)) await saveFlow(changed)
  }

  async function renameFlow(id: string, name: string): Promise<void> {
    const n = name.trim()
    if (!n) return
    flows.renameFlow(id, n)
    await saveFlow(id)
  }

  async function duplicateFlow(id: string): Promise<void> {
    const copy = flows.duplicateFlow(id, (idMap) => controlPanel.cloneControlPanelForNodes(idMap, id))
    if (copy) {
      flows.setActiveFlow(copy.id)
      await saveFlow(copy.id, { connectionsFrom: id })
    }
  }

  async function deleteFlow(id: string): Promise<void> {
    const wasActive = flows.activeFlowId === id
    await deleteFromDb(id)
    flows.deleteFlow(id)
    if (!flows.openFlows.length) {
      await newFlow()
    } else if (wasActive || !flows.openFlows.some((f) => f.id === flows.activeFlowId)) {
      flows.setActiveFlow(flows.openFlows[0].id)
    }
  }

  async function copyFlowJson(id: string): Promise<void> {
    await copyFlow(id) // asks first when the flow holds secrets
  }

  return {
    importFile, importText, newFlow, openFlow, closeFlow, renameFlow, duplicateFlow, deleteFlow, copyFlowJson,
    exportFlow: (id: string) => exportFlowFile(id),
    exportAll: () => exportAllFlows(),
  }
}
