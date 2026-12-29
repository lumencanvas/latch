/**
 * HTTP Executor
 *
 * HTTP node executor with template support using the ConnectionManager pattern.
 * Supports three modes:
 * 1. Template mode: connectionId + templateId + params -> adapter.executeTemplate()
 * 2. Inline mode: connectionId + url/method/headers/body -> adapter.request()
 * 3. Direct URL mode: url + method (no connection) -> fetch() (backwards compatible)
 */

import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { isHigh } from '@/engine/trigger'
import type { HttpHandle } from '@/services/connections/ConnectionHandle'

// Per-node HTTP state, under compound `nodeId:…` keys (node ids never contain ':'), so
// keyToNodeId splits on it; defineNodeState registers gc/dispose with the engine's lifecycle
// loop. Entries are the latched outputs, the trigger's last level, and the request in flight
// (`:request`, its AbortController), which dispose aborts: Stop or deleting the node cancels it.
const httpCache = defineNodeState<unknown>({
  label: 'http-cache',
  keyToNodeId: (k) => k.split(':')[0],
  dispose: (state) => {
    if (state instanceof AbortController) state.abort()
  },
})

/**
 * Set cached value
 */
function setCached(key: string, value: unknown): void {
  httpCache.set(key, value)
}

/**
 * Get cached value
 */
function getCached<T>(key: string, defaultValue: T): T {
  if (httpCache.has(key)) {
    return httpCache.get(key) as T
  }
  return defaultValue
}

/** What a request ends with: what the node shows until the next one. */
interface Settled {
  response: unknown
  status: number
  error: string | null
}

/** The node's latched outputs: its last settled request, and whether one is in flight. */
function latched(nodeId: string): Map<string, unknown> {
  return new Map<string, unknown>([
    ['response', getCached(`${nodeId}:response`, null)],
    ['status', getCached(`${nodeId}:status`, 0)],
    ['error', getCached(`${nodeId}:error`, null)],
    ['loading', getCached(`${nodeId}:loading`, false)],
  ])
}

/** A request that can't be made: why is shown until the next one, as a failed request's reason is. */
function refuse(nodeId: string, error: string): Map<string, unknown> {
  setCached(`${nodeId}:response`, null)
  setCached(`${nodeId}:status`, 0)
  setCached(`${nodeId}:error`, error)
  return latched(nodeId)
}

/**
 * Start a request in the background (fire-and-latch, as gltf-loader loads): the flow keeps
 * running while it is in flight, and the node shows its last result with Loading on. The result
 * is latched when it settles, unless the request was cancelled meanwhile (Stop, the node deleted,
 * a restart): then its state is gone, or belongs to a newer request, and the result is dropped.
 */
function begin(nodeId: string, run: (signal: AbortSignal) => Promise<Settled>): void {
  const request = new AbortController()
  setCached(`${nodeId}:request`, request)
  setCached(`${nodeId}:loading`, true)
  void run(request.signal).then((settled) => {
    if (httpCache.get(`${nodeId}:request`) !== request) return
    httpCache.delete(`${nodeId}:request`)
    setCached(`${nodeId}:response`, settled.response)
    setCached(`${nodeId}:status`, settled.status)
    setCached(`${nodeId}:error`, settled.error)
    setCached(`${nodeId}:loading`, false)
  })
}

/**
 * HTTP Request Node Executor. Never waits for the network: a request runs in the background and
 * its result shows on a later frame (see `begin`).
 */
export const httpExecutor: NodeExecutorFn = (ctx: ExecutionContext) => {
  // Get connection and template from inputs or controls
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const templateId = (ctx.inputs.get('templateId') as string) ?? (ctx.controls.get('templateId') as string) ?? ''
  const params = (ctx.inputs.get('params') as Record<string, unknown>) ?? {}

  // Get inline mode values
  const url = (ctx.inputs.get('url') as string) ?? (ctx.controls.get('url') as string) ?? ''
  const method = (ctx.controls.get('method') as string) ?? 'GET'
  const headers = (ctx.inputs.get('headers') as Record<string, string>) ?? {}
  const body = ctx.inputs.get('body')
  const trigger = ctx.inputs.get('trigger')
  const timeout = (ctx.controls.get('timeout') as number) ?? 30000

  // Fire on the RISING edge of `trigger` only, and never while a request for this
  // node is already in flight (the `:loading` flag). Without this, holding `trigger`
  // high fired a fresh fetch every frame and the responses interleaved.
  // Use the shared isHigh() so a numeric trigger (the canonical TRIGGER=1 that Button/
  // Interval/Trigger/Toggle emit) fires it — a strict `=== true` never matched `1`.
  const isTriggered = isHigh(trigger)
  const lastTrigger = getCached<boolean>(`${ctx.nodeId}:lastTrigger`, false)
  setCached(`${ctx.nodeId}:lastTrigger`, isTriggered)
  const inFlight = getCached<boolean>(`${ctx.nodeId}:loading`, false)
  const shouldFetch = isTriggered && !lastTrigger && !inFlight

  if (!shouldFetch) return latched(ctx.nodeId)

  // Determine the mode
  const hasConnection = !!connectionId
  const hasTemplate = !!templateId
  const hasDirectUrl = url.startsWith('http://') || url.startsWith('https://')

  // Mode 3: Direct URL mode (no connection, backwards compatible)
  if (!hasConnection && hasDirectUrl) {
    begin(ctx.nodeId, (signal) => directRequest(url, method, headers, body, timeout, signal))
    return latched(ctx.nodeId)
  }

  // Need a connection for modes 1 and 2
  if (!hasConnection) return refuse(ctx.nodeId, 'No connection selected')

  // Resolve the no-secret HTTP handle (broker holds baseUrl + auth headers); auto-connects
  // with a shared throttle. Null when the connection is unavailable or not HTTP.
  const conn = ctx.connection<HttpHandle>({ protocol: 'http' })

  if (!conn) return refuse(ctx.nodeId, 'Connection not found or not available')

  begin(ctx.nodeId, async () => {
    try {
      let response: unknown
      if (hasTemplate) {
        // Mode 1: Template mode
        response = await conn.executeTemplate(
          templateId,
          params,
          Object.keys(headers).length > 0 || body !== undefined
            ? { headers: Object.keys(headers).length > 0 ? headers : undefined, body }
            : undefined
        )
      } else {
        // Mode 2: Inline mode with connection
        const path = url || '/'
        response = await conn.request({
          method: method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
          path,
          headers,
          body,
        })
      }
      return { response, status: 200, error: null }
    } catch (e) {
      const errorMsg = e instanceof Error ? e.message : String(e)
      // Try to extract status code from error message
      const statusMatch = errorMsg.match(/HTTP (\d+)/)
      return { response: null, status: statusMatch ? parseInt(statusMatch[1], 10) : 0, error: errorMsg }
    }
  })
  return latched(ctx.nodeId)
}

/**
 * A direct HTTP request without a connection (backwards compatible), aborted by `signal` or after
 * `timeout` ms.
 */
async function directRequest(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: unknown,
  timeout: number,
  signal: AbortSignal
): Promise<Settled> {
  // The timeout aborts through the same signal a cancel does; only a timeout reports itself.
  let timedOut = false
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal.addEventListener('abort', cancel)
  const timeoutId = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeout)

  try {
    const fetchOptions: RequestInit = {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      signal: controller.signal,
    }

    if (body && method !== 'GET' && method !== 'HEAD') {
      fetchOptions.body = typeof body === 'string' ? body : JSON.stringify(body)
    }

    const response = await fetch(url, fetchOptions)
    clearTimeout(timeoutId)

    const contentType = response.headers.get('content-type') || ''

    let data: unknown
    if (contentType.includes('application/json')) {
      data = await response.json()
    } else {
      data = await response.text()
    }

    return { response: data, status: response.status, error: response.ok ? null : `HTTP ${response.status}` }
  } catch (e) {
    clearTimeout(timeoutId)

    let errorMsg: string
    if (e instanceof Error) {
      if (e.name === 'AbortError' && timedOut) {
        errorMsg = `Request timeout after ${timeout}ms`
      } else {
        errorMsg = e.message
      }
    } else {
      errorMsg = String(e)
    }

    return { response: null, status: 0, error: errorMsg }
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

/**
 * Dispose HTTP node and clean up resources
 */
// The store auto-registers gc/disposeAll into the engine's generic lifecycle loop;
// these remain exported as test/utility helpers (the engine no longer calls them).
export function disposeHttpNode(nodeId: string): void {
  for (const [key] of Array.from(httpCache.entries())) {
    if (key.split(':')[0] === nodeId) httpCache.delete(key)
  }
}

/** Clear all cached HTTP state (test/teardown). */
export function disposeAllHttpNodes(): void {
  httpCache.disposeAll()
}

/** Drop cached HTTP state for removed nodes (test/teardown). */
export function gcHttpState(validNodeIds: Set<string>): void {
  httpCache.gc(validNodeIds)
}
