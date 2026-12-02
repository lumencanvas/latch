/**
 * The shape LLM → JSON asks for: a JSON Schema, or simply an example of the object wanted
 * (`{"mood": "calm", "speed": 0.5}`), from which a schema is made (every field required, typed
 * as in the example). Either way it is sanitized for the grammar compiler, and the reply is
 * checked against it afterwards: the grammar keeps a model to the shape, but a refused schema
 * falls back to asking in words, and a reply cut off at Max Tokens is incomplete.
 */
import { sanitizeSchema } from '@hackbuild/structured'

export type Schema = Record<string, unknown>

const JSON_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'])
const SCHEMA_KEYS = ['type', 'properties', 'anyOf', 'oneOf', 'allOf', 'enum', '$ref', 'items', 'const']

/** Whether an object reads as a JSON Schema rather than an example value. */
export function looksLikeSchema(o: Record<string, unknown>): boolean {
  // An example can have a field called "type" ("type": "storm"); a schema's names a JSON type.
  const types = Array.isArray(o.type) ? o.type : [o.type]
  if (o.type !== undefined && types.every((t) => JSON_TYPES.has(t as string))) return true
  return SCHEMA_KEYS.some((k) => k !== 'type' && k in o && typeof o[k] === 'object')
}

/** A schema from an example value: its types, with every object field required. */
export function schemaFromExample(v: unknown): Schema {
  if (Array.isArray(v)) return { type: 'array', items: v.length ? schemaFromExample(v[0]) : {} }
  if (v === null) return { type: 'null' }
  if (typeof v === 'object') {
    const props = Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, schemaFromExample(x)]))
    return { type: 'object', properties: props, required: Object.keys(props) }
  }
  if (typeof v === 'number') return { type: 'number' } // an example's 1 shouldn't forbid 0.5
  if (typeof v === 'boolean') return { type: 'boolean' }
  return { type: 'string' }
}

/** The schema to send, from text (JSON) or an object. Throws with a short reason. */
export function toSchema(input: unknown): Schema {
  let v = input
  if (typeof v === 'string') {
    const text = v.trim()
    if (!text) throw new Error('give a schema or an example object')
    try {
      v = JSON.parse(text)
    } catch {
      throw new Error("the shape isn't valid JSON")
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('the shape must be a JSON object')
  const o = v as Record<string, unknown>
  return sanitizeSchema((looksLikeSchema(o) ? o : schemaFromExample(o)) as Parameters<typeof sanitizeSchema>[0]) as Schema
}

const typeOf = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v

function typeMatches(want: unknown, v: unknown): boolean {
  if (want === undefined) return true
  const wants = Array.isArray(want) ? want : [want]
  const got = typeOf(v)
  return wants.some((w) => w === got || (w === 'number' && got === 'integer'))
}

/**
 * What in a value doesn't fit the schema: types, required fields and enums, through nested
 * objects and array items (the parts a grammar enforces). Empty when it fits.
 */
export function problems(schema: Schema, v: unknown, path = ''): string[] {
  const at = path || 'the reply'
  const variants = (schema.anyOf ?? schema.oneOf) as Schema[] | undefined
  if (Array.isArray(variants)) {
    return variants.some((s) => problems(s, v, path).length === 0) ? [] : [`${at} matches none of the choices`]
  }
  if (!typeMatches(schema.type, v)) return [`${at} should be ${String(schema.type)}, not ${typeOf(v)}`]
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) {
    return [`${at} should be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`]
  }
  const out: string[] = []
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>
    for (const k of (schema.required as string[] | undefined) ?? []) if (!(k in o)) out.push(`${path ? `${path}.` : ''}${k} is missing`)
    const props = (schema.properties ?? {}) as Record<string, Schema>
    for (const [k, s] of Object.entries(props)) if (k in o) out.push(...problems(s, o[k], path ? `${path}.${k}` : k))
  }
  if (Array.isArray(v) && schema.items && typeof schema.items === 'object') {
    v.forEach((x, i) => out.push(...problems(schema.items as Schema, x, `${path}[${i}]`)))
  }
  return out
}
