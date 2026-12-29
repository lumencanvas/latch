/**
 * The secrets in connections that leave with a flow (Export App: a flow file carries no
 * connections), for the export prompt to list and leave out, as a flow's own are
 * (`utils/secretControls.ts`).
 */
import { MASK, scrubTextSecrets, type DocSecret } from '@/utils/secretControls'
import { secretPlaces, valueAt, withValueAt, type SecretPlace } from './secretPlaces'
import type { BaseConnectionConfig, ConnectionTypeDefinition } from './types'

export type ConnectionTypeOf = (protocol: string) => ConnectionTypeDefinition | undefined

const keyOf = (config: BaseConnectionConfig, { path }: SecretPlace) => JSON.stringify(['connection', config.id, ...path])

export function listConnectionSecrets(configs: readonly BaseConnectionConfig[], typeOf: ConnectionTypeOf, flowName: string): DocSecret[] {
  return configs.flatMap((config) => secretPlaces(config, typeOf(config.protocol)).map((place) => ({
    key: keyOf(config, place),
    flowName,
    where: `Connection “${config.name}”`,
    control: place.label,
    kind: place.kind,
    preview: place.kind === 'field' ? MASK : scrubTextSecrets(String(valueAt(config, place.path)), MASK).text,
  })))
}

/** Copies of `configs` with each secret whose key isn't in `keep` left out. */
export function leaveOutConnectionSecrets(
  configs: readonly BaseConnectionConfig[],
  typeOf: ConnectionTypeOf,
  keep: ReadonlySet<string>,
): BaseConnectionConfig[] {
  return configs.map((config) => secretPlaces(config, typeOf(config.protocol))
    .filter((place) => !keep.has(keyOf(config, place)))
    .reduce((out, { path, kind }) => withValueAt(out, path,
      kind === 'in text' ? scrubTextSecrets(String(valueAt(out, path))).text
        : path.length === 1 ? '' // a field stays, empty; a header or a parameter's value goes
          : undefined), { ...config }))
}
