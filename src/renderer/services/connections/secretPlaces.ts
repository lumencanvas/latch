/**
 * Where in a connection's settings a secret is: a password or key field, a header, a login in an
 * address, and the same in an HTTP connection's request templates. Hiding them (redactSecrets.ts), asking
 * about them on export (exportSecrets.ts) and encrypting them (sealedSecrets.ts) all go by this list.
 */
import { SECRET_ID_RE, scrubTextSecrets, type DocSecret } from '@/utils/secretControls'
import type { ConnectionTypeDefinition } from './types'

export interface SecretPlace {
  /** From the config down. An item of a list goes by its id or its name. */
  path: string[]
  /** The whole value, or a login inside a longer text. */
  kind: DocSecret['kind']
  /** The app's own editors show only that it's there. */
  hidden: boolean
  label: string
}

/** What the editors get in place of a hidden secret (mirrors Node-RED's `__PWRD__`). It must never be saved or sent. */
export const REDACTED_SECRET = '__latch_redacted_secret__'

export type Entries = Record<string, unknown>
export const isEntries = (v: unknown): v is Entries => !!v && typeof v === 'object' && !Array.isArray(v)

/** Headers that say how to talk, not who's talking. Any other can be a key. */
const PLAIN_HEADER = /^(accept(-.*)?|content-type|content-language|user-agent|cache-control|pragma|prefer)$/i
/** A template's place for a parameter, also while it's being typed. */
const PARAMETER = /\{\{[^{}]*(\}\}|\}?$)|\{$/g

/** Whether a header's value is one to hide: not `Bearer {{token}}`, which has the key somewhere else. */
export const isSecretHeader = (name: string, value: string): boolean =>
  !PLAIN_HEADER.test(name.trim()) && !/^(bearer|basic|token)?$/i.test(value.replace(PARAMETER, '').trim())

/** The secret field ids for a protocol type. A list of headers (`type: 'headers'`) holds one in each. */
export function secretFieldIds(type: ConnectionTypeDefinition | undefined): string[] {
  return [...new Set((type?.configControls ?? [])
    .filter((c) => c.type === 'headers' || (c.props as { type?: string } | undefined)?.type === 'password' || SECRET_ID_RE.test(c.id))
    .map((c) => c.id))]
}

export function secretPlaces(config: object, type: ConnectionTypeDefinition | undefined): SecretPlace[] {
  const places: SecretPlace[] = []
  const isSet = (v: unknown) => v !== undefined && v !== null && v !== ''
  const inText = (value: unknown, path: string[], label: string) => {
    if (typeof value === 'string' && scrubTextSecrets(value).count) places.push({ path, kind: 'in text', hidden: false, label })
  }
  const headers = (value: unknown, path: string[], of = '') => {
    for (const [name, v] of Object.entries(isEntries(value) ? value : {})) {
      if (isSet(v) && (v === REDACTED_SECRET || isSecretHeader(name, String(v)))) places.push({ path: [...path, name], kind: 'field', hidden: true, label: of + name })
    }
  }
  const template = (t: unknown, path: string[]) => {
    if (!isEntries(t)) return
    const of = `${t.name} · `
    headers(t.headers, [...path, 'headers'], of)
    inText(t.path, [...path, 'path'], `${of}Path`)
    inText(t.bodyTemplate, [...path, 'bodyTemplate'], `${of}Body`)
    eachItem(t.parameters, (p, key) => {
      // Shown in the editor, as what the node sends when it's given nothing.
      if (isEntries(p) && SECRET_ID_RE.test(String(p.name)) && isSet(p.default)) {
        places.push({ path: [...path, 'parameters', key, 'default'], kind: 'field', hidden: false, label: of + String(p.name) })
      }
    })
  }

  const fields = new Set(secretFieldIds(type))
  for (const [field, value] of Object.entries(config)) {
    const label = type?.configControls.find((c) => c.id === field)?.label ?? field
    if (field === 'templates') eachItem(value, (t, key) => template(t, [field, key]))
    else if (!fields.has(field)) inText(value, [field], label)
    else if (isEntries(value)) headers(value, [field])
    else if (isSet(value)) places.push({ path: [field], kind: 'field', hidden: true, label })
  }
  return places
}

// ── Reading and writing one place ────────────────────────────────────────────

/** What an item of a list goes by: its id or name, or its number when it has none of its own. */
function keyOf(list: readonly unknown[], index: number): string {
  const name = (item: unknown) => (isEntries(item) ? item.id ?? item.name : undefined)
  const own = name(list[index])
  return typeof own === 'string' && list.findIndex((item) => name(item) === own) === index ? own : String(index)
}
export function eachItem(list: unknown, visit: (item: unknown, key: string) => void): void {
  if (Array.isArray(list)) list.forEach((item, i) => visit(item, keyOf(list, i)))
}

export function valueAt(root: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>((holder, step) => {
    if (Array.isArray(holder)) return holder.find((_, i) => keyOf(holder, i) === step)
    return isEntries(holder) && Object.hasOwn(holder, step) ? holder[step] : undefined
  }, root)
}

/** A copy with one value changed, or taken out when it's undefined. A place that isn't there stays so. */
export function withValueAt<T>(root: T, [step, ...rest]: readonly string[], value: unknown): T {
  const next = (inner: unknown) => (rest.length ? withValueAt(inner, rest, value) : value)
  if (Array.isArray(root)) return root.map((item, i) => (keyOf(root, i) === step ? next(item) : item)) as T
  if (!isEntries(root) || (rest.length && !Object.hasOwn(root, step))) return root
  const changed = next(root[step])
  return (changed === undefined
    ? Object.fromEntries(Object.entries(root).filter(([key]) => key !== step))
    : { ...root, [step]: changed }) as T
}
