/**
 * The CLASP signal nodes: Connection, Subscribe, Set, Emit, Get, Stream, Bundle and Gesture. Out of
 * executors/clasp.ts (refactor 3.6).
 */

import { Clasp, type Value } from '@clasp-to/core'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { risingEdge } from '@/engine/trigger'
import { deliver, newInbox, receive, type Deliver, type Inbox } from '@/engine/inbox'
import { claspState, connect, createConnection, disconnect, getConnection, getOrConnectConnection, nodeSubscriptions, releaseNodeFromOtherConnections } from './connections'

// ============================================================================
// CLASP Connection Node Executor
// ============================================================================

export const claspConnectionExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.controls.get('connectionId') as string) ?? 'default'
  const url = (ctx.inputs.get('url') as string) ?? (ctx.controls.get('url') as string) ?? 'ws://localhost:7330'
  const name = (ctx.controls.get('name') as string) ?? 'latch'
  const token = (ctx.controls.get('token') as string) ?? ''
  const autoConnect = (ctx.controls.get('autoConnect') as boolean) ?? true
  const autoReconnect = (ctx.controls.get('autoReconnect') as boolean) ?? true
  const reconnectDelay = (ctx.controls.get('reconnectDelay') as number) ?? 5000

  // Edge-detect (before any early return) so a held Connect doesn't re-await connect()
  // every frame and a held Disconnect doesn't tear the link down 60x/s.
  const connectTrigger = risingEdge(ctx.nodeId, 'connect', ctx.inputs.get('connect'))
  const disconnectTrigger = risingEdge(ctx.nodeId, 'disconnect', ctx.inputs.get('disconnect'))

  const outputs = new Map<string, unknown>()

  // Get or create connection
  let connection = getConnection(connectionId)

  if (!connection) {
    connection = createConnection(connectionId, {
      url,
      name,
      token,
      autoConnect,
      autoReconnect,
      reconnectDelay,
    })
  } else {
    // Update config if changed
    connection.config = { url, name, token, autoConnect, autoReconnect, reconnectDelay }
  }

  // Track this node as a subscriber
  releaseNodeFromOtherConnections(ctx.nodeId, connectionId)
  connection.subscribers.add(ctx.nodeId)

  // An explicit Connect re-arms auto-connect after a manual Disconnect.
  if (connectTrigger) connection.manuallyDisconnected = false

  // Handle connect trigger
  if (
    connectTrigger ||
    (autoConnect && connection.status === 'disconnected' && !connection.reconnectTimer && !connection.manuallyDisconnected)
  ) {
    try {
      await connect(connection, connectionId)
    } catch (e) {
      connection.error = e instanceof Error ? e.message : String(e)
    }
  }

  // Handle disconnect trigger
  if (disconnectTrigger) {
    disconnect(connection)
  }

  outputs.set('connected', connection.status === 'connected')
  outputs.set('status', connection.status)
  outputs.set('error', connection.error)
  outputs.set('session', connection.client?.session ?? null)
  outputs.set('connectionId', connectionId)

  return outputs
}

// ============================================================================
// CLASP Subscribe Node Executor
// ============================================================================

/** A subscribe node's changes between frames, kept with its CLASP state. */
function subscribeInbox(nodeId: string): Inbox<{ address: string; value: unknown }> {
  let box = claspState.get(`${nodeId}:_inbox`) as Inbox<{ address: string; value: unknown }> | undefined
  if (!box) {
    box = newInbox()
    claspState.set(`${nodeId}:_inbox`, box)
  }
  return box
}

export const claspSubscribeExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const pattern = (ctx.inputs.get('pattern') as string) ?? (ctx.controls.get('pattern') as string) ?? '/**'

  const outputs = new Map<string, unknown>()

  // Skip if no connection selected
  if (!connectionId) {
    outputs.set('value', null)
    outputs.set('address', null)
    outputs.set('type', null)
    outputs.set('revision', null)
    outputs.set('subscribed', false)
    return outputs
  }

  const connection = await getOrConnectConnection(connectionId, ctx.nodeId)

  if (!connection || connection.status !== 'connected' || !connection.client) {
    outputs.set('value', null)
    outputs.set('address', null)
    outputs.set('type', null)
    outputs.set('revision', null)
    outputs.set('subscribed', false)
    return outputs
  }

  // Check if we need to update subscription
  const existingSub = nodeSubscriptions.get(ctx.nodeId)
  if (
    !existingSub ||
    existingSub.connectionId !== connectionId ||
    existingSub.pattern !== pattern ||
    existingSub.client !== connection.client
  ) {
    // Unsubscribe from old
    if (existingSub) {
      existingSub.unsubscribe()
    }

    // Subscribe using the library's on() method
    const unsubscribe = connection.client.on(pattern, (value: Value, address: string) => {
      // Every change counts (plan E1): a wildcard can change several addresses in one frame.
      receive(subscribeInbox(ctx.nodeId), { address, value })
    })

    nodeSubscriptions.set(ctx.nodeId, { connectionId, unsubscribe, pattern, client: connection.client })
  }

  const got = deliver(subscribeInbox(ctx.nodeId), (ctx.controls.get('deliver') as Deliver) ?? 'latest')
  if (got.received && got.item) {
    claspState.set(`${ctx.nodeId}:_lastAddress`, got.item.address)
    claspState.set(`${ctx.nodeId}:_lastValue`, got.item.value)
    claspState.set(`${ctx.nodeId}:_lastType`, 'param')
  }
  const hasUpdate = got.received
  const lastValue = claspState.get(`${ctx.nodeId}:_lastValue`)
  const lastAddress = claspState.get(`${ctx.nodeId}:_lastAddress`) as string | undefined
  const lastType = claspState.get(`${ctx.nodeId}:_lastType`) as string | undefined
  outputs.set('messages', got.batch)
  outputs.set('dropped', got.dropped)

  outputs.set('value', lastValue ?? null)
  outputs.set('address', lastAddress ?? null)
  outputs.set('type', lastType ?? null)
  outputs.set('revision', null)
  outputs.set('subscribed', true)
  outputs.set('updated', hasUpdate ?? false)

  return outputs
}

// ============================================================================
// CLASP Set Node Executor
// ============================================================================

export const claspSetExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const address = (ctx.inputs.get('address') as string) ?? (ctx.controls.get('address') as string) ?? '/param'
  const value = ctx.inputs.get('value')
  const trigger = ctx.inputs.get('trigger') as boolean

  const outputs = new Map<string, unknown>()

  // Skip if no connection selected
  if (!connectionId) {
    outputs.set('sent', false)
    outputs.set('error', 'No connection selected')
    return outputs
  }

  const connection = await getOrConnectConnection(connectionId, ctx.nodeId)

  if (!connection || connection.status !== 'connected' || !connection.client) {
    outputs.set('sent', false)
    outputs.set('error', 'Not connected')
    return outputs
  }

  // Only send when triggered (or when value changes if no trigger connected)
  if (trigger && value !== undefined) {
    try {
      connection.client.set(address, value as Value)
      outputs.set('sent', true)
      outputs.set('error', null)
    } catch (e) {
      outputs.set('sent', false)
      outputs.set('error', e instanceof Error ? e.message : 'Failed to send')
    }
  } else {
    outputs.set('sent', false)
    outputs.set('error', null)
  }

  return outputs
}

// ============================================================================
// CLASP Emit Node Executor
// ============================================================================

export const claspEmitExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const address = (ctx.inputs.get('address') as string) ?? (ctx.controls.get('address') as string) ?? '/event'
  const payload = ctx.inputs.get('payload')
  // Edge state must update EVERY frame — computed before the no-connection early returns,
  // otherwise a trigger held while disconnected leaves wasHigh stale and the first press
  // after (re)connect is lost.
  const fire = risingEdge(ctx.nodeId, 'trigger', ctx.inputs.get('trigger'))

  const outputs = new Map<string, unknown>()

  if (!connectionId) {
    outputs.set('sent', false)
    outputs.set('error', 'No connection selected')
    return outputs
  }

  const connection = await getOrConnectConnection(connectionId, ctx.nodeId)

  if (!connection || connection.status !== 'connected' || !connection.client) {
    outputs.set('sent', false)
    outputs.set('error', 'Not connected')
    return outputs
  }

  // Emit on the trigger's RISING edge only. An emit is a discrete EVENT, so a held-high
  // trigger must not fire it 60×/s (the storm the later-128 audit flagged as inconsistent
  // with http/messaging). `set` stays continuous by design; events edge-detect.
  if (fire) {
    try {
      connection.client.emit(address, (payload ?? null) as Value | undefined)
      outputs.set('sent', true)
      outputs.set('error', null)
    } catch (e) {
      outputs.set('sent', false)
      outputs.set('error', e instanceof Error ? e.message : 'Failed to send')
    }
  } else {
    outputs.set('sent', false)
    outputs.set('error', null)
  }

  return outputs
}

// ============================================================================
// CLASP Get Node Executor
// ============================================================================

export const claspGetExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const address = (ctx.inputs.get('address') as string) ?? (ctx.controls.get('address') as string) ?? '/param'
  // Rising edge, computed before the early returns (see emit). A held trigger used to
  // re-await a network round-trip every frame, stalling the frame loop.
  const fire = risingEdge(ctx.nodeId, 'trigger', ctx.inputs.get('trigger'))

  const outputs = new Map<string, unknown>()

  if (!connectionId) {
    outputs.set('value', null)
    outputs.set('error', 'No connection selected')
    return outputs
  }

  const connection = await getOrConnectConnection(connectionId, ctx.nodeId)

  if (!connection || connection.status !== 'connected' || !connection.client) {
    outputs.set('value', null)
    outputs.set('error', 'Not connected')
    return outputs
  }

  // Check cache first
  const cachedValue = connection.client.cached(address)
  if (cachedValue !== undefined) {
    outputs.set('value', cachedValue)
    outputs.set('error', null)
    return outputs
  }

  // Request from server on the trigger edge WITHOUT awaiting it in the frame; the reply is
  // held in claspState and output (sticky) until the next fetch.
  const valueKey = `${ctx.nodeId}:_getValue`
  const errorKey = `${ctx.nodeId}:_getError`
  if (fire) {
    const nodeId = ctx.nodeId
    const askedClient = connection.client
    const live = () => connection.client === askedClient && connection.subscribers.has(nodeId)
    connection.client.get(address).then(
      (value) => {
        if (!live()) return
        claspState.set(`${nodeId}:_getValue`, value)
        claspState.set(`${nodeId}:_getError`, null)
      },
      (e: unknown) => {
        if (!live()) return
        claspState.set(`${nodeId}:_getError`, e instanceof Error ? e.message : 'Failed to get')
      },
    )
  }
  outputs.set('value', claspState.get(valueKey) ?? null)
  outputs.set('error', claspState.get(errorKey) ?? null)

  return outputs
}

// ============================================================================
// CLASP Stream Node Executor
// ============================================================================

export const claspStreamExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const address = (ctx.inputs.get('address') as string) ?? (ctx.controls.get('address') as string) ?? '/stream'
  const value = ctx.inputs.get('value')
  const enabled = (ctx.controls.get('enabled') as boolean) ?? true

  const outputs = new Map<string, unknown>()

  if (!connectionId || !enabled) {
    outputs.set('sent', false)
    return outputs
  }

  const connection = await getOrConnectConnection(connectionId, ctx.nodeId)

  if (!connection || connection.status !== 'connected' || !connection.client) {
    outputs.set('sent', false)
    return outputs
  }

  // Send continuously while enabled and value is provided
  if (value !== undefined) {
    try {
      connection.client.stream(address, value as Value)
      outputs.set('sent', true)
    } catch {
      outputs.set('sent', false)
    }
  } else {
    outputs.set('sent', false)
  }

  return outputs
}

// ============================================================================
// CLASP Bundle Node Executor
// ============================================================================

export const claspBundleExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const messages = ctx.inputs.get('messages') as Array<{ set?: [string, unknown]; emit?: [string, unknown] }> | undefined
  const fire = risingEdge(ctx.nodeId, 'trigger', ctx.inputs.get('trigger'))
  const scheduledTime = ctx.inputs.get('at') as number | undefined

  const outputs = new Map<string, unknown>()

  if (!connectionId) {
    outputs.set('sent', false)
    outputs.set('error', 'No connection selected')
    return outputs
  }

  const connection = await getOrConnectConnection(connectionId, ctx.nodeId)

  if (!connection || connection.status !== 'connected' || !connection.client) {
    outputs.set('sent', false)
    outputs.set('error', 'Not connected')
    return outputs
  }

  // Send the bundle on the trigger's RISING edge only (a bundle dispatch is a discrete event;
  // a held trigger must not resend it every frame).
  if (fire && messages && messages.length > 0) {
    try {
      const opts = scheduledTime ? { at: scheduledTime } : undefined
      connection.client.bundle(messages as Array<{ set?: [string, Value]; emit?: [string, Value] }>, opts)
      outputs.set('sent', true)
      outputs.set('error', null)
    } catch (e) {
      outputs.set('sent', false)
      outputs.set('error', e instanceof Error ? e.message : 'Failed to send')
    }
  } else {
    outputs.set('sent', false)
    outputs.set('error', null)
  }

  return outputs
}

// ============================================================================
// CLASP Gesture Node Executor
// ============================================================================

interface GestureNodeState {
  /** Client the subscription was registered on — a reconnect replaces it (sub goes dead). */
  currentClient?: Clasp | null
  unsub: (() => void) | null
  currentConnectionId: string
  currentPattern: string
  x: number
  y: number
  pressure: number
  phase: string
  pointerType: string
  gestureId: number
  updated: boolean
}

export const gestureState = new Map<string, GestureNodeState>()

export const claspGestureExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const pattern = (ctx.controls.get('pattern') as string) ?? '/gesture/**'

  const outputs = new Map<string, unknown>()

  if (!connectionId) {
    outputs.set('x', 0)
    outputs.set('y', 0)
    outputs.set('pressure', 0)
    outputs.set('phase', '')
    outputs.set('pointerType', '')
    outputs.set('updated', false)
    return outputs
  }

  const connection = await getOrConnectConnection(connectionId, ctx.nodeId)

  if (!connection || connection.status !== 'connected' || !connection.client) {
    outputs.set('x', 0)
    outputs.set('y', 0)
    outputs.set('pressure', 0)
    outputs.set('phase', '')
    outputs.set('pointerType', '')
    outputs.set('updated', false)
    return outputs
  }

  let state = gestureState.get(ctx.nodeId)
  if (!state) {
    state = {
      unsub: null,
      currentConnectionId: '',
      currentPattern: '',
      x: 0, y: 0, pressure: 0,
      phase: '', pointerType: '', gestureId: 0,
      updated: false,
    }
    gestureState.set(ctx.nodeId, state)
  }

  // Resubscribe if connection or pattern changed
  if (
    state.currentConnectionId !== connectionId ||
    state.currentPattern !== pattern ||
    state.currentClient !== connection.client
  ) {
    if (state.unsub) { state.unsub(); state.unsub = null }

    const nodeId = ctx.nodeId
    state.unsub = connection.client.on(pattern, (value: Value) => {
      const s = gestureState.get(nodeId)
      if (!s || !value || typeof value !== 'object') return
      const v = value as Record<string, unknown>
      if (typeof v.x === 'number') s.x = v.x
      if (typeof v.y === 'number') s.y = v.y
      if (typeof v.pressure === 'number') s.pressure = v.pressure
      if (typeof v.phase === 'string') s.phase = v.phase
      if (typeof v.pointerType === 'string') s.pointerType = v.pointerType
      if (typeof v.gestureId === 'number') s.gestureId = v.gestureId
      s.updated = true
    })

    state.currentConnectionId = connectionId
    state.currentClient = connection.client
    state.currentPattern = pattern
  }

  outputs.set('x', state.x)
  outputs.set('y', state.y)
  outputs.set('pressure', state.pressure)
  outputs.set('phase', state.phase)
  outputs.set('pointerType', state.pointerType)
  outputs.set('updated', state.updated)

  // Clear update flag after reading
  state.updated = false

  return outputs
}

export function disposeClaspGestureNode(nodeId: string): void {
  const state = gestureState.get(nodeId)
  if (!state) return
  if (state.unsub) state.unsub()
  gestureState.delete(nodeId)
}
