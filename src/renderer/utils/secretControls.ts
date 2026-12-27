/**
 * Which controls hold a secret (a password, token or key the person typed): by id, or a control
 * that shows as a password field. A leaf, so the agent tools, presets and scenes share one rule.
 */
import type { ControlDefinition, NodeDefinition } from '@/stores/nodes'

// `token` as a word of its own (token, accessToken, API_TOKEN), not a count: maxTokens is a length
// limit, and leaving it out of a file broke every exported LLM node.
export const SECRET_ID_RE = /pass(word|phrase)|token(?![a-z])|secret|api[-_]?key|private[-_]?key/i

export function isSecretControl(c: Pick<ControlDefinition, 'id' | 'props'>): boolean {
  return SECRET_ID_RE.test(c.id) || (c.props as { type?: string } | undefined)?.type === 'password'
}

export type SecretFlow = {
  id?: string
  name?: string
  nodes?: Array<{ id?: string; type: string; controls?: Record<string, unknown> }>
  presets?: Record<string, Array<{ name?: string; values?: Record<string, unknown> }>>
  scenes?: Array<{ id?: string; name?: string; values?: Record<string, Record<string, unknown>> }>
}
type SecretLayout = { nodes?: Record<string, { label?: string } | undefined> }
export type SecretDoc = { flow?: SecretFlow; layout?: SecretLayout; exportedFlows?: Array<{ flow?: SecretFlow; layout?: SecretLayout }> }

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


// ── Choosing which secrets your own export carries (decision 28) ─────────────

/** One value in a flow file that holds a secret: a row of the export prompt's list. */
export interface DocSecret {
  /** Which value it is (flow, node or preset or scene, control): what the person's choice is keyed by. */
  key: string
  flowName: string
  /** The node holding it; a preset or a scene says so (`Scene “Drop” · HTTP Request`). */
  where: string
  /** The control's label. */
  control: string
  /** A password-type field (empty in the copy when left out), or credentials in text (cut out of it). */
  kind: 'field' | 'in text'
  /** The value with its secrets masked; never the secret itself. */
  preview: string
}

export const MASK = '•••'
type GetDef = (type: string) => NodeDefinition | undefined
type CodeKeyOf = (type: string) => string | undefined
type SecretValue = Omit<DocSecret, 'preview'> & { values: Record<string, unknown>; id: string }

/**
 * Visit every value in a flow file that holds a secret, once each: a password, token or key
 * field (`isSecretControl`), or else text carrying credentials (`scrubTextSecrets`), but never a
 * code node's source. In node settings, presets and scenes, in every flow of the file.
 */
function eachSecretValue(doc: SecretDoc, getDef: GetDef, codeKeyOf: CodeKeyOf, visit: (s: SecretValue) => void): void {
  for (const d of [doc, ...(doc.exportedFlows ?? [])]) {
    const flow = d?.flow
    if (!flow) continue
    const flowId = flow.id ?? ''
    const flowName = flow.name ?? ''
    const typeOf = new Map((flow.nodes ?? []).map((n) => [n.id, n.type]))
    const nodeLabel = (id: string | undefined, type: string | undefined) =>
      (id ? d.layout?.nodes?.[id]?.label : undefined) || (type ? getDef(type)?.name : undefined) || type || 'A node'
    const each = (values: Record<string, unknown> | undefined, type: string | undefined, where: string, place: unknown[]) => {
      if (!values || typeof values !== 'object') return
      const def = type ? getDef(type) : undefined
      const codeKey = type ? codeKeyOf(type) : undefined
      for (const id of Object.keys(values)) {
        const v = values[id]
        if (v === '' || v == null) continue
        const c = def?.controls.find((x) => x.id === id) ?? { id }
        let kind: DocSecret['kind'] | undefined
        if (isSecretControl(c)) kind = 'field'
        else if (typeof v === 'string' && id !== codeKey && id !== 'code' && scrubTextSecrets(v).count) kind = 'in text'
        if (!kind) continue
        const control = (c as { label?: string }).label || id
        visit({ key: JSON.stringify([flowId, ...place, id]), flowName, where, control, kind, values, id })
      }
    }
    for (const n of flow.nodes ?? []) each(n.controls, n.type, nodeLabel(n.id, n.type), ['node', n.id])
    for (const [type, list] of Object.entries(flow.presets ?? {})) {
      ;(Array.isArray(list) ? list : []).forEach((p, i) =>
        each(p?.values, type, `${getDef(type)?.name ?? type} preset “${p?.name ?? i + 1}”`, ['preset', type, i]))
    }
    ;(Array.isArray(flow.scenes) ? flow.scenes : []).forEach((sc, i) => {
      for (const [nodeId, row] of Object.entries(sc?.values ?? {})) {
        const type = typeOf.get(nodeId)
        each(row, type, `Scene “${sc?.name ?? i + 1}” · ${nodeLabel(nodeId, type)}`, ['scene', sc?.id ?? i, nodeId])
      }
    })
  }
}

/** A one-line, masked look at a value, short enough for a list row. */
function previewOf(s: SecretValue): string {
  if (s.kind === 'field') return MASK
  const t = scrubTextSecrets(String(s.values[s.id]), MASK).text.replace(/\s+/g, ' ').trim()
  return t.length > 72 ? `${t.slice(0, 44)}…${t.slice(-27)}` : t
}

/** Every value in a flow file that holds a secret, for the export prompt to list. */
export function listDocSecrets(doc: SecretDoc, getDef: GetDef, codeKeyOf: CodeKeyOf): DocSecret[] {
  const out: DocSecret[] = []
  eachSecretValue(doc, getDef, codeKeyOf, (s) => {
    out.push({ key: s.key, flowName: s.flowName, where: s.where, control: s.control, kind: s.kind, preview: previewOf(s) })
  })
  return out
}

/**
 * Leave secrets out of a flow file, in place, except the values whose keys are in `keep`: a
 * password field is emptied (whoever opens it types their own), credentials in text are cut out
 * and the rest of the text stays. Code is never touched. Returns how many values it changed.
 */
export function leaveOutDocSecrets(doc: SecretDoc, getDef: GetDef, codeKeyOf: CodeKeyOf, keep?: ReadonlySet<string>): number {
  let n = 0
  eachSecretValue(doc, getDef, codeKeyOf, (s) => {
    if (keep?.has(s.key)) return
    s.values[s.id] = s.kind === 'field' ? '' : scrubTextSecrets(String(s.values[s.id])).text
    n++
  })
  return n
}
