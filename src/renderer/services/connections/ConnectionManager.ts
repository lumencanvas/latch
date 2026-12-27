/**
 * Connection Manager Service
 *
 * Singleton service that manages all connection types, configurations,
 * and runtime adapters. Provides a unified API for connection management
 * across the application.
 */

import type {
  BaseConnectionConfig,
  ConnectionAdapter,
  ConnectionManagerEvents,
  ConnectionManagerEventHandler,
  ConnectionStatusInfo,
  ConnectionTypeDefinition,
  IConnectionManager,
  Platform,
} from './types'
import { getPlatform } from '@/utils/platform'
import { redactConfig, mergePreservingSecrets } from './redactSecrets'

type EventMap = {
  [K in keyof ConnectionManagerEvents]: Set<ConnectionManagerEventHandler<K>>
}

/**
 * Connection Manager implementation
 */
class ConnectionManagerImpl implements IConnectionManager {
  /** Registered connection type definitions */
  private types = new Map<string, ConnectionTypeDefinition>()

  /**
   * Saved connection configurations, INCLUDING secrets. `#`-private (not TS `private`,
   * which is erased at runtime) so node/community code can't reach the raw configs via
   * `(manager as any).connections`. The public getters + events expose only redacted copies.
   */
  #connections = new Map<string, BaseConnectionConfig>()

  /** Active runtime adapters */
  private adapters = new Map<string, ConnectionAdapter>()

  /** Connection status cache */
  private statusCache = new Map<string, ConnectionStatusInfo>()

  /** Event listeners */
  private listeners: EventMap = {
    'connection-added': new Set(),
    'connection-removed': new Set(),
    'connection-updated': new Set(),
    'status-change': new Set(),
    'type-registered': new Set(),
    'type-unregistered': new Set(),
  }

  /** Unsubscribe functions for adapter status listeners */
  private adapterUnsubscribers = new Map<string, () => void>()

  // =========================================================================
  // Type Registry
  // =========================================================================

  registerType<TConfig extends BaseConnectionConfig>(
    definition: ConnectionTypeDefinition<TConfig>
  ): void {
    if (this.types.has(definition.id)) {
      console.warn(`[ConnectionManager] Type '${definition.id}' already registered, overwriting`)
    }

    this.types.set(definition.id, definition as unknown as ConnectionTypeDefinition)
    this.emit('type-registered', definition as unknown as ConnectionTypeDefinition)
  }

  unregisterType(typeId: string): void {
    if (!this.types.has(typeId)) {
      return
    }

    // Remove all connections of this type
    for (const [connId, config] of this.#connections) {
      if (config.protocol === typeId) {
        this.removeConnection(connId)
      }
    }

    this.types.delete(typeId)
  }

  getType(typeId: string): ConnectionTypeDefinition | undefined {
    return this.types.get(typeId)
  }

  getTypes(): ConnectionTypeDefinition[] {
    return Array.from(this.types.values())
  }

  getTypesForPlatform(platform?: Platform): ConnectionTypeDefinition[] {
    const currentPlatform = platform ?? getPlatform()
    return this.getTypes().filter(t => t.platforms.includes(currentPlatform))
  }

  // =========================================================================
  // Connection Management
  // =========================================================================

  addConnection(config: BaseConnectionConfig): void {
    if (this.#connections.has(config.id)) {
      console.warn(`[ConnectionManager] Connection '${config.id}' already exists, use updateConnection`)
      return
    }

    const typeDef = this.types.get(config.protocol)
    if (!typeDef) {
      console.error(`[ConnectionManager] Unknown protocol '${config.protocol}' for connection '${config.id}'`)
      return
    }

    this.#connections.set(config.id, config)
    this.statusCache.set(config.id, { status: 'disconnected' })
    this.emit('connection-added', redactConfig(config, typeDef))

    // Auto-connect if configured
    if (config.autoConnect) {
      this.connect(config.id).catch(err => {
        console.error(`[ConnectionManager] Auto-connect failed for ${config.id}:`, err)
      })
    }
  }

  removeConnection(connectionId: string): void {
    const config = this.#connections.get(connectionId)
    if (!config) {
      return
    }

    // Disconnect and dispose adapter
    this.disposeAdapter(connectionId)

    this.#connections.delete(connectionId)
    this.emit('connection-removed', connectionId)
  }

  updateConnection(connectionId: string, updates: Partial<BaseConnectionConfig>): void {
    const existing = this.#connections.get(connectionId)
    if (!existing) {
      console.warn(`[ConnectionManager] Connection '${connectionId}' not found`)
      return
    }

    // Can't change protocol
    if (updates.protocol && updates.protocol !== existing.protocol) {
      console.error(`[ConnectionManager] Cannot change protocol of existing connection`)
      return
    }

    // Merge, but a secret field still at the redaction placeholder means "unchanged" — so a
    // UI that round-trips a redacted config can't erase a saved secret (Node-RED's __PWRD__).
    const typeDef = this.types.get(existing.protocol)
    const updated = { ...mergePreservingSecrets(existing, updates, typeDef), id: connectionId }
    this.#connections.set(connectionId, updated)
    this.emit('connection-updated', redactConfig(updated, typeDef))

    // An adapter that can take the edit gets it; then reconnect one that was up, or that failed
    // (perhaps on what was just fixed).
    const adapter = this.adapters.get(connectionId)
    adapter?.reconfigure?.(updated)
    if (adapter && (adapter.status === 'connected' || adapter.status === 'error')) {
      // Reconnect with new config
      this.disconnect(connectionId).then(() => {
        this.connect(connectionId).catch((error) => {
          console.error(`[ConnectionManager] Reconnect failed for ${connectionId}:`, error)
          const errorMsg = error instanceof Error ? error.message : String(error)
          this.statusCache.set(connectionId, { status: 'error', error: errorMsg })
          this.emit('status-change', { connectionId, status: { status: 'error', error: errorMsg } })
        })
      }).catch((error) => {
        console.error(`[ConnectionManager] Disconnect failed during reconnect for ${connectionId}:`, error)
      })
    }
  }

  getConnection(connectionId: string): BaseConnectionConfig | undefined {
    const config = this.#connections.get(connectionId)
    return config ? redactConfig(config, this.types.get(config.protocol)) : undefined
  }

  getConnections(): BaseConnectionConfig[] {
    return Array.from(this.#connections.values()).map((c) => redactConfig(c, this.types.get(c.protocol)))
  }

  getConnectionsByProtocol(protocol: string): BaseConnectionConfig[] {
    return this.getConnections().filter(c => c.protocol === protocol)
  }

  // =========================================================================
  // Adapter Management
  // =========================================================================

  /**
   * The adapter of a connection, made if it's the first to ask. It isn't connected yet unless something
   * has: a node that uses the connection connects it (engine/connection.ts), also when it isn't set to
   * connect as LATCH starts.
   */
  getAdapter(connectionId: string): ConnectionAdapter | undefined {
    const config = this.#connections.get(connectionId)
    if (!config || !this.types.get(config.protocol)?.platforms.includes(getPlatform())) return undefined
    return this.adapterFor(config)
  }

  private adapterFor(config: BaseConnectionConfig): ConnectionAdapter {
    const existing = this.adapters.get(config.id)
    if (existing) return existing
    const adapter = this.types.get(config.protocol)!.createAdapter(config)
    this.adapters.set(config.id, adapter)
    this.adapterUnsubscribers.set(config.id, adapter.onStatusChange((status) => {
      this.statusCache.set(config.id, status)
      this.emit('status-change', { connectionId: config.id, status })
    }))
    return adapter
  }

  async connect(connectionId: string): Promise<void> {
    const config = this.#connections.get(connectionId)
    if (!config) {
      throw new Error(`Connection '${connectionId}' not found`)
    }

    const typeDef = this.types.get(config.protocol)
    if (!typeDef) {
      throw new Error(`Protocol '${config.protocol}' not registered`)
    }

    // Check platform compatibility
    const currentPlatform = getPlatform()
    if (!typeDef.platforms.includes(currentPlatform)) {
      throw new Error(`Protocol '${config.protocol}' not available on ${currentPlatform}`)
    }

    const adapter = this.adapterFor(config)

    // Update status
    this.statusCache.set(connectionId, { status: 'connecting' })
    this.emit('status-change', { connectionId, status: { status: 'connecting' } })

    try {
      await adapter.connect()
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      this.statusCache.set(connectionId, { status: 'error', error: errorMsg })
      this.emit('status-change', { connectionId, status: { status: 'error', error: errorMsg } })
      throw error
    }
  }

  /** Tries settings as they are now, saved or not, and rejects with what's wrong. */
  async test(config: BaseConnectionConfig): Promise<void> {
    await this.trial(config, (adapter) => (adapter.check ? adapter.check() : adapter.connect()))
  }

  /**
   * Does something on settings as they are now, saved or not. An adapter of its own does it and goes
   * away: the connection itself is left as it is.
   */
  async trial<T>(config: BaseConnectionConfig, use: (adapter: ConnectionAdapter) => Promise<T>): Promise<T> {
    const typeDef = this.types.get(config.protocol)
    if (!typeDef) throw new Error(`Protocol '${config.protocol}' not registered`)
    const existing = this.#connections.get(config.id)
    // A password that was saved is only a placeholder in what the editor holds.
    const settings = existing ? mergePreservingSecrets(existing, config, typeDef) : config
    // Its own id: messages waiting for a connection are kept by id, and aren't this one's to send.
    const adapter = typeDef.createAdapter({ ...settings, id: `${config.id}:test`, autoReconnect: false })
    try {
      return await use(adapter)
    } finally {
      adapter.dispose()
    }
  }

  async disconnect(connectionId: string): Promise<void> {
    const adapter = this.adapters.get(connectionId)
    if (!adapter) {
      return
    }

    try {
      await adapter.disconnect()
      this.statusCache.set(connectionId, { status: 'disconnected' })
      this.emit('status-change', { connectionId, status: { status: 'disconnected' } })
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error)
      console.error(`[ConnectionManager] Disconnect error for ${connectionId}:`, error)
      // Don't leave statusCache stuck at 'connected' — reflect the failed attempt so
      // the UI toggle isn't wedged. (Not re-thrown: callers don't expect a rejection.)
      this.statusCache.set(connectionId, { status: 'error', error: errorMsg })
      this.emit('status-change', { connectionId, status: { status: 'error', error: errorMsg } })
    }
  }

  async connectAll(): Promise<void> {
    const promises: Promise<void>[] = []

    for (const config of this.#connections.values()) {
      if (config.autoConnect) {
        promises.push(
          this.connect(config.id).catch(err => {
            console.error(`[ConnectionManager] Failed to connect ${config.id}:`, err)
          })
        )
      }
    }

    await Promise.all(promises)
  }

  async disconnectAll(): Promise<void> {
    const promises: Promise<void>[] = []

    for (const connectionId of this.adapters.keys()) {
      promises.push(this.disconnect(connectionId))
    }

    await Promise.all(promises)
  }

  getStatus(connectionId: string): ConnectionStatusInfo | undefined {
    return this.statusCache.get(connectionId)
  }

  // =========================================================================
  // Events
  // =========================================================================

  on<K extends keyof ConnectionManagerEvents>(
    event: K,
    handler: ConnectionManagerEventHandler<K>
  ): () => void {
    const handlers = this.listeners[event] as Set<ConnectionManagerEventHandler<K>>
    handlers.add(handler)

    return () => {
      handlers.delete(handler)
    }
  }

  private emit<K extends keyof ConnectionManagerEvents>(
    event: K,
    data: ConnectionManagerEvents[K]
  ): void {
    const handlers = this.listeners[event] as Set<ConnectionManagerEventHandler<K>>
    for (const handler of handlers) {
      try {
        handler(data)
      } catch (error) {
        console.error(`[ConnectionManager] Event handler error for '${event}':`, error)
      }
    }
  }

  // =========================================================================
  // Lifecycle
  // =========================================================================

  private disposeAdapter(connectionId: string): void {
    const adapter = this.adapters.get(connectionId)
    if (adapter) {
      // Unsubscribe from status changes
      const unsubscribe = this.adapterUnsubscribers.get(connectionId)
      if (unsubscribe) {
        unsubscribe()
        this.adapterUnsubscribers.delete(connectionId)
      }

      // Dispose adapter
      try {
        adapter.dispose()
      } catch (error) {
        console.error(`[ConnectionManager] Dispose error for ${connectionId}:`, error)
      }

      this.adapters.delete(connectionId)
    }
  }

  dispose(): void {
    // Disconnect and dispose all adapters
    for (const connectionId of this.adapters.keys()) {
      this.disposeAdapter(connectionId)
    }

    // Clear all state
    this.#connections.clear()
    this.statusCache.clear()
    this.types.clear()

    // Clear all listeners
    for (const handlers of Object.values(this.listeners)) {
      handlers.clear()
    }

  }

  // =========================================================================
  // Serialization
  // =========================================================================

  /**
   * Export connections for persistence
   */
  exportConnections(): BaseConnectionConfig[] {
    // Persistence needs the REAL secrets (the flow round-trips them on load), so this returns
    // raw configs — unlike the redacted public getConnections(). Honest at-rest limit: a
    // browser can't encrypt the flow-embedded secret (redactSecrets.ts).
    return Array.from(this.#connections.values()).map((c) => ({ ...c }))
  }

  /**
   * Import connections from persistence
   */
  importConnections(configs: BaseConnectionConfig[]): void {
    for (const config of configs) {
      if (!this.#connections.has(config.id)) {
        this.addConnection(config)
      }
    }
  }

  /**
   * Replace all connections (used when loading a flow)
   */
  replaceConnections(configs: BaseConnectionConfig[]): void {
    // Disconnect and remove all existing
    for (const connectionId of Array.from(this.#connections.keys())) {
      this.removeConnection(connectionId)
    }

    // Add new connections
    for (const config of configs) {
      this.addConnection(config)
    }
  }
}

// ============================================================================
// Singleton Instance
// ============================================================================

let instance: ConnectionManagerImpl | null = null

/**
 * Get the connection manager singleton instance
 */
export function getConnectionManager(): IConnectionManager {
  if (!instance) {
    instance = new ConnectionManagerImpl()
  }
  return instance
}

/**
 * Reset the connection manager (for testing)
 */
export function resetConnectionManager(): void {
  if (instance) {
    instance.dispose()
    instance = null
  }
}

// Export the class for testing
export { ConnectionManagerImpl }
