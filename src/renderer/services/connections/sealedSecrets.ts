/**
 * On the desktop, a connection's secrets are encrypted where flows are stored (main: secrets.ts). Only
 * `flowStorage` seals and opens them: everything else has them as they are. A browser has no key to
 * keep from its own page, so there they're stored as typed.
 */
import { scrubTextSecrets } from '@/utils/secretControls'
import { getConnectionManager } from '.' // its entry, which knows the protocols (and so which fields are secret)
import { eachItem, isEntries, secretPlaces, valueAt, withValueAt } from './secretPlaces'
import type { BaseConnectionConfig } from './types'

interface SecretsApi {
  seal(texts: string[]): Promise<(string | null)[]>
  open(sealed: string[]): Promise<(string | null)[]>
}
const api = (): SecretsApi | undefined => (globalThis.window as { electronAPI?: { secrets?: SecretsApi } } | undefined)?.electronAPI?.secrets

/** `without` is what's left of a text with its login taken out: what to go on with if it can't be opened. */
interface Sealed { $sealed: string; without: string }
const isSealed = (v: unknown): v is Sealed => isEntries(v) && typeof v.$sealed === 'string'
interface SealedPlace { path: string[]; sealed: Sealed }

function sealedPlaces(value: unknown, path: string[] = []): SealedPlace[] {
  if (isSealed(value)) return [{ path, sealed: value }]
  if (isEntries(value)) return Object.entries(value).flatMap(([key, v]) => sealedPlaces(v, [...path, key]))
  const found: SealedPlace[] = []
  eachItem(value, (item, key) => found.push(...sealedPlaces(item, [...path, key])))
  return found
}

const textPlaces = (config: BaseConnectionConfig) =>
  secretPlaces(config, getConnectionManager().getType(config.protocol)).filter(({ path }) => typeof valueAt(config, path) === 'string')

/** Those this computer couldn't open (a profile from another one), by flow and connection: a save keeps them. */
const unopened = new Map<string, SealedPlace[]>()
const keyOf = (flowId: string, config: BaseConnectionConfig) => JSON.stringify([flowId, config.id]) // a copied flow's have the same ids

/** The answers, or none of them: a save goes on without the key, as it does where there is none. */
const answers = (asked: Promise<(string | null)[]>) => asked.catch((e: unknown) => {
  console.warn('[Connections] The system\'s key could not be used:', e)
  return [] as (string | null)[]
})

/** A flow's `configs` to store, each secret sealed where it can be. */
export async function sealConnections(flowId: string, configs: BaseConnectionConfig[]): Promise<BaseConnectionConfig[]> {
  const secrets = api()
  if (!secrets) return configs
  const places = configs.map(textPlaces)
  const texts = places.flatMap((list, i) => list.map(({ path }) => valueAt(configs[i], path) as string))
  const sealed = texts.length ? await answers(secrets.seal(texts)) : []
  let next = 0
  return configs.map((config, i) => {
    let out = config
    for (const { path, kind } of places[i]) {
      const text = texts[next]
      const $sealed = sealed[next++]
      if ($sealed) out = withValueAt(out, path, { $sealed, without: kind === 'field' ? '' : scrubTextSecrets(text).text } satisfies Sealed)
    }
    // One that couldn't be opened goes back as it was, unless something else was put there since.
    for (const { path, sealed: kept } of unopened.get(keyOf(flowId, config)) ?? []) {
      if (valueAt(out, path) === kept.without) out = withValueAt(out, path, kept)
    }
    return out
  })
}

/** Whether stored connections still have a secret as it was typed: from before they were sealed. */
export function hasUnsealed(stored: readonly BaseConnectionConfig[]): boolean {
  return !!api() && stored.some((config) => textPlaces(sealedPlaces(config).reduce((out, { path }) => withValueAt(out, path, ''), config)).length > 0)
}

/** A flow's stored connections with their secrets as they were typed. */
export async function openConnections(flowId: string, configs: BaseConnectionConfig[]): Promise<BaseConnectionConfig[]> {
  const secrets = api()
  if (!secrets) return configs
  const places = configs.map((config) => sealedPlaces(config))
  const all = places.flat()
  if (!all.length) return configs
  const opened = await answers(secrets.open(all.map((p) => p.sealed.$sealed)))
  let next = 0
  return configs.map((config, i) => {
    const failed: SealedPlace[] = []
    const out = places[i].reduce((o, place) => {
      const text = opened[next++]
      if (typeof text !== 'string') failed.push(place)
      return withValueAt(o, place.path, text ?? place.sealed.without)
    }, config)
    if (failed.length) {
      unopened.set(keyOf(flowId, config), failed)
      console.warn(`[Connections] “${config.name}” has secrets this computer can't open. Type them again: ${failed.map((p) => p.path.at(-1)).join(', ')}`)
    } else unopened.delete(keyOf(flowId, config))
    return out
  })
}
