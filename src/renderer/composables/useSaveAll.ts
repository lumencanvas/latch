/** Saving every changed flow because someone asked to: the header's button, and ⌘S / Ctrl+S anywhere. */
import { usePersistence, useSaveStatus } from '@/composables/usePersistence'
import { useUIStore } from '@/stores/ui'
import { isElectron, isMac } from '@/utils/platform'

export function useSaveAll() {
  const ui = useUIStore()
  const { saveChangedFlows } = usePersistence()
  const { saveError, saveFailures } = useSaveStatus()

  async function saveAll(): Promise<void> {
    const failedBefore = saveFailures.value > 0
    if (await saveChangedFlows()) {
      ui.notify(`All flows saved ${isElectron() ? 'on this computer' : 'in this browser'}. Export one to have a file you can share.`, 'success')
    } else if (failedBefore) {
      // The first failure of a run says so itself.
      ui.notify(`Still couldn't save your changes: ${saveError.value}`, 'error')
    }
  }

  /** The browser's own is a box that saves the page. A code editor's saves its code, and takes the key first. */
  function onKeydown(event: KeyboardEvent): void {
    const held = isMac() ? event.metaKey : event.ctrlKey
    if (!held || event.shiftKey || event.altKey || event.key.toLowerCase() !== 's' || event.defaultPrevented || ui.kiosk) return
    event.preventDefault()
    if (!event.repeat) void saveAll()
  }

  return { saveAll, onKeydown }
}
