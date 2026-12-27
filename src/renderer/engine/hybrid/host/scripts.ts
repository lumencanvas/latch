/**
 * The page's own JavaScript for the Rust nodes that need some: the user's code (Function,
 * Expression), the CSV, XML and YAML libraries, cron patterns, an LLM reply's shape, and the
 * browser's `Intl` and `DOMParser`. Natively these nodes bring an engine of their own.
 */
import { parseLooseJSON } from '@hackbuild/structured'
import { defineNodeState } from '@/engine/nodeState'
import { runExpression, runFunction } from '@/engine/executors/userCode'
import { problems, toSchema, type Schema } from '@/registry/ai/llm-json/shape'
import * as formats from '@/services/data/formats'
import { numberFormat, orderOf, type NumberStyle } from '@/services/data/intl'
import { cronNext } from '@/services/time/cron'

type Named = Record<string, unknown>
type Kind = Parameters<typeof formats.formatLib>[0]

/** The formats' functions, on their libraries once those are loaded. */
const formatCalls = {
  parseCsv: (text: string, o: formats.CsvOptions) => formats.parseCsv(formats.formatLib('csv')!, text, o),
  writeCsv: (data: unknown, o: formats.CsvOptions) => formats.writeCsv(formats.formatLib('csv')!, data, o),
  parseXml: (text: string) => formats.parseXml(formats.formatLib('xml')!, text),
  writeXml: (data: unknown, pretty: boolean) => formats.writeXml(formats.formatLib('xml')!, data, pretty),
  parseYaml: (text: string) => formats.parseYaml(formats.formatLib('yaml')!, text),
  writeYaml: (data: unknown) => formats.writeYaml(formats.formatLib('yaml')!, data),
}

/** The shape each LLM → JSON node's reply is checked against. */
const shapes = defineNodeState<Schema>({ label: 'llm-json-shape' })

/** Number formatters by what they were made for: making one costs far more than using it. */
const formatters = new Map<string, Intl.NumberFormat>()
const MAX_FORMATTERS = 100

export class ScriptsHost {
  /** Whether a format's library is loaded (asking starts it), or why it couldn't be. */
  formatReady(kind: Kind): boolean | string {
    return formats.formatLib(kind) ? true : (formats.formatLoadError(kind) ?? false)
  }

  format(name: keyof typeof formatCalls, args: unknown[]): unknown {
    return (formatCalls[name] as (...args: unknown[]) => unknown)(...args)
  }

  /** When `pattern` next fires after `from`, both in ms. Throws croner's error. */
  cronNext(pattern: string, from: number): number | undefined {
    return cronNext(pattern, new Date(from))?.getTime()
  }

  /** `node`'s shape from now on, as a schema. Throws as `toSchema` does. */
  shape(node: string, input: unknown): Schema {
    shapes.delete(node)
    const schema = toSchema(input)
    shapes.set(node, schema)
    return schema
  }

  /** The JSON in a reply and what in it doesn't fit; undefined with none in it. */
  readShaped(node: string, text: string): { value: unknown; issues: string[] } | undefined {
    const value = parseLooseJSON(text)
    const schema = shapes.get(node)
    return value === null || !schema ? undefined : { value, issues: problems(schema, value) }
  }

  function(node: string, code: string, inputs: Named, controls: Named, totalTime: number, deltaTime: number, frameCount: number): Map<string, unknown> {
    return runFunction(node, code, inputs, controls, { totalTime, deltaTime, frameCount })
  }

  expression(node: string, expression: string, inputs: Named, totalTime: number, deltaTime: number, frameCount: number): Map<string, unknown> {
    return runExpression(node, expression, inputs, { totalTime, deltaTime, frameCount })
  }

  /** Throws as `Intl` does on a bad locale or currency. */
  formatNumber(value: number, style: string, currency: string, decimals: number, locale: string): string {
    const wanted: NumberStyle = { style, currency, decimals, locale }
    const key = `${locale}|${style}|${currency}|${decimals}`
    let formatter = formatters.get(key)
    if (!formatter) {
      formatter = numberFormat(wanted)
      if (formatters.size >= MAX_FORMATTERS) formatters.clear()
      formatters.set(key, formatter)
    }
    return formatter.format(value)
  }

  order = orderOf

  selectHtml(html: string, selector: string, attribute: string): { value: string[]; error: string | null } {
    return formats.selectHtml(html, selector, attribute)
  }
}
