import { defineNodeState } from '@/engine/nodeState'
import { DEFAULT_DEVICE, type OpenDevices } from '@/services/openDevices'

/** A refused device is asked for again after this: the prompt came up on every frame (~60×/s). */
const RETRY_MS = 3000

/**
 * Nodes on one device share it, and the last to let go of it (Stop, delete, switched off, another
 * device picked) closes it. `label` names the state for diagnostics.
 */
export function shareDevices<T>(label: string, devices: Pick<OpenDevices<T>, 'get' | 'open' | 'close'>) {
  const users = new Map<string, Set<string>>()
  const refusedAt = new Map<string, number>()

  /** The device each node uses. */
  const uses = defineNodeState<string>({
    label,
    dispose: (device, nodeId) => {
      const others = users.get(device)
      others?.delete(nodeId)
      if (others?.size) return
      users.delete(device)
      // Play asks again at once.
      refusedAt.delete(device)
      devices.close(device)
    },
  })

  return {
    /** The device `nodeId` picked, opened if it isn't; null when it was refused, or was a moment ago. */
    async use(nodeId: string, picked: unknown): Promise<T | null> {
      const device = String(picked || DEFAULT_DEVICE)
      if (uses.get(nodeId) !== device) {
        uses.delete(nodeId)
        uses.set(nodeId, device)
        users.set(device, (users.get(device) ?? new Set()).add(nodeId))
      }
      const open = devices.get(device)
      if (open) return open
      if (Date.now() - (refusedAt.get(device) ?? -Infinity) < RETRY_MS) return null
      try {
        return await devices.open(device)
      } catch {
        // Stop may have come while the person was being asked.
        if (users.has(device)) refusedAt.set(device, Date.now())
        return null
      }
    },
    release: (nodeId: string): void => uses.delete(nodeId),
  }
}
