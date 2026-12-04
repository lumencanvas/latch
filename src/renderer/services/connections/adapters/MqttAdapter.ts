/**
 * MQTT Adapter
 *
 * Direct MQTT adapter for connecting to MQTT brokers.
 * Supports multiple transports: ws, wss (browser), mqtt, mqtts (Electron/Node).
 */

import mqtt from 'mqtt'
import type { MqttClient, IClientOptions } from 'mqtt'
import { BaseAdapter } from './BaseAdapter'
import type {
  MqttConnectionConfig,
  ConnectionTypeDefinition,
  SendOptions,
  BaseConnectionConfig,
} from '../types'
import { isElectron } from '@/utils/platform'

export class MqttAdapterImpl extends BaseAdapter {
  private client: MqttClient | null = null
  private mqttConfig: MqttConnectionConfig
  private subscriptions = new Map<string, { qos: 0 | 1 | 2 }>()

  constructor(config: MqttConnectionConfig) {
    super(config.id, 'mqtt', config)
    this.mqttConfig = config
  }

  /**
   * An edited connection (broker, URL, host, token…) applies from the next connect; the manager
   * reconnects one that is up. Without this the adapter kept its first settings until a reload.
   */
  reconfigure(config: BaseConnectionConfig): void {
    this.config = config
    this.mqttConfig = config as MqttConnectionConfig
  }

  /**
   * Build the broker URL from config fields
   */
  private getBrokerUrl(): string {
    // Support legacy brokerUrl field
    if (this.mqttConfig.brokerUrl) {
      return this.mqttConfig.brokerUrl
    }

    const { transport, host, port, path } = this.mqttConfig
    const wsPath = path || '/mqtt'

    switch (transport) {
      case 'ws':
        return `ws://${host}:${port}${wsPath}`
      case 'wss':
        return `wss://${host}:${port}${wsPath}`
      case 'mqtt':
        return `mqtt://${host}:${port}`
      case 'mqtts':
        return `mqtts://${host}:${port}`
      default:
        // Default to ws for browser compatibility
        return `ws://${host}:${port}${wsPath}`
    }
  }

  protected async doConnect(): Promise<void> {
    if (this.client?.connected) {
      return
    }

    return new Promise((resolve, reject) => {
      try {
        const brokerUrl = this.getBrokerUrl()
        const connectTimeout = this.mqttConfig.connectTimeout ?? 10000

        const options: IClientOptions = {
          clientId: this.mqttConfig.clientId || `latch_${Math.random().toString(16).slice(2, 10)}`,
          keepalive: this.mqttConfig.keepAlive ?? 60,
          clean: this.mqttConfig.cleanSession ?? true,
          reconnectPeriod: 0, // We handle reconnection ourselves
          connectTimeout,
          protocolVersion: this.mqttConfig.protocolVersion ?? 4,
        }

        // Authentication
        if (this.mqttConfig.username) {
          options.username = this.mqttConfig.username
        }
        if (this.mqttConfig.password) {
          options.password = this.mqttConfig.password
        }

        // Last Will and Testament
        if (this.mqttConfig.will?.topic) {
          options.will = {
            topic: this.mqttConfig.will.topic,
            payload: this.mqttConfig.will.payload || '', // a string: there's no Buffer in the browser
            qos: this.mqttConfig.will.qos ?? 0,
            retain: this.mqttConfig.will.retain ?? false,
          }
        }

        const client = mqtt.connect(brokerUrl, options)
        this.client = client

        const timeout = setTimeout(() => {
          client.end(true)
          reject(new Error('Connection timeout'))
        }, connectTimeout)

        client.on('connect', () => {
          clearTimeout(timeout)

          // Resubscribe to any existing subscriptions
          for (const [topic, opts] of this.subscriptions) {
            client.subscribe(topic, { qos: opts.qos })
          }

          resolve()
        })

        client.on('message', (topic, payload) => {
          let data: unknown = payload.toString()
          try {
            data = JSON.parse(data as string)
          } catch {
            // Keep as string if not JSON
          }
          this.emitMessage({ topic, data })
        })

        client.on('error', (err) => {
          clearTimeout(timeout)
          console.error(`[MQTT] Error:`, err.message)
          this.emitError(err)
          reject(err)
        })

        client.on('close', () => {
          clearTimeout(timeout)
          if (this.client !== client) return // let go on purpose (disconnect), or replaced
          this.client = null
          // Closed before the broker accepted us (no-op once connected). In the browser mqtt.js
          // reports a refused WebSocket only as a close, so without this the connect never
          // settled and the link stayed "connecting" past its timeout.
          reject(new Error('Connection closed before the broker accepted it'))

          if (!this._disposed) {
            this.handleUnexpectedDisconnect()
          }
        })

      } catch (e) {
        const error = e instanceof Error ? e : new Error(String(e))
        reject(error)
      }
    })
  }

  protected async doDisconnect(): Promise<void> {
    const client = this.client
    if (!client) return
    // Let go first: mqtt.js emits close before end() calls back, and a close from the current
    // client is a drop (which schedules a reconnect and undid the Disconnect).
    this.client = null
    await new Promise<void>((resolve) => client.end(false, {}, () => resolve()))
  }

  protected async doSend(data: unknown, options?: SendOptions): Promise<void> {
    if (!this.client || !this.client.connected) {
      throw new Error('Not connected')
    }

    const topic = options?.topic
    if (!topic) {
      throw new Error('Topic is required for MQTT publish')
    }

    const message = typeof data === 'string' ? data : JSON.stringify(data)
    await this.publishNow(this.client, topic, message, { qos: options?.qos ?? 0, retain: options?.retain ?? false })
  }

  /**
   * Subscribe to an MQTT topic
   */
  subscribe(topic: string, qos: 0 | 1 | 2 = 0): void {
    this.subscriptions.set(topic, { qos })
    if (this.client?.connected) {
      this.client.subscribe(topic, { qos })
    }
  }

  /**
   * Unsubscribe from an MQTT topic
   */
  unsubscribe(topic: string): void {
    this.subscriptions.delete(topic)
    if (this.client?.connected) {
      this.client.unsubscribe(topic)
    }
  }

  /**
   * Publish a message to a topic
   */
  publish(topic: string, message: unknown, options?: { qos?: 0 | 1 | 2; retain?: boolean }): Promise<void> {
    if (!this.client || !this.client.connected) {
      throw new Error('Not connected')
    }

    const payload = typeof message === 'string' ? message : JSON.stringify(message)
    return this.publishNow(this.client, topic, payload, { qos: options?.qos ?? 0, retain: options?.retain ?? false })
  }

  /**
   * Settles when the client has sent it (QoS 0) or the broker acknowledged it. mqtt.js reports a
   * refused publish only to this callback: since 5.17 an MQTT 5 message over the broker's limits
   * (size, QoS, retain) is refused in the client instead of being sent.
   */
  private publishNow(client: MqttClient, topic: string, payload: string, opts: { qos: 0 | 1 | 2; retain: boolean }): Promise<void> {
    return new Promise((resolve, reject) => {
      client.publish(topic, payload, opts, (err) => {
        if (!err) return resolve()
        this.emitError(err)
        reject(err)
      })
    })
  }

  dispose(): void {
    // Unsubscribe from all topics before clearing
    if (this.client?.connected) {
      for (const topic of this.subscriptions.keys()) {
        try {
          this.client.unsubscribe(topic)
        } catch {
          // Ignore errors during dispose
        }
      }
    }
    this.subscriptions.clear()
    super.dispose()
  }
}

export const mqttConnectionType: ConnectionTypeDefinition<MqttConnectionConfig> = {
  id: 'mqtt',
  name: 'MQTT',
  icon: 'radio',
  color: '#8B5CF6',
  category: 'protocol',
  description: 'Connect to an MQTT broker for pub/sub messaging',
  platforms: ['web', 'electron'],
  configControls: [
    {
      id: 'transport',
      type: 'select',
      label: 'Transport',
      description: 'Connection protocol (ws/wss for browser, mqtt/mqtts for Electron)',
      default: 'ws',
      props: {
        options: isElectron()
          ? [
              { value: 'mqtt', label: 'MQTT (tcp)' },
              { value: 'mqtts', label: 'MQTT/TLS (tcp+tls)' },
              { value: 'ws', label: 'WebSocket' },
              { value: 'wss', label: 'WebSocket/TLS' },
            ]
          : [
              { value: 'ws', label: 'WebSocket' },
              { value: 'wss', label: 'WebSocket/TLS (secure)' },
            ],
      },
    },
    {
      id: 'host',
      type: 'text',
      label: 'Host',
      description: 'Broker hostname or IP address',
      default: 'localhost',
    },
    {
      id: 'port',
      type: 'number',
      label: 'Port',
      description: 'Broker port (common: 1883 tcp, 8883 tls, 8083 ws, 8084 wss)',
      default: 8083,
      props: { min: 1, max: 65535 },
    },
    {
      id: 'path',
      type: 'text',
      label: 'WebSocket Path',
      description: 'Path for WebSocket connections (usually /mqtt)',
      default: '/mqtt',
    },
    {
      id: 'clientId',
      type: 'text',
      label: 'Client ID',
      description: 'Unique client identifier (auto-generated if empty)',
      default: '',
    },
    {
      id: 'username',
      type: 'text',
      label: 'Username',
      description: 'Authentication username (optional)',
      default: '',
    },
    {
      id: 'password',
      type: 'text',
      label: 'Password',
      description: 'Authentication password (optional)',
      default: '',
      props: { type: 'password' },
    },
    {
      id: 'cleanSession',
      type: 'checkbox',
      label: 'Clean Session',
      description: 'Start with a clean session (no persistent subscriptions)',
      default: true,
    },
    {
      id: 'keepAlive',
      type: 'number',
      label: 'Keep Alive (seconds)',
      description: 'Ping interval to keep connection alive',
      default: 60,
      props: { min: 10, max: 600, step: 10 },
    },
    {
      id: 'connectTimeout',
      type: 'number',
      label: 'Connect Timeout (ms)',
      description: 'Connection timeout in milliseconds',
      default: 10000,
      props: { min: 1000, max: 60000, step: 1000 },
    },
    {
      id: 'protocolVersion',
      type: 'select',
      label: 'Protocol Version',
      description: 'MQTT protocol version',
      default: 4,
      props: {
        options: [
          { value: 3, label: 'MQTT 3.1' },
          { value: 4, label: 'MQTT 3.1.1 (recommended)' },
          { value: 5, label: 'MQTT 5.0' },
        ],
      },
    },
    {
      id: 'autoConnect',
      type: 'checkbox',
      label: 'Auto Connect',
      description: 'Connect automatically when flow starts',
      default: true,
    },
    {
      id: 'autoReconnect',
      type: 'checkbox',
      label: 'Auto Reconnect',
      description: 'Automatically reconnect on connection loss',
      default: true,
    },
    {
      id: 'reconnectDelay',
      type: 'number',
      label: 'Reconnect Delay (ms)',
      description: 'Initial delay before reconnection attempts',
      default: 5000,
      props: { min: 1000, max: 60000, step: 1000 },
    },
  ],
  defaultConfig: {
    transport: 'ws',
    host: 'localhost',
    port: 8083,
    path: '/mqtt',
    clientId: '',
    username: '',
    password: '',
    cleanSession: true,
    keepAlive: 60,
    connectTimeout: 10000,
    protocolVersion: 4,
    autoConnect: true,
    autoReconnect: true,
    reconnectDelay: 5000,
    maxReconnectAttempts: 0,
  },
  createAdapter: (config) => new MqttAdapterImpl(config),
}
