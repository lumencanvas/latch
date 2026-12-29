/**
 * Secret redaction for connection configs (SECURITY_MODEL — credential safety).
 *
 * The broker holds connection configs that include secrets (MQTT `password`, clasp
 * `token`). Node-RED's lesson: never hand those secrets out through the normal API —
 * it masks password-typed fields (`__PWRD__`) and only the runtime, internally, sees the
 * real value. This mirrors that: `ConnectionManager`'s PUBLIC read API + events return
 * configs with secret fields replaced by {@link REDACTED_SECRET}; only the internal
 * `connect()`/persistence paths read the raw value. On update, a field still equal to the
 * placeholder means "leave the stored secret unchanged" — so a UI that round-trips a
 * redacted config can't accidentally erase a saved secret.
 *
 * Scope: this stops the credential flowing through the public API + reactive UI state. Note
 * the shareable `.latch` file already carries NO connection configs (only local IndexedDB
 * does), so sharing a flow never leaks a secret. The remaining residual is that a
 * Worker-isolated executor is the only true boundary against ambient access by a malicious
 * community node. See `docs/agents/plans/SECURITY_MODEL_IMPL_2026-07-01.md`.
 */

import type { BaseConnectionConfig, ConnectionTypeDefinition } from './types'
import { REDACTED_SECRET, secretPlaces, valueAt, withValueAt } from './secretPlaces'

export { REDACTED_SECRET }

/** A copy of `config` with every secret the editors hide replaced by the placeholder. */
export function redactConfig<T extends BaseConnectionConfig>(config: T, typeDef: ConnectionTypeDefinition | undefined): T {
  return secretPlaces(config, typeDef).filter((p) => p.hidden)
    .reduce((out, { path }) => withValueAt(out, path, REDACTED_SECRET), { ...config })
}

/**
 * Merge `updates` onto `existing`, but for any secret left at the placeholder (the caller
 * round-tripped a redacted config without changing it), keep the stored one instead of
 * overwriting it. A placeholder with nothing stored for it is left out: it must never be sent.
 */
export function mergePreservingSecrets<T extends BaseConnectionConfig>(
  existing: T,
  updates: Partial<T>,
  typeDef: ConnectionTypeDefinition | undefined
): T {
  const merged = { ...existing, ...updates }
  return secretPlaces(merged, typeDef).filter(({ path }) => valueAt(merged, path) === REDACTED_SECRET)
    .reduce((out, { path }) => withValueAt(out, path, valueAt(existing, path)), merged)
}
