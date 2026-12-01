/**
 * Which controls hold a secret (a password, token or key the person typed): by id, or a control
 * that shows as a password field. A leaf, so the agent tools, presets and scenes share one rule.
 */
import type { ControlDefinition } from '@/stores/nodes'

export const SECRET_ID_RE = /pass(word|phrase)|token|secret|api[-_]?key|private[-_]?key/i

export function isSecretControl(c: Pick<ControlDefinition, 'id' | 'props'>): boolean {
  return SECRET_ID_RE.test(c.id) || (c.props as { type?: string } | undefined)?.type === 'password'
}
