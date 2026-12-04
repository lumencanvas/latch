/** Avatar's pure parts: the licence line, the status line, the parts to hide and its expression names. */

export interface VrmInfo {
  title: string
  authors: string
  licence: string
}

export interface Verdict {
  ok: boolean
  needsConfirm?: boolean
  reason?: string
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** Title, authors and licence from a VRM's metadata, 1.0 (`name`, `authors`) or 0.x (`title`, `author`). */
export function vrmInfo(meta: unknown): VrmInfo {
  const m = (meta && typeof meta === 'object' ? meta : {}) as Record<string, unknown>
  const authors = Array.isArray(m.authors) ? m.authors.map(str).filter(Boolean).join(', ') : str(m.author)
  return {
    title: str(m.name) || str(m.title),
    authors,
    licence: str(m.licenseName) || str(m.licenseUrl) || str(m.otherLicenseUrl),
  }
}

/**
 * What the node says about the model's licence. Only VRM files carry one; the verdict says whether
 * the file's own terms let it be shared (put on the web with a flow, for instance).
 */
export function licenceLine(format: string, info: VrmInfo | null, verdict: Verdict | null): string {
  if (format !== 'vrm' || !info) return 'No licence in this file: use it as its source allows.'
  const who = info.authors ? `${info.title || 'Untitled'} by ${info.authors}` : info.title || 'Untitled'
  const licence = info.licence ? `Licence: ${info.licence}.` : 'Licence: not stated.'
  const reason = verdict?.reason?.trim().replace(/\.+$/, '')
  const share = verdict?.ok
    ? 'May be shared.'
    : verdict?.needsConfirm
      ? 'Check its licence before sharing.'
      : `Not for sharing${reason ? `: ${reason}` : ''}.`
  return `${who}. ${licence} ${share}`
}

export function statusLine(s: { loading: boolean; error: string; format?: string; dialect?: string }): string {
  if (s.error) return s.error
  if (s.loading) return 'Loading…'
  if (!s.format) return 'Choose a model file or give a URL'
  const kind = s.format.toUpperCase()
  const d = s.dialect?.toLowerCase()
  return d && d !== 'unknown' && d !== s.format.toLowerCase() ? `${kind} · ${s.dialect}` : kind
}

/** Part names to hide, from a comma- or line-separated list, any case. */
export function namesToHide(text: string): Set<string> {
  return new Set(
    text
      .split(/[,\n]/)
      .map((n) => n.trim().toLowerCase())
      .filter(Boolean),
  )
}

/**
 * The expressions an avatar can show, by name: a VRM's own (happy, aa, blink…, and custom ones), or
 * the VRM presets a plain model's morphs were matched to. Speech Actions limits mood tags to these.
 */
export function expressionNames(avatar: { vrm?: { vrm?: unknown } | null; expressions?: unknown }): string[] {
  const manager = (avatar.vrm?.vrm as { expressionManager?: { expressions?: Array<{ expressionName?: unknown }> } } | undefined)?.expressionManager
  if (manager?.expressions) return manager.expressions.map((e) => String(e.expressionName ?? '')).filter(Boolean)
  const found = (avatar.expressions as { found?: Record<string, unknown> } | undefined)?.found
  return found ? Object.keys(found) : []
}
