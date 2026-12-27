/**
 * The form behind an HTTP request template: a copy of a saved one, or a blank one, that turns back
 * into a template and can be tried on its connection first. Nothing saved changes until it's saved.
 */
import { onScopeDispose, reactive, ref } from 'vue'
import { HttpAdapterImpl } from '@/services/connections/adapters/HttpAdapter'
import type { HttpConnectionConfig, HttpEndpointTemplate, HttpTemplateParameter } from '@/services/connections/types'

export interface HeaderRow { key: number; name: string; value: string }
export interface ParameterRow {
  key: number
  name: string
  type: HttpTemplateParameter['type']
  required: boolean
  /** The template's own value, as text. */
  own: string
  /** What to try it with; blank is not given, as from a node. */
  trial: string
  saved?: HttpTemplateParameter
}
export type TestResult = { body: unknown } | { error: string }

let nextKey = 0
export const headerRow = (name = '', value = ''): HeaderRow => ({ key: nextKey++, name, value })
export const parameterRow = (saved?: HttpTemplateParameter): ParameterRow => ({
  key: nextKey++, name: saved?.name ?? '', type: saved?.type ?? 'string', required: saved?.required ?? false, own: asText(saved?.default), trial: '', saved,
})

const asText = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))

/** A parameter's value to try, as a node would give it. */
function trialValue({ type, trial }: ParameterRow): unknown {
  if (trial === '') return undefined
  if (type === 'string') return trial
  try { return JSON.parse(trial) } catch { return trial }
}

function toParameter({ name, type, required, own, saved }: ParameterRow): HttpTemplateParameter {
  const parameter: HttpTemplateParameter = { ...saved, name: name.trim(), type }
  if (required || saved?.required !== undefined || !saved) parameter.required = required
  // Text only when it was changed: a saved value may be an object.
  if (own !== asText(saved?.default)) {
    if (own === '') delete parameter.default
    else parameter.default = own
  }
  return parameter
}

export function useHttpTemplateForm() {
  const form = reactive({
    id: '', name: '', method: 'GET' as HttpEndpointTemplate['method'], path: '', description: '', bodyTemplate: '',
    headers: [] as HeaderRow[], parameters: [] as ParameterRow[],
  })
  const testing = ref(false)
  const result = ref<TestResult | null>(null)
  let running: HttpAdapterImpl | null = null

  /** Forget the last test, and the answer to one still running. */
  function stopTest(): void {
    running?.dispose()
    running = null
    testing.value = false
    result.value = null
  }
  onScopeDispose(stopTest)

  function load(template?: HttpEndpointTemplate): void {
    stopTest()
    Object.assign(form, {
      id: template?.id ?? `template_${Date.now()}`,
      name: template?.name ?? '',
      method: template?.method ?? 'GET',
      path: template?.path ?? '',
      description: template?.description ?? '',
      bodyTemplate: template?.bodyTemplate ?? '',
      headers: Object.entries(template?.headers ?? {}).map(([name, value]) => headerRow(name, value)),
      parameters: (template?.parameters ?? []).map(parameterRow),
    })
  }

  function toTemplate(): HttpEndpointTemplate {
    const headers = form.headers.filter((h) => h.name.trim()).map((h) => [h.name.trim(), h.value])
    const parameters = form.parameters.filter((p) => p.name.trim()).map(toParameter)
    const bodyTemplate = form.bodyTemplate.trim()
    const description = form.description.trim()
    return {
      id: form.id,
      name: form.name.trim() || 'Untitled Template',
      method: form.method,
      path: form.path,
      ...(headers.length ? { headers: Object.fromEntries(headers) } : {}),
      ...(bodyTemplate ? { bodyTemplate } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(description ? { description } : {}),
    }
  }

  async function test(connection: HttpConnectionConfig | undefined): Promise<void> {
    stopTest()
    if (!connection) {
      result.value = { error: 'Connection not found' }
      return
    }
    // An adapter of its own, that knows only this template: the connection's stays as it is.
    const adapter = running = new HttpAdapterImpl({ ...connection, id: `${connection.id}:test`, templates: [toTemplate()] })
    testing.value = true
    let answer: TestResult
    try {
      await adapter.connect()
      const params = Object.fromEntries(form.parameters.map((p) => [p.name.trim(), trialValue(p)]))
      answer = { body: await adapter.executeTemplate(form.id, params) }
    } catch (e) {
      answer = { error: e instanceof Error ? e.message : String(e) }
    }
    if (running !== adapter) return
    stopTest()
    result.value = answer
  }

  return { form, load, toTemplate, test, testing, result }
}
