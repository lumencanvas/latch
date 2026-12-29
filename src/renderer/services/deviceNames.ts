/**
 * Cameras and microphones by the names their system gives them. A flow saves the one picked as the
 * browser's id for it, which is made for this app on this computer and means nothing outside it: a
 * show for the native player names them instead (`exportFlow`'s `deviceNames`).
 */
import type { GetDef } from '@/services/flowDoc'
import type { LatchFlowDoc } from '@/services/fileFormat'

/** Each device's name by its id. Only what the browser tells: it gives no names before a device was allowed. */
export async function deviceNames(): Promise<ReadonlyMap<string, string>> {
  const devices = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? []
  return new Map(
    devices
      // 'default' is a choice of its own: whichever the system uses.
      .filter((d) => d.label && d.deviceId && d.deviceId !== 'default')
      .map((d) => [d.deviceId, d.label.replace(/^Communications - /, '')]),
  )
}

/** The devices picked in export documents (copies, not the flow) written by name, where it's known. */
export function nameDevices(docs: LatchFlowDoc[], getDef: GetDef, names: ReadonlyMap<string, string>): void {
  for (const node of docs.flatMap((d) => d.flow.nodes)) {
    for (const control of getDef(node.type)?.controls ?? []) {
      if (!control.props?.deviceType || !node.controls) continue
      const name = names.get(String(node.controls[control.id]))
      if (name) node.controls[control.id] = name
    }
  }
}
