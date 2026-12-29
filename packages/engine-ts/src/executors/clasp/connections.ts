/**
 * CLASP connections shared by the CLASP nodes: the pool (one client per named connection, shared by
 * every node that uses it), connecting with a timeout, reconnecting with backoff, and the per-node
 * state and subscriptions kept with them. Out of executors/clasp.ts (refactor 3.6).
 */

import { Clasp, ClaspBuilder } from '@clasp-to/core'
import { useConnectionsStore } from '@/stores/connections'
import type { ClaspConnectionConfig } from '@/services/connections/types'
import { isTokenRefused } from '@/services/clasp/tokenRefused'

// ============================================================================
// Connection Management
// ============================================================================

export interface ClaspConnection {
  client: Clasp | null
  status: 'disconnected' | 'connecting' | 'connected' | 'error'
  error: string | null
  config: {
    url: string
    name: string
    token: string
    autoConnect: boolean
    autoReconnect: boolean
    reconnectDelay: number
  }
  subscribers: Set<string>
  reconnectTimer: ReturnType<typeof setTimeout> | null
  reconnectAttempts: number
  /** Set by an explicit Disconnect; suppresses auto-(re)connect until the next Connect. */
  manuallyDisconnected: boolean
  /** In-flight connect, shared so concurrent callers don't dial twice. */
  connecting?: Promise<void> | null
  /** Bumped by disconnect(); a connect that resolves under an older epoch closes its socket. */
  epoch?: number
}

// Global connection manager
export const claspConnections = new Map<string, ClaspConnection>()

// State cache for subscribed values
export const claspState = new Map<string, unknown>()

// Track active subscriptions per node. `client` is the Clasp instance the handler was
// registered on: a reconnect creates a NEW client, so a subscription bound to the old one
// is dead and must be re-established (comparing connectionId/pattern alone never re-subscribed).
export const nodeSubscriptions = new Map<string, { connectionId: string; unsubscribe: () => void; pattern: string; client: Clasp }>()

/**
 * Get or create a connection.
 * First checks local connections, then looks up from ConnectionManager.
 */
export function getConnection(connectionId: string): ClaspConnection | undefined {
  // First check local connections
  const localConn = claspConnections.get(connectionId)
  if (localConn) {
    return localConn
  }

  // If not found locally, check ConnectionManager for CLASP connections
  try {
    const connectionsStore = useConnectionsStore()
    const managedConn = connectionsStore.connections.find(
      (c) => c.id === connectionId && c.protocol === 'clasp'
    ) as ClaspConnectionConfig | undefined

    if (managedConn) {
      // Create a local connection from the managed config
      const config: ClaspConnection['config'] = {
        url: managedConn.url || 'ws://localhost:7330',
        name: managedConn.name || 'latch',
        token: managedConn.token || '',
        autoConnect: managedConn.autoConnect ?? true,
        autoReconnect: managedConn.autoReconnect ?? true,
        reconnectDelay: managedConn.reconnectDelay ?? 5000,
      }
      return createConnection(connectionId, config)
    }
  } catch (e) {
    console.warn('[CLASP] Could not access ConnectionManager:', e)
  }

  return undefined
}

/**
 * Get or create a connection and auto-connect if needed
 */
export async function getOrConnectConnection(connectionId: string, nodeId: string): Promise<ClaspConnection | undefined> {
  const connection = getConnection(connectionId)
  if (!connection) {
    return undefined
  }

  // Every node using the connection is a subscriber: it keeps auto-reconnect alive
  // (scheduleReconnect bails at 0 subscribers) and lets disposeClaspNode release the
  // connection only once its LAST user is gone.
  releaseNodeFromOtherConnections(nodeId, connectionId)
  connection.subscribers.add(nodeId)

  // Auto-connect if disconnected and autoConnect is enabled
  if (
    connection.status === 'disconnected' &&
    connection.config.autoConnect &&
    !connection.manuallyDisconnected &&
    !connection.reconnectTimer
  ) {
    try {
      await connect(connection, connectionId)
    } catch (e) {
      console.warn('[CLASP] Auto-connect failed:', e)
    }
  }

  return connection
}

/**
 * A node that switched its connectionId must stop holding the old connection open (and
 * keeping its auto-reconnect alive). Closes any connection left with no users.
 */
export function releaseNodeFromOtherConnections(nodeId: string, keepId: string): void {
  for (const [id, conn] of claspConnections) {
    if (id === keepId || !conn.subscribers.delete(nodeId)) continue
    if (conn.subscribers.size === 0) {
      disconnect(conn)
      claspConnections.delete(id)
    }
  }
}

/**
 * Create a new connection configuration
 */
export function createConnection(connectionId: string, config: ClaspConnection['config']): ClaspConnection {
  const connection: ClaspConnection = {
    client: null,
    status: 'disconnected',
    error: null,
    config,
    subscribers: new Set(),
    reconnectTimer: null,
    reconnectAttempts: 0,
    manuallyDisconnected: false,
  }
  claspConnections.set(connectionId, connection)
  return connection
}

/** Attempts after which the backoff stops growing (retries continue at the cap). */
const MAX_RECONNECT_ATTEMPTS = 10

/** Connection timeout in milliseconds */
const CONNECTION_TIMEOUT = 10000

/**
 * Connect to CLASP server using @clasp-to/core
 */
export async function connect(connection: ClaspConnection, connectionId: string): Promise<void> {
  if (connection.client?.connected) {
    return
  }
  if (connection.connecting) return connection.connecting
  const p = doConnect(connection, connectionId)
  connection.connecting = p
  try {
    await p
  } finally {
    if (connection.connecting === p) connection.connecting = null
  }
}

async function doConnect(connection: ClaspConnection, connectionId: string): Promise<void> {
  const epoch = connection.epoch ?? 0

  connection.status = 'connecting'
  connection.error = null

  try {
    const builder = new ClaspBuilder(connection.config.url)
      .name(connection.config.name)
      .reconnect(false) // We handle reconnection ourselves

    if (connection.config.token) {
      builder.token(connection.config.token)
    }

    // Create connection with timeout
    const connectPromise = builder.connect()
    let timedOut = false
    let timeoutId: ReturnType<typeof setTimeout> | undefined
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true
        reject(new Error('Connection timeout'))
      }, CONNECTION_TIMEOUT)
    })
    // A connect that resolves AFTER the timeout would otherwise leave an orphan open socket.
    connectPromise.then((late) => { if (timedOut) late.close() }, () => {})

    let fresh: Clasp
    try {
      fresh = await Promise.race([connectPromise, timeoutPromise])
    } finally {
      clearTimeout(timeoutId)
    }
    // Torn down (Stop / delete / Disconnect) while the handshake was pending: don't
    // resurrect the connection — close the late socket and bail.
    if ((connection.epoch ?? 0) !== epoch || claspConnections.get(connectionId) !== connection) {
      try { fresh.close() } catch { /* already closed */ }
      return
    }
    connection.client = fresh
    connection.status = 'connected'
    connection.reconnectAttempts = 0

    // Listen for disconnection. Ignore a late event from a client we've already replaced.
    const client = connection.client
    client.onDisconnect(() => {
      if (connection.client !== client) return
      connection.status = 'disconnected'
      connection.client = null
      scheduleReconnect(connection, connectionId)
    })

    connection.client.onError((error) => {
      console.error(`[CLASP] Error:`, error)
      connection.error = error.message
    })
  } catch (e) {
    if ((connection.epoch ?? 0) !== epoch) return
    connection.status = 'error'
    connection.error = e instanceof Error ? e.message : String(e)
    connection.client = null

    // Schedule reconnect if enabled; a token the relay refused would be refused again.
    if (!isTokenRefused(connection.error)) scheduleReconnect(connection, connectionId)

    throw e
  }
}

/**
 * Schedule reconnection with exponential backoff
 */
function scheduleReconnect(connection: ClaspConnection, connectionId: string): void {
  if (!connection.config.autoReconnect || connection.manuallyDisconnected) return
  if (connection.subscribers.size === 0) return
  if (connection.reconnectTimer) return

  // Exponential backoff: delay * 2^(attempts), capped at 30 seconds. Past
  // MAX_RECONNECT_ATTEMPTS we keep retrying at the cap rather than giving up for good — a
  // relay that comes back after a few minutes (venue Wi-Fi, laptop sleep) must reconnect
  // without the user having to rebuild the graph.
  const backoffDelay = Math.min(
    connection.config.reconnectDelay * Math.pow(2, Math.min(connection.reconnectAttempts, MAX_RECONNECT_ATTEMPTS)),
    30000
  )
  connection.reconnectAttempts++

  console.log(`[CLASP] Reconnecting ${connectionId} in ${backoffDelay}ms (attempt ${connection.reconnectAttempts})`)

  connection.reconnectTimer = setTimeout(() => {
    // Clear the handle so a later disconnect can schedule again and the executors'
    // `!reconnectTimer` auto-connect guard isn't stuck on a fired timer forever.
    connection.reconnectTimer = null
    connect(connection, connectionId).catch(() => {})
  }, backoffDelay)
}

/**
 * Disconnect
 */
export function disconnect(connection: ClaspConnection): void {
  if (connection.reconnectTimer) {
    clearTimeout(connection.reconnectTimer)
    connection.reconnectTimer = null
  }
  connection.manuallyDisconnected = true
  connection.epoch = (connection.epoch ?? 0) + 1
  connection.connecting = null

  if (connection.client) {
    connection.client.close()
    connection.client = null
  }
  connection.status = 'disconnected'
}
