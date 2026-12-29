/**
 * The connection manager, with the built-in protocols (`protocols/<name>/protocol.ts`) registered on
 * first use. Everything else here is imported from its own file.
 */
import { getConnectionManager as getManagerInstance, resetConnectionManager } from './ConnectionManager'
import { colocatedProtocolTypes } from './protocolRegistry'

let initialized = false

export function getConnectionManager() {
  const manager = getManagerInstance()
  if (!initialized) {
    initialized = true
    for (const type of colocatedProtocolTypes) manager.registerType(type)
    console.log(`[Connections] Connection manager initialized with ${colocatedProtocolTypes.length} built-in types`)
  }
  return manager
}

export { resetConnectionManager }
