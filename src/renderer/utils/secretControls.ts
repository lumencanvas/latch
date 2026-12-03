/**
 * Which controls hold a secret (a password, token or key the person typed): by id, or a control
 * that shows as a password field. A leaf, so the agent tools, presets and scenes share one rule.
 */
import type { ControlDefinition, NodeDefinition } from '@/stores/nodes'

export const SECRET_ID_RE = /pass(word|phrase)|token|secret|api[-_]?key|private[-_]?key/i

export function isSecretControl(c: Pick<ControlDefinition, 'id' | 'props'>): boolean {
  return SECRET_ID_RE.test(c.id) || (c.props as { type?: string } | undefined)?.type === 'password'
}

export type SecretFlow = {
  nodes?: Array<{ id?: string; type: string; controls?: Record<string, unknown> }>
  presets?: Record<string, Array<{ values?: Record<string, unknown> }>>
  scenes?: Array<{ values?: Record<string, Record<string, unknown>> }>
}
export type SecretDoc = { flow?: SecretFlow; exportedFlows?: Array<{ flow?: SecretFlow }> }

/**
 * Visit every secret value set in a flow file (a single document, or a flow with its subflows), in
 * node controls and in presets and scenes (saved values of controls). `visit` may replace it by
 * returning a value; returning undefined leaves it.
 */
function eachSecret(doc: SecretDoc, getDef: (type: string) => NodeDefinition | undefined, visit: (v: unknown) => unknown): void {
  const each = (values: Record<string, unknown> | undefined, type: string | undefined) => {
    if (!values || typeof values !== 'object') return
    const def = type ? getDef(type) : undefined
    for (const key of Object.keys(values)) {
      const c = def?.controls.find((d) => d.id === key) ?? { id: key }
      if (!isSecretControl(c) || values[key] === '' || values[key] == null) continue
      const next = visit(values[key])
      if (next !== undefined) values[key] = next
    }
  }
  for (const flow of [doc.flow, ...(doc.exportedFlows ?? []).map((d) => d?.flow)]) {
    if (!flow) continue
    const typeOf = new Map((flow.nodes ?? []).map((n) => [n.id, n.type]))
    for (const n of flow.nodes ?? []) each(n.controls, n.type)
    for (const [type, list] of Object.entries(flow.presets ?? {})) for (const p of Array.isArray(list) ? list : []) each(p?.values, type)
    for (const sc of Array.isArray(flow.scenes) ? flow.scenes : []) {
      for (const [nodeId, row] of Object.entries(sc?.values ?? {})) each(row, typeOf.get(nodeId))
    }
  }
}

/** Replace every secret set in a flow file with `replacement`, in place. */
export function replaceDocSecrets(doc: SecretDoc, getDef: (type: string) => NodeDefinition | undefined, replacement: unknown): void {
  eachSecret(doc, getDef, () => replacement)
}

/** How many secrets a flow file holds. */
export function countDocSecrets(doc: SecretDoc, getDef: (type: string) => NodeDefinition | undefined): number {
  let n = 0
  eachSecret(doc, getDef, () => { n++; return undefined })
  return n
}

// ── Secrets inside text ──────────────────────────────────────────────────────

/** `scheme://user:password@host`: the credentials part. */
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#@"'<>]+@/gi
/** A query parameter that carries a key (`?api_key=…`, `&token=…`, `&sig=…`). */
// Not a template placeholder (`key={{apiKey}}`): that's where the person fills in their own.
const QUERY_SECRET = /([?&](?:api[-_]?key|apikey|key|token|access[-_]?token|auth|secret|client[-_]?secret|password|pass|pwd|sig|signature|appid)=)(?!\{\{)[^&#\s"'<>]+/gi
/** Webhook addresses whose secret is the path itself (Slack, Discord). */
const WEBHOOK = /\bhttps?:\/\/(?:hooks\.slack\.com\/services|(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks)\/[^\s"'<>]+/gi
/** An Authorization header's value, or a bare bearer token. */
const AUTH_HEADER = /(authorization["']?\s*[:=]\s*["']?)(?:(bearer|basic|token)\s+)?(?!\{\{)[^\s"',}]+/gi
// Token-shaped: a digit or a dot in it ("ring bearer ceremonies" is prose).
const BEARER = /\b(bearer\s+)(?=[a-z0-9._~+/-]*[0-9.])[a-z0-9._~+/-]{8,}=*/gi

/**
 * Text with the credentials it carries taken out: logins in web addresses, key-like query
 * parameters, webhook addresses, Authorization headers and bearer tokens. For what travels in a
 * player link (decision 8′c), where a password field isn't the only place a key can be.
 */
export function scrubTextSecrets(text: string, mask = ''): { text: string; count: number } {
  let count = 0
  const out = text
    .replace(WEBHOOK, (m) => { count++; return m.replace(/(services|webhooks)\/.*/i, `$1/${mask}`) })
    .replace(URL_USERINFO, (_m, scheme: string) => { count++; return mask ? `${scheme}${mask}@` : scheme })
    .replace(QUERY_SECRET, (_m, name: string) => { count++; return `${name}${mask}` })
    .replace(AUTH_HEADER, (_m, name: string, kind?: string) => { count++; return `${name}${kind ? `${kind} ` : ''}${mask}` })
    .replace(BEARER, (_m, b: string) => { count++; return `${b}${mask}` })
  return { text: out, count }
}

/**
 * Take credentials out of every text value of a flow file, in place (node settings, presets and
 * scenes), but not a code node's source (`codeKeyOf`: code travels as written). Returns how many it
 * found; `count: true` only counts. Password fields are `replaceDocSecrets`' job; this covers a key
 * typed into a URL, a header or a webhook address.
 */
export function scrubDocTextSecrets(doc: SecretDoc, codeKeyOf: (type: string) => string | undefined, opts: { count?: boolean; mask?: string } = {}): number {
  let found = 0
  const scrub = (values: Record<string, unknown> | undefined, skip?: string) => {
    for (const [k, v] of Object.entries(values ?? {})) {
      if (typeof v !== 'string' || k === skip || k === 'code') continue // code (a Shader's GLSL too) travels as written
      const r = scrubTextSecrets(v, opts.mask)
      if (!r.count) continue
      found += r.count
      if (!opts.count) values![k] = r.text
    }
  }
  const flows = (doc.exportedFlows ? doc.exportedFlows.map((d) => d.flow) : [doc.flow]).filter((f): f is SecretFlow => !!f)
  for (const f of flows) {
    for (const n of f.nodes ?? []) scrub(n.controls, codeKeyOf(n.type))
    for (const list of Object.values(f.presets ?? {})) for (const p of list ?? []) scrub(p.values)
    for (const sc of f.scenes ?? []) for (const values of Object.values(sc.values ?? {})) scrub(values)
  }
  return found
}

