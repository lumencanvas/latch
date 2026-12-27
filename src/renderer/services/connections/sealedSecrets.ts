/**
 * On the desktop, a connection's secrets are encrypted where flows are stored (main: secrets.ts). Only
 * `flowStorage` seals and opens them: everything else has them as they are. A browser has no key to
 * keep from its own page, so there they're stored as typed.
 */
import { scrubTextSecrets } from '@/utils/secretControls'
import { getConnectionManager } from '.' // its entry, which knows the protocols (and so which fields are secret)
import { secretsOf } from './exportSecrets'
import { isEntries } from './redactSecrets'
import type { BaseConnectionConfig } from './types'

interface SecretsApi {
  seal(texts: string[]): Promise<(string | null)[]>
  open(sealed: string[]): Promise<(string | null)[]>
}
const api = (): SecretsApi | undefined => (globalThis.window as { electronAPI?: { secrets?: SecretsApi } } | undefined)?.electronAPI?.secrets

/** `without` is what's left of a text with its login taken out: what to go on with if it can't be opened. */
interface Sealed { $sealed: string; without: string }
const isSealed = (v: unknown): v is Sealed => isEntries(v) && typeof v.$sealed === 'string'

type Fields = Record<string, unknown>
/** One value, in a copy that can be written to. */
interface Place { key: string; holder: Fields; name: string }

/** The answers, or none of them: a save goes on without the key, as it does where there is none. */
const answers = (asked: Promise<(string | null)[]>) => asked.catch((e: unknown) => {
  console.warn('[Connections] The system\'s key could not be used:', e)
  return [] as (string | null)[]
})

const secretsIn = (config: BaseConnectionConfig) => secretsOf(config, getConnectionManager().getType(config.protocol))

const copy = (configs: readonly BaseConnectionConfig[]) => structuredClone(configs) as unknown as Fields[]
const place = (config: Fields, holder: Fields, ...path: string[]): Place => ({ key: JSON.stringify([config.id, ...path]), holder, name: path.at(-1)! })

/** Sealed values this computer couldn't open (a profile from another one), so that a save doesn't lose them. */
const unopened = new Map<string, Sealed>()

/** Copies of `configs` to store, each secret sealed where it can be. */
export async function sealConnections(configs: BaseConnectionConfig[]): Promise<BaseConnectionConfig[]> {
  const secrets = api()
  if (!secrets) return configs
  const out = copy(configs)
  const places = out.flatMap((config) => {
    const typed = config as unknown as BaseConnectionConfig
    return secretsIn(typed).map(({ field, header, kind }) => ({
      ...(header ? place(config, config[field] as Fields, field, header) : place(config, config, field)),
      kind,
    }))
  })
  const sealed = places.length ? await answers(secrets.seal(places.map((p) => String(p.holder[p.name])))) : []
  places.forEach(({ holder, name, kind }, i) => {
    const text = sealed[i]
    if (text) holder[name] = { $sealed: text, without: kind === 'field' ? '' : scrubTextSecrets(String(holder[name])).text } satisfies Sealed
  })
  // One that couldn't be opened goes back as it was, unless something else was put there since.
  for (const config of out) {
    for (const [field, value] of Object.entries(config)) {
      const at = isEntries(value) && !isSealed(value) ? Object.keys(value).map((name) => place(config, value, field, name)) : [place(config, config, field)]
      for (const p of at) {
        const kept = unopened.get(p.key)
        if (kept && p.holder[p.name] === kept.without) p.holder[p.name] = kept
      }
    }
  }
  return out as unknown as BaseConnectionConfig[]
}

/** Whether stored connections still have a secret as it was typed: from before they were sealed. */
export function hasUnsealed(stored: readonly BaseConnectionConfig[]): boolean {
  return !!api() && stored.some((config) => secretsIn(config).some(({ field, header }) => {
    const value = (config as unknown as Fields)[field]
    return !isSealed(value) && !(header && isSealed((value as Fields)[header]))
  }))
}

/** Copies of stored connections with their secrets as they were typed. */
export async function openConnections(configs: BaseConnectionConfig[]): Promise<BaseConnectionConfig[]> {
  const secrets = api()
  if (!secrets) return configs
  const out = copy(configs)
  const places = out.flatMap((config) => Object.entries(config).flatMap(([field, value]): Place[] => {
    if (isSealed(value)) return [place(config, config, field)]
    return isEntries(value) ? Object.keys(value).filter((name) => isSealed(value[name])).map((name) => place(config, value, field, name)) : []
  }))
  if (!places.length) return configs
  const opened = await answers(secrets.open(places.map((p) => (p.holder[p.name] as Sealed).$sealed)))
  places.forEach(({ key, holder, name }, i) => {
    const sealed = holder[name] as Sealed
    if (typeof opened[i] === 'string') unopened.delete(key)
    else {
      unopened.set(key, sealed)
      console.warn(`[Connections] A saved secret can't be opened on this computer: ${key}. Type it again.`)
    }
    holder[name] = opened[i] ?? sealed.without
  })
  return out as unknown as BaseConnectionConfig[]
}
