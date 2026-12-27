/**
 * The app's connections for the Rust nodes (services/connections/): a broker, a server or a model
 * the person set up. A node gets the same handle a TypeScript node does (ConnectionHandle.ts), so
 * the URL's credentials and the keys stay in the adapter.
 */
import { createConnectionHandle, type AiEndpointHandle, type ConnectionHandle, type HttpHandle, type MqttHandle, type WebSocketHandle } from '@/services/connections/ConnectionHandle'
import type { ClaspConnectionConfig, ConnectionAdapter } from '@/services/connections/types'
import { useConnectionsStore } from '@/stores/connections'
import type { ChatHost } from './chat'
import { Tickets } from './tickets'

interface Message { topic?: string; data: unknown }
interface Settled { seq: number; failed?: string }
type Answer = { value: unknown } | { failed: string }
type Fields = Record<string, unknown>

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class ConnectionsHost {
  private readonly listeners = new Map<number, { on: PageConnection; messages: Message[]; off: () => void }>()
  private readonly publishes = new Tickets<Settled>()
  private readonly requests = new Tickets<Answer>()
  private listened = 0
  private settledCount = 0
  /** The listener let go of last: its node may still use its connection. */
  private gone: { listener: number; on: PageConnection } | null = null

  constructor(readonly chat: ChatHost) {}

  /** Connection `id` as it is now. */
  find(id: string): PageConnection | null {
    const store = useConnectionsStore()
    const adapter = store.getAdapter(id)
    return adapter ? new PageConnection(this, id, adapter) : null
  }

  aiEndpoint(id: string): AiEndpointHandle | null {
    const adapter = useConnectionsStore().getAdapter(id)
    return adapter?.protocol === 'ai-endpoint' ? (createConnectionHandle(adapter) as AiEndpointHandle) : null
  }

  // What arrives.

  listen(on: PageConnection, subscribe: (cb: (m: Message) => void) => () => void): number {
    const messages: Message[] = []
    const off = subscribe(({ topic, data }) => messages.push({ topic, data }))
    this.listeners.set(++this.listened, { on, messages, off })
    return this.listened
  }

  /** The connection a listener was made on, though the app may have replaced it since. */
  listenerOn(listener: number): PageConnection | null {
    return this.listeners.get(listener)?.on ?? (this.gone?.listener === listener ? this.gone.on : null)
  }

  received(listener: number): Message[] {
    return this.listeners.get(listener)?.messages.splice(0) ?? []
  }

  unlisten(listener: number): void {
    const l = this.listeners.get(listener)
    if (!l) return
    l.off()
    this.listeners.delete(listener)
    this.gone = { listener, on: l.on }
  }

  // What was sent.

  /** A publish the adapter refuses at once (not connected) is logged and never settles, as in a TypeScript node. */
  published(send: () => Promise<void>): number {
    let sent: Promise<void>
    try {
      sent = send()
    } catch (e) {
      console.warn('[MQTT] publish:', e)
      sent = new Promise(() => {})
    }
    const settled = (failed?: string): Settled => ({ seq: this.settledCount++, failed })
    return this.publishes.start(sent.then(() => settled(), (e) => settled(reason(e))))
  }

  takeSettled(ticket: number): Settled | undefined {
    return this.publishes.take(ticket)
  }

  asked(request: Promise<unknown>): number {
    return this.requests.start(request.then((value) => ({ value }), (e) => ({ failed: reason(e) })))
  }

  takeAnswer(ticket: number): Answer | undefined {
    return this.requests.take(ticket)
  }
}

/** One connection, by its handle. */
export class PageConnection {
  private readonly handle: ConnectionHandle

  constructor(private readonly host: ConnectionsHost, private readonly id: string, private readonly adapter: ConnectionAdapter) {
    this.handle = createConnectionHandle(adapter)
  }

  protocol(): string {
    return this.handle.protocol
  }

  /**
   * A CLASP connection's settings: its nodes make their own client from them, as the TypeScript
   * ones do. Another protocol's stay in the adapter, with its keys.
   */
  config(): Partial<ClaspConnectionConfig> | undefined {
    if (this.handle.protocol !== 'clasp') return undefined
    const config = useConnectionsStore().connections.find((c) => c.id === this.id) as ClaspConnectionConfig | undefined
    if (!config) return undefined
    const { url, name, token, autoConnect, autoReconnect, reconnectDelay } = config
    return { url, name, token, autoConnect, autoReconnect, reconnectDelay }
  }

  status(): string {
    return this.handle.status
  }

  canConnect(): boolean {
    return this.adapter.canConnect?.() ?? true
  }

  dial(): void {
    useConnectionsStore().connect(this.id).catch((e) => console.warn('[connection] auto-connect failed:', e))
  }

  subscribe(topic: string, qos: 0 | 1 | 2): void {
    ;(this.handle as MqttHandle).subscribe(topic, qos)
  }

  unsubscribe(topic: string): void {
    ;(this.handle as MqttHandle).unsubscribe(topic)
  }

  listen(): number {
    return this.host.listen(this, (cb) => (this.handle as MqttHandle).onMessage(cb))
  }

  publish(topic: string, data: unknown, qos: 0 | 1 | 2): number {
    return this.host.published(() => (this.handle as MqttHandle).publish(topic, data, { qos }))
  }

  send(data: unknown): void {
    ;(this.handle as WebSocketHandle).send(data).catch((e) => console.warn('[WebSocket] send:', e))
  }

  request(opts: Parameters<HttpHandle['request']>[0]): number {
    return this.host.asked((this.handle as HttpHandle).request(opts))
  }

  executeTemplate(template: string, params: Fields, opts: { headers?: Record<string, string>; body?: unknown }): number {
    return this.host.asked((this.handle as HttpHandle).executeTemplate(template, params, opts))
  }

  stream(messages: Parameters<AiEndpointHandle['stream']>[0], opts: object): number {
    return this.host.chat.stream((signal) => (this.handle as AiEndpointHandle).stream(messages, { ...opts, signal }))
  }

  ask(imageUrl: string, question: string, opts: object): number {
    return this.host.chat.reply(async (signal, say) => say(await (this.handle as AiEndpointHandle).ask(imageUrl, question, { ...opts, signal })))
  }
}
