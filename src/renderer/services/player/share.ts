/**
 * Sharing a flow as a player (roadmap decision 8′): a link to `latch.design/play#…` with the flow
 * in the fragment, or a small HTML file that opens that link. Either way the flow travels with the
 * link or the file and is never uploaded, and its secrets (passwords, tokens, API keys) are always
 * left out (8′c), whatever the author would choose for an ordinary export.
 */
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { isElectron } from '@/utils/platform'
import { PLAYER_PATH } from '@/player/route'
import { encodePayload, LONG_LINK_CHARS, MAX_LINK_CHARS } from './payload'
import { scrubTextSecrets } from '@/utils/secretControls'
import { CODE_NODE_TYPES, isCodeNodeType } from '@/services/security/flowTrust'

/** Where links made in the desktop app (or anywhere not served over http) point. */
export const PUBLIC_ORIGIN = 'https://latch.design'

export function playerOrigin(): string {
  if (isElectron() || typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return PUBLIC_ORIGIN
  return location.origin
}

export interface PlayerShare {
  name: string
  url: string
  /** Past what browsers open: can't be shared as a link or file. */
  tooLong: boolean
  /** Long enough that some chat apps cut it: the file is safer. */
  long: boolean
  /** Nodes whose file comes from this library (not a web address): it doesn't travel. */
  filesLeftBehind: string[]
  /** No Main Output: the player shows only the Control Panel. */
  noOutput: boolean
  /** Credentials taken out of text settings (logins in addresses, key parameters, headers). */
  scrubbed: number
  /** Code nodes travel as written: keys typed into code can't be found and stay. */
  codeNodes: number
}

interface NodeLike { type: string; controls?: Record<string, unknown> }
interface FlowLike {
  nodes?: NodeLike[]
  presets?: Record<string, Array<{ values?: Record<string, unknown> }>>
  scenes?: Array<{ values?: Record<string, Record<string, unknown>> }>
}
type DocLike = { flow?: FlowLike; exportedFlows?: Array<{ flow?: FlowLike }> }

const flowsOf = (doc: DocLike): FlowLike[] =>
  (doc.exportedFlows ? doc.exportedFlows.map((d) => d.flow) : [doc.flow]).filter((f): f is FlowLike => !!f)

/** Take credentials out of every text value (node settings, presets, scenes), but not code. */
function scrubDoc(doc: DocLike): number {
  let count = 0
  const scrub = (values: Record<string, unknown> | undefined, skip?: string) => {
    for (const [k, v] of Object.entries(values ?? {})) {
      if (typeof v !== 'string' || k === skip) continue
      const r = scrubTextSecrets(v)
      if (r.count) {
        values![k] = r.text
        count += r.count
      }
    }
  }
  for (const f of flowsOf(doc)) {
    for (const n of f.nodes ?? []) scrub(n.controls, isCodeNodeType(n.type) ? CODE_NODE_TYPES[n.type].codeKey : undefined)
    for (const list of Object.values(f.presets ?? {})) for (const p of list ?? []) scrub(p.values)
    for (const sc of f.scenes ?? []) for (const values of Object.values(sc.values ?? {})) scrub(values)
  }
  return count
}

export function makePlayerShare(flowId: string): PlayerShare | null {
  const flows = useFlowsStore()
  const flow = flows.getFlowById(flowId)
  if (!flow) return null
  // Secrets never travel (8′c): password and key settings blanked, then credentials in any text.
  const doc = JSON.parse(flows.exportFlow(flowId, { secrets: 'remove' })) as DocLike
  const scrubbed = scrubDoc(doc)
  const url = `${playerOrigin()}${PLAYER_PATH}#${encodePayload(JSON.stringify(doc))}`
  const getDef = useNodesStore().getDefinition
  const left = new Set<string>()
  const nodes = flowsOf(doc).flatMap((f) => f.nodes ?? [])
  for (const n of nodes) {
    const def = getDef(n.type)
    for (const c of def?.controls ?? []) {
      const v = n.controls?.[c.id]
      if (c.type === 'asset-picker' && typeof v === 'string' && v && !/^(https?:|data:)/i.test(v)) left.add(def!.name)
    }
  }
  return {
    name: flow.name,
    url,
    tooLong: url.length > MAX_LINK_CHARS,
    long: url.length > LONG_LINK_CHARS,
    filesLeftBehind: [...left],
    noOutput: !nodes.some((n) => n.type === 'main-output'),
    scrubbed,
    codeNodes: nodes.filter((n) => isCodeNodeType(n.type)).length,
  }
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/**
 * The player file: plain HTML with no script (its policy allows none), which opens the link. The
 * flow is inside the link, so the file is the flow; it needs latch.design to play.
 */
export function launcherHtml(name: string, url: string): string {
  if (!/^https?:\/\/[A-Za-z0-9.:[\]-]+\/play#[0-9]+\.[A-Za-z0-9_-]+$/.test(url)) throw new Error('Not a player link')
  const title = escapeHtml(name || 'A LATCH flow')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0; url=${url}">
<title>${title} · LATCH</title>
<style>
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #111; color: #eee; font: 15px/1.5 ui-monospace, Menlo, monospace; }
main { max-width: 34rem; padding: 2rem; }
a { color: #6cf; }
small { color: #999; }
</style>
</head>
<body>
<main>
<h1>${title}</h1>
<p>Opening in LATCH… If nothing happens, <a href="${url}">play it on latch.design</a>.</p>
<p><small>This file holds a LATCH flow. It plays in your browser at latch.design: the flow stays in this file and its link and is never uploaded. Nothing runs until you press Start.</small></p>
</main>
</body>
</html>
`
}

function notes(s: PlayerShare): string {
  const parts = [s.scrubbed
    ? `Passwords and keys are left out, including ${s.scrubbed} found in addresses or headers.`
    : 'Passwords and keys in their settings are left out.']
  if (s.codeNodes) parts.push('Code travels as written: check it for keys before you send this.')
  if (s.filesLeftBehind.length) parts.push(`Files from your library don't travel (${s.filesLeftBehind.join(', ')}): use web addresses for them.`)
  if (s.noOutput) parts.push('It has no Main Output, so the player shows only its Control Panel.')
  return parts.join(' ')
}

const TOO_LONG = 'This flow is too large for a player link: it probably holds large pictures or sounds. Put them on the web and use their addresses.'

/** Copy the player link to the clipboard. */
export async function copyPlayerLink(flowId: string): Promise<boolean> {
  const ui = useUIStore()
  const s = makePlayerShare(flowId)
  if (!s) return false
  if (s.tooLong) {
    ui.notify(TOO_LONG, 'error', 10000)
    return false
  }
  try {
    await navigator.clipboard.writeText(s.url)
  } catch {
    ui.notify('Could not copy to the clipboard. Use Export Player File instead.', 'error')
    return false
  }
  const lead = s.long
    ? 'Player link copied. It is long: if a chat app cuts it, send the player file instead.'
    : 'Player link copied: anyone with it can play this flow.'
  ui.notify(`${lead} ${notes(s)}`, 'success', 10000)
  return true
}

/** Download the player file (`<name>.html`). */
export function exportPlayerFile(flowId: string): boolean {
  const ui = useUIStore()
  const s = makePlayerShare(flowId)
  if (!s) return false
  if (s.tooLong) {
    ui.notify(TOO_LONG, 'error', 10000)
    return false
  }
  const blob = new Blob([launcherHtml(s.name, s.url)], { type: 'text/html' })
  const href = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = href
  a.download = `${s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'flow'}.html`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(href)
  ui.notify(`Player file saved: open it to play, or send it. ${notes(s)}`, 'success', 10000)
  return true
}
