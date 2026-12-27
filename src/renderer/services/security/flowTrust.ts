/**
 * Import trust-prompt (SECURITY_MODEL — the boundary for UNTRUSTED flow files).
 *
 * Function / Expression nodes run their stored source IN-PROCESS via `new Function`
 * (packages/engine-ts/src/executors/code.ts). The preamble there is defense-in-depth, not a sandbox, so a
 * `.latch`/`.json` file someone sent you could carry code that reads your storage or talks
 * to the network. Before such a file is imported, the user is shown what it contains and
 * chooses:
 *
 *  - `disable` (the default / safe choice) — import, but every code node is stamped
 *    `_codeDisabled: true` and its executor refuses to compile or run it;
 *  - `trust`   — import as-is and run the code;
 *  - `cancel`  — don't import.
 *
 * The flag persists with the node (it's ordinary node data), so a disabled node stays
 * disabled across autosave/reload until the user explicitly enables it (Function node
 * "Enable code" button / editing the code / `flowsStore.enableNodeCode`).
 *
 * The user's OWN flows never pass through here: autosave/IndexedDB restore pushes
 * persisted flows straight into the store (usePersistence), and the bundled starter
 * flow is first-party. Only the import-from-file path prompts.
 *
 * Like `capabilityGrants`, the UI is an INJECTED resolver so this stays dependency-free;
 * the default resolver (no modal mounted, tests) chooses `disable` — secure by default.
 */
import { describeCapabilities, formatCapabilityConsent, type CapabilityManifestLike } from './capabilities'

/** Node types whose stored source is executed as JavaScript. */
export const CODE_NODE_TYPES: Readonly<Record<string, { codeKey: string; what: string }>> = Object.freeze({
  function: { codeKey: 'code', what: 'runs custom JavaScript' },
  expression: { codeKey: 'expression', what: 'evaluates a JavaScript expression' },
  'audio-code': { codeKey: 'code', what: 'runs custom JavaScript on the audio' },
  // Not JavaScript, but its goal steers an AI that changes the flow: held back the same way.
  agent: { codeKey: 'goal', what: 'runs an AI agent toward the goal written on it, which can change this flow' },
})

/** Node data flag that blocks a code node's executor from compiling/running its source. */
export const CODE_DISABLED_KEY = '_codeDisabled'

/** Keys a node's own controls may never name: what makes a node what it is. */
const NOT_A_CONTROL = new Set([
  'nodeType', 'label', 'definition',
  // Internal data keys. Not every `_` id: a Subflow node's parameters are named by its port ids,
  // nanoids, which can start with `_`.
  '_codeDisabled', '_dynamicControls', '_dynamicInputs', '_dynamicOutputs', '_unknownType', '_savedVersion',
])

/**
 * A node's own controls (`_dynamicControls`: a Shader's uniforms, a Subflow node's parameters), as
 * they may be shown, exposed, mapped and written. They come from the node's data, so from an
 * imported file or a share link: one named like an internal key (`_codeDisabled`), a code node's
 * source, or `nodeType` would let a slider or a menu in someone else's flow switch their code on,
 * replace it, or turn a node into a code node, past the import trust prompt.
 */
export function safeDynamicControls<T>(nodeType: unknown, list: unknown): T[] {
  if (!Array.isArray(list)) return []
  const codeKey = codeKeyOf(nodeType)
  return list.filter((c): c is T => {
    const id = c && typeof c === 'object' ? (c as { id?: unknown }).id : undefined
    return typeof id === 'string' && id !== codeKey && !NOT_A_CONTROL.has(id)
  })
}

/** An internal node-data key no control may be (`_codeDisabled`, `nodeType`…). */
export function isInternalKey(id: string): boolean {
  return NOT_A_CONTROL.has(id)
}

export function isCodeNodeType(type: string): boolean {
  return Object.prototype.hasOwnProperty.call(CODE_NODE_TYPES, type)
}

/** The control holding a code node's source (`CODE_NODE_TYPES`); undefined for any other type. */
export function codeKeyOf(type: unknown): string | undefined {
  return typeof type === 'string' && isCodeNodeType(type) ? CODE_NODE_TYPES[type].codeKey : undefined
}

export interface CodeNodeEntry {
  flowName: string
  nodeId: string
  type: string
  /** What the node does with its source ("runs custom JavaScript"). */
  what: string
  /** First line(s) of the source, trimmed, for the prompt preview. */
  preview: string
}

export interface FlowTrustSummary {
  /** Code-bearing nodes (the reason the prompt is shown). */
  codeNodes: CodeNodeEntry[]
  /** Other things the flow's nodes can do (connections / hardware / models / GPU shaders / hosts). */
  capabilities: string[]
  /** Network hosts named in the flow's settings (its own and the nodes' defaults), lowercased. */
  hosts: string[]
  /**
   * The capabilities that reach the person or past the page: camera and microphone, the screen,
   * location, motion sensors, devices, chosen files and the network. A flow with any of these is
   * asked about even without code (decision 53): once the site holds a permission the browser no
   * longer asks, so a file someone sent could otherwise turn the camera on as it opens.
   */
  reach: string[]
}

/** Hardware capabilities that reach the person (`requires` keys; see HARDWARE_LABEL). */
const REACH_HARDWARE = new Set(['camera', 'screenCapture', 'geolocation', 'deviceMotion', 'serial', 'midi', 'bluetooth', 'webHid', 'fileSystemAccess'])

export type ImportTrustDecision = 'trust' | 'disable' | 'cancel'

/** Structural subset of a v2 flow document we need (no fileFormat import → no cycles). */
interface DocLike {
  flow: {
    name?: string
    nodes: ReadonlyArray<{ id: string; type: string; controls?: Record<string, unknown> }>
    /** `"node:port"` endpoints, as in the file format. */
    edges?: ReadonlyArray<{ to: string }>
  }
}

/** What summarizeFlowTrust reads from a definition (its capabilities, and its controls' defaults). */
export type TrustDefLike = CapabilityManifestLike & {
  name?: string
  controls?: ReadonlyArray<{ id: string; default?: unknown }>
  inputs?: ReadonlyArray<{ id: string }>
}

/** An input that takes where to connect: wired, the address is built while the flow runs. */
const ADDRESS_INPUT = /^(?:url|host|hostname|address|endpoint|server|broker)$/i
/** Nodes that write files to the computer (a download, or a file the viewer picks). */
const SAVES_FILES = new Set(['file-save', 'record-audio', 'record-video', 'midi-file-recorder'])

/** A URL with a network scheme anywhere in a setting. */
const URL_HOST = /\b(?:https?|wss?|mqtts?|tcp|udp|rtsp|osc(?:\.udp|\.tcp)?):\/\/(?:[^\s/?#@"'<>]*@)?(\[[0-9a-f:.]+\]|[^\s/?#:"'<>]+)/gi
/** Settings that hold a host by name (`broker`, `serverHost`, `relay`…), scheme or not. */
const HOST_CONTROL = /^(?:host|hostname|server|broker|address|ip|endpoint|relay)$|[a-z](?:Host|Hostname|Server|Broker|Address|Ip|IP|Endpoint|Relay)$/
/** A bare host: a name with a dot, localhost, or an IPv4 address (optionally with a port). */
const BARE_HOST = /^(localhost|(?:[a-z0-9-]+\.)+[a-z0-9-]+)(?::\d+)?$/i

/** Hosts a setting points at: URLs in any text, or the value of a host-like setting. */
export function hostsIn(controlId: string, value: unknown, into: Set<string>): void {
  if (typeof value !== 'string' || !value) return
  for (const m of value.matchAll(URL_HOST)) into.add(m[1].toLowerCase())
  const v = value.trim()
  if (HOST_CONTROL.test(controlId) && !v.includes('://')) {
    const bare = BARE_HOST.exec(v)
    if (bare) into.add(bare[1].toLowerCase())
  }
}

const MAX_HOSTS_LISTED = 6

function hostsLine(hosts: string[]): string {
  const shown = hosts.slice(0, MAX_HOSTS_LISTED).join(', ')
  const more = hosts.length - MAX_HOSTS_LISTED
  return `Connect to ${shown}${more > 0 ? ` and ${more} more` : ''}`
}

const PREVIEW_MAX = 160

function previewOf(src: unknown): string {
  if (typeof src !== 'string') return ''
  // Drop blank + pure `//` comment lines so the preview shows what actually runs.
  const lines = src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//'))
  const joined = lines.join(' ⏎ ')
  return joined.length > PREVIEW_MAX ? `${joined.slice(0, PREVIEW_MAX)}…` : joined
}

/**
 * Summarise what an imported set of flow documents can do. `getDef` resolves registry
 * definitions (their declared capabilities feed the "this flow can also" list).
 */
export function summarizeFlowTrust(
  docs: ReadonlyArray<DocLike>,
  getDef: (type: string) => TrustDefLike | undefined,
): FlowTrustSummary {
  const codeNodes: CodeNodeEntry[] = []
  const caps = new Set<string>()
  const reach = new Set<string>()
  const hosts = new Set<string>()
  const seenTypes = new Set<string>()
  let builtAddress = false
  let savesFiles = false
  for (const doc of docs) {
    const typeOf = new Map((doc.flow.nodes ?? []).map((n) => [n.id, n.type]))
    for (const e of doc.flow.edges ?? []) {
      const at = e.to.lastIndexOf(':')
      const port = e.to.slice(at + 1)
      const type = typeOf.get(e.to.slice(0, at))
      if (type && ADDRESS_INPUT.test(port) && getDef(type)?.inputs?.some((i) => i.id === port)) builtAddress = true
    }
    for (const n of doc.flow.nodes ?? []) {
      // Hosts: in what was saved, and in the defaults (flows don't save a setting left at its default).
      // A code node's own source isn't scanned: code can reach anywhere, which its prompt says.
      const codeKey = codeKeyOf(n.type)
      const saved = n.controls ?? {}
      for (const [id, v] of Object.entries(saved)) if (id !== codeKey) hostsIn(id, v, hosts)
      for (const c of getDef(n.type)?.controls ?? []) {
        if (c.id !== codeKey && !Object.prototype.hasOwnProperty.call(saved, c.id)) hostsIn(c.id, c.default, hosts)
      }

      const code = CODE_NODE_TYPES[n.type]
      if (code && Object.prototype.hasOwnProperty.call(CODE_NODE_TYPES, n.type)) {
        // An imported node that is ALREADY disabled carries no live code risk.
        if (!(n.controls && CODE_DISABLED_KEY in n.controls)) {
          codeNodes.push({
            flowName: doc.flow.name ?? 'Untitled',
            nodeId: n.id,
            type: n.type,
            what: code.what,
            preview: previewOf(n.controls?.[code.codeKey]),
          })
        }
      }
      if (SAVES_FILES.has(n.type)) savesFiles = true
      if (seenTypes.has(n.type)) continue
      seenTypes.add(n.type)
      if (n.type === 'shader') caps.add('Run custom GLSL shaders on your GPU')
      const def = getDef(n.type)
      if (def) {
        for (const line of formatCapabilityConsent(def)) caps.add(line)
        const d = describeCapabilities(def)
        // Each line as the full list words it, so the two lists read alike.
        for (const line of formatCapabilityConsent({ connections: def.connections })) reach.add(line)
        const touching = d.hardware.filter((h) => REACH_HARDWARE.has(h))
        for (const line of formatCapabilityConsent({ requires: touching as CapabilityManifestLike['requires'] })) reach.add(line)
      }
    }
  }
  const hostList = [...hosts].sort()
  if (hostList.length) {
    caps.add(hostsLine(hostList))
    reach.add(hostsLine(hostList))
  }
  if (builtAddress) {
    const line = 'Connect to addresses it builds while it runs (wired into a URL or host)'
    caps.add(line)
    reach.add(line)
  }
  if (savesFiles) caps.add('Save files to your computer')
  return { codeNodes, capabilities: [...caps], hosts: hostList, reach: [...reach] }
}

/** Whether the summary warrants the code prompt (executable code). */
export function needsTrustPrompt(s: FlowTrustSummary): boolean {
  return s.codeNodes.length > 0
}

/** Whether a file without code still warrants a prompt: it reaches the person or the network. */
export function needsReachPrompt(s: FlowTrustSummary): boolean {
  return s.codeNodes.length === 0 && s.reach.length > 0
}

let resolver: (summary: FlowTrustSummary) => Promise<ImportTrustDecision> = async () => 'disable'

/** Install the trust-prompt UX (ImportTrustModal on mount; an auto-decider in tests). */
export function setImportTrustResolver(fn: (summary: FlowTrustSummary) => Promise<ImportTrustDecision>): void {
  resolver = fn
}

/** Restore the secure default (no UI → open with code disabled). */
export function resetImportTrustResolver(): void {
  resolver = async () => 'disable'
}

/** Ask the user. A throwing/rejecting resolver fails CLOSED to `disable`. */
export async function requestImportTrust(summary: FlowTrustSummary): Promise<ImportTrustDecision> {
  try {
    const d = await resolver(summary)
    return d === 'trust' || d === 'cancel' ? d : 'disable'
  } catch {
    return 'disable'
  }
}
