/** Saving every changed flow because someone asked to (the header's Save), and saying how it went. */
import { usePersistence, useSaveStatus } from '@/composables/usePersistence'
import { useUIStore } from '@/stores/ui'

export function useSaveAll() {
  const ui = useUIStore()
  const { saveChangedFlows } = usePersistence()
  const { saveError, saveFailures } = useSaveStatus()

  async function saveAll(): Promise<void> {
    const failedBefore = saveFailures.value > 0
    if (await saveChangedFlows()) {
      ui.notify('All flows saved in this browser. Use Export to make a file you can share.', 'success')
    } else if (failedBefore) {
      // The first failure of a run says so itself.
      ui.notify(`Still couldn't save your changes: ${saveError.value}`, 'error')
    }
  }

  return { saveAll }
}
