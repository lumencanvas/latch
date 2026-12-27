/**
 * The secrets in connections that leave with a flow (Export App: a flow file carries no
 * connections), for the export prompt to list and leave out, as a flow's own are
 * (`utils/secretControls.ts`): a password or token field, or a login typed into an address.
 */
import { MASK, scrubTextSecrets, type DocSecret } from '@/utils/secretControls'
import { isEntries, isSecretHeader, secretFieldIds } from './redactSecrets'
import type { BaseConnectionConfig, ConnectionTypeDefinition } from './types'

export type ConnectionTypeOf = (protocol: string) => ConnectionTypeDefinition | undefined

interface Found { key: string; field: string; kind: DocSecret['kind']; /** One of the field's headers. */ header?: string }

/** Where a connection's secrets are: whole fields, single headers, and logins inside a text. */
export function secretsOf(config: BaseConnectionConfig, type: ConnectionTypeDefinition | undefined): Found[] {
  const fields = new Set(secretFieldIds(type))
  return Object.entries(config).flatMap(([field, v]): Found[] => {
    if (fields.has(field) && isEntries(v)) {
      return Object.keys(v).filter((name) => v[name] !== '' && isSecretHeader(name))
        .map((header) => ({ key: JSON.stringify(['connection', config.id, field, header]), field, kind: 'field', header }))
    }
    if (typeof v !== 'string' || v === '') return []
    const kind = fields.has(field) ? 'field' : scrubTextSecrets(v).count ? 'in text' : null
    return kind ? [{ key: JSON.stringify(['connection', config.id, field]), field, kind }] : []
  })
}

export function listConnectionSecrets(configs: readonly BaseConnectionConfig[], typeOf: ConnectionTypeOf, flowName: string): DocSecret[] {
  return configs.flatMap((config) => {
    const type = typeOf(config.protocol)
    const value = (field: string) => String((config as unknown as Record<string, unknown>)[field])
    return secretsOf(config, type).map(({ key, field, kind, header }) => ({
      key,
      flowName,
      where: `Connection “${config.name}”`,
      control: header ?? type?.configControls.find((c) => c.id === field)?.label ?? field,
      kind,
      preview: kind === 'field' ? MASK : scrubTextSecrets(value(field), MASK).text,
    }))
  })
}

/** Copies of `configs` with each secret whose key isn't in `keep` left out. */
export function leaveOutConnectionSecrets(
  configs: readonly BaseConnectionConfig[],
  typeOf: ConnectionTypeOf,
  keep: ReadonlySet<string>,
): BaseConnectionConfig[] {
  return configs.map((config) => {
    const out = { ...config } as unknown as Record<string, unknown>
    for (const { key, field, kind, header } of secretsOf(config, typeOf(config.protocol))) {
      if (keep.has(key)) continue
      if (header) out[field] = Object.fromEntries(Object.entries(out[field] as object).filter(([name]) => name !== header))
      else out[field] = kind === 'field' ? '' : scrubTextSecrets(String(out[field])).text
    }
    return out as unknown as BaseConnectionConfig
  })
}
