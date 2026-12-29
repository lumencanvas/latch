/**
 * HTTP Adapter
 *
 * HTTP/REST adapter for making API requests.
 * Unlike other adapters, HTTP doesn't maintain a persistent connection,
 * but provides a configured client for making requests.
 */

import { askServer } from './askServer'
import { BaseAdapter } from './BaseAdapter'
import type {
  HttpConnectionConfig,
  HttpEndpointTemplate,
  ConnectionTypeDefinition,
  SendOptions,
  BaseConnectionConfig,
} from '../types'

export interface HttpRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path?: string
  headers?: Record<string, string>
  body?: unknown
  timeout?: number
}

export class HttpAdapterImpl extends BaseAdapter {
  private httpConfig: HttpConnectionConfig
  private abortController: AbortController | null = null

  constructor(config: HttpConnectionConfig) {
    super(config.id, 'http', config)
    this.httpConfig = config
    // HTTP doesn't buffer messages - each request is independent
    this.bufferEnabled = false
  }

  /**
   * An edited connection (broker, URL, host, token…) applies from the next connect; the manager
   * reconnects one that is up. Without this the adapter kept its first settings until a reload.
   */
  reconfigure(config: BaseConnectionConfig): void {
    this.config = config
    this.httpConfig = config as HttpConnectionConfig
  }

  protected async doConnect(): Promise<void> {
    // HTTP doesn't have a persistent connection
    // We'll do a HEAD request to verify the server is reachable
    try {
      const response = await fetch(this.httpConfig.baseUrl, {
        method: 'HEAD',
        headers: this.httpConfig.headers,
        signal: AbortSignal.timeout(this.httpConfig.timeout ?? 10000),
      })

      if (!response.ok && response.status !== 405) {
        // 405 is ok - some servers don't support HEAD
        throw new Error(`Server responded with ${response.status}`)
      }

    } catch (e) {
      const error = e instanceof Error ? e : new Error(String(e))
      // For HTTP, we consider it "connected" even if HEAD fails
      // since the actual requests might still work
      console.warn(`[HTTP] HEAD check failed for ${this.httpConfig.baseUrl}, but proceeding:`, error.message)
    }
  }

  /** `connect` goes ahead whatever the server says, as the requests may still work. */
  async check(): Promise<void> {
    const { baseUrl, headers, timeout } = this.httpConfig
    const { status } = await askServer(baseUrl, { method: 'HEAD', headers }, timeout)
    if (status >= 500) throw new Error(`The server answered ${status}`)
  }

  protected async doDisconnect(): Promise<void> {
    // Cancel any pending requests
    if (this.abortController) {
      this.abortController.abort()
      this.abortController = null
    }
  }

  protected async doSend(data: unknown, options?: SendOptions): Promise<void> {
    await this.request({
      method: 'POST',
      body: data,
      path: options?.topic,
    })
  }

  /**
   * Make an HTTP request. There's nothing to be connected to first: connecting only asks whether the
   * server is there, and goes ahead whatever it says.
   */
  async request<T = unknown>(options: HttpRequestOptions): Promise<T> {
    const {
      method = 'GET',
      path = '',
      headers = {},
      body,
      timeout = this.httpConfig.timeout ?? 30000,
    } = options

    const absolute = /^https?:\/\//i.test(path)
    const url = absolute
      ? path
      : `${this.httpConfig.baseUrl.replace(/\/$/, '')}/${path.replace(/^\//, '')}`

    // The connection's own headers (a key, a login) go only to its own server: a node that names
    // another address gets a plain request, so a flow can't point the connection's credentials
    // somewhere else (SECURITY_MODEL: a connection can't be retargeted).
    const requestHeaders: Record<string, string> = {
      ...(!absolute || sameOrigin(path, this.httpConfig.baseUrl) ? this.httpConfig.headers : {}),
      ...headers,
    }

    if (body && !requestHeaders['Content-Type']) {
      requestHeaders['Content-Type'] = 'application/json'
    }

    const fetchOptions: RequestInit = {
      method,
      headers: requestHeaders,
      signal: AbortSignal.timeout(timeout),
    }

    if (body && method !== 'GET') {
      fetchOptions.body = typeof body === 'string' ? body : JSON.stringify(body)
    }

    const response = await fetch(url, fetchOptions)

    if (!response.ok) {
      const errorText = await response.text().catch(() => 'Unknown error')
      throw new Error(`HTTP ${response.status}: ${errorText}`)
    }

    const contentType = response.headers.get('Content-Type') || ''
    if (contentType.includes('application/json')) {
      return await response.json() as T
    }

    return await response.text() as unknown as T
  }

  /**
   * GET request
   */
  async get<T = unknown>(path: string, options?: Omit<HttpRequestOptions, 'method' | 'path' | 'body'>): Promise<T> {
    return this.request<T>({ ...options, method: 'GET', path })
  }

  /**
   * POST request
   */
  async post<T = unknown>(path: string, body?: unknown, options?: Omit<HttpRequestOptions, 'method' | 'path' | 'body'>): Promise<T> {
    return this.request<T>({ ...options, method: 'POST', path, body })
  }

  /**
   * PUT request
   */
  async put<T = unknown>(path: string, body?: unknown, options?: Omit<HttpRequestOptions, 'method' | 'path' | 'body'>): Promise<T> {
    return this.request<T>({ ...options, method: 'PUT', path, body })
  }

  /**
   * PATCH request
   */
  async patch<T = unknown>(path: string, body?: unknown, options?: Omit<HttpRequestOptions, 'method' | 'path' | 'body'>): Promise<T> {
    return this.request<T>({ ...options, method: 'PATCH', path, body })
  }

  /**
   * DELETE request
   */
  async delete<T = unknown>(path: string, options?: Omit<HttpRequestOptions, 'method' | 'path' | 'body'>): Promise<T> {
    return this.request<T>({ ...options, method: 'DELETE', path })
  }

  /**
   * Get templates from the connection config
   */
  getTemplates(): HttpEndpointTemplate[] {
    return this.httpConfig.templates ?? []
  }

  /**
   * Get a specific template by ID
   */
  getTemplate(templateId: string): HttpEndpointTemplate | undefined {
    return this.getTemplates().find((t) => t.id === templateId)
  }

  /**
   * Execute a template with parameter substitution
   */
  async executeTemplate<T = unknown>(
    templateId: string,
    params: Record<string, unknown> = {},
    overrides?: { headers?: Record<string, string>; body?: unknown }
  ): Promise<T> {
    const template = this.getTemplate(templateId)
    if (!template) {
      throw new Error(`Template not found: ${templateId}`)
    }

    // A parameter nothing was given for has the template's own value; a required one must have some.
    const defaults = new Map<string, unknown>()
    for (const p of Array.isArray(template.parameters) ? template.parameters : []) {
      defaults.set(p.name, p.default)
      if (p.required && (params[p.name] ?? p.default ?? '') === '') throw new Error(`The template needs "${p.name}"`)
    }

    // Resolve path with parameters
    const resolvedPath = this.resolveTemplate(template.path, params, defaults)

    // Resolve headers with parameters
    const resolvedHeaders: Record<string, string> = {}
    if (template.headers) {
      for (const [key, value] of Object.entries(template.headers)) {
        resolvedHeaders[key] = this.resolveTemplate(value, params, defaults)
      }
    }
    if (overrides?.headers) {
      Object.assign(resolvedHeaders, overrides.headers)
    }

    // Resolve body with parameters
    let body: unknown = overrides?.body
    if (body === undefined && template.bodyTemplate) {
      const resolvedBodyStr = this.resolveTemplate(template.bodyTemplate, params, defaults)
      try {
        body = JSON.parse(resolvedBodyStr)
      } catch {
        body = resolvedBodyStr
      }
    }

    return this.request<T>({
      method: template.method,
      path: resolvedPath,
      headers: resolvedHeaders,
      body,
    })
  }

  /**
   * Resolve {{placeholders}} in a template string
   */
  private resolveTemplate(template: string, params: Record<string, unknown>, defaults: Map<string, unknown>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
      const value = params[key] ?? defaults.get(key)
      if (value === undefined || value === null) {
        return ''
      }
      if (typeof value === 'object') {
        return JSON.stringify(value)
      }
      return String(value)
    })
  }
}

export const httpConnectionType: ConnectionTypeDefinition<HttpConnectionConfig> = {
  id: 'http',
  name: 'HTTP/REST',
  icon: 'globe',
  color: '#3B82F6',
  category: 'protocol',
  description: 'HTTP/REST API client for web services',
  platforms: ['web', 'electron'],
  configControls: [
    {
      id: 'baseUrl',
      type: 'text',
      label: 'Base URL',
      description: 'Base URL for API requests',
      default: 'https://api.example.com',
    },
    {
      id: 'headers',
      type: 'headers',
      label: 'Headers',
      description: 'Sent with every request, but only to the Base URL’s own server. Kept with this connection, never in flows',
      default: {},
    },
    {
      id: 'timeout',
      type: 'number',
      label: 'Timeout (ms)',
      description: 'Request timeout in milliseconds',
      default: 30000,
      props: { min: 1000, max: 300000, step: 1000 },
    },
    {
      id: 'autoConnect',
      type: 'checkbox',
      label: 'Auto Connect',
      description: 'Verify connection on startup',
      default: false,
    },
  ],
  defaultConfig: {
    baseUrl: 'https://api.example.com',
    headers: {},
    timeout: 30000,
    autoConnect: false,
    autoReconnect: false,
    reconnectDelay: 5000,
    maxReconnectAttempts: 0,
  },
  createAdapter: (config) => new HttpAdapterImpl(config),
}

function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin
  } catch {
    return false
  }
}
