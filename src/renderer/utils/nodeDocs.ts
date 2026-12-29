/**
 * The node reference in `docs/nodes/` (node parity plan, E6), generated from the definitions.
 *
 * Each `docs/nodes/<category>.md` keeps a hand-written intro above BEGIN_MARKER and any
 * hand-written sections below END_MARKER; everything between is rewritten from the node
 * definitions. Per-node notes that a definition can't express (implementation details, presets,
 * patterns) live inside the generated region in `<!-- notes: <id> -->` blocks and are carried over,
 * to the node's current category file if it moved. `README.md` gets the catalog between its own
 * markers. `tests/unit/docs/nodeDocs.test.ts` fails when a file is stale; `npm run docs:nodes`
 * rewrites them. Pure: no file or registry access here.
 */
import type { ControlDefinition, NodeDefinition, PortDefinition } from '@/stores/nodes'

export const BEGIN_MARKER =
  '<!-- BEGIN GENERATED NODES (npm run docs:nodes). Edit the node definitions, not this section. ' +
  'Hand-written notes for a node go in a "notes: <node id>" block, which is kept. -->'
export const END_MARKER = '<!-- END GENERATED NODES -->'
export const README_BEGIN = '<!-- BEGIN GENERATED CATALOG (npm run docs:nodes) -->'
export const README_END = '<!-- END GENERATED CATALOG -->'

export interface DocNode {
  definition: NodeDefinition
  deferred?: boolean
}

export interface DocCategory {
  id: string
  label: string
  icon: string
  color: string
}

export interface NodeDocsInput {
  nodes: readonly DocNode[]
  /** Every known category, in palette order. */
  categories: readonly DocCategory[]
  /** Current contents of docs/nodes, by file name (`visual.md`, `README.md`). */
  files: Readonly<Record<string, string | undefined>>
}

export interface NodeDocsOutput {
  files: Record<string, string>
  /** Notes blocks whose node no longer exists (dropped). */
  warnings: string[]
}

const NOTES_RE = /<!-- notes: ([\w.-]+) -->\n([\s\S]*?)\n?<!-- \/notes -->/g
const ID_ROW_RE = /\|\s*\*\*ID\*\*\s*\|\s*`([^`]+)`/
const GENERATED_SUBSECTIONS = new Set(['Info', 'Inputs', 'Outputs', 'Controls'])

/** GitHub's heading anchor. */
export function slugOf(heading: string): string {
  return heading.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-')
}

/** Text as Markdown shows it: a pattern's `<a b>` would be taken for an HTML tag, and vanish. */
function prose(text: string): string {
  return text.split(/(`[^`]*`)/).map((part, i) => (i % 2 ? part : part.replace(/<(?=[a-z/!?])/gi, '\\<'))).join('')
}

function cell(text: string): string {
  return prose(text).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim()
}

/** A default as it reads in a table: short values in code, long ones described. */
export function formatValue(value: unknown, controlType?: string): string {
  if (value === undefined || value === null) return '—'
  if (typeof value === 'string') {
    if ((controlType === 'code' && value !== '') || value.includes('\n')) {
      const lines = value.split('\n').length
      return `*(${controlType === 'code' ? 'code' : 'text'}, ${lines} line${lines === 1 ? '' : 's'})*`
    }
    if (value.length > 40 || value.includes('`')) return '*(long text)*'
    return value === '' ? '`""`' : `\`${value}\``
  }
  if (typeof value === 'number' || typeof value === 'boolean') return `\`${value}\``
  const json = JSON.stringify(value)
  if (json && json.length <= 40) return `\`${json}\``
  return Array.isArray(value) ? `*(${value.length} items)*` : '*(object)*'
}

function rangeOf(control: ControlDefinition): string {
  const p = control.props ?? {}
  const options = p.options
  if (Array.isArray(options) && options.length) {
    const values = options
      .map((o) => (o && typeof o === 'object' && 'value' in o ? String((o as { value: unknown }).value) : String(o)))
      .filter((v) => !v.startsWith('---')) // group separators (shader presets, BLE services)
    const shown = values.slice(0, 8).map((v) => `\`${v}\``).join(', ')
    return values.length > 8 ? `${shown}, … (${values.length})` : shown
  }
  const min = typeof p.min === 'number' ? p.min : undefined
  const max = typeof p.max === 'number' ? p.max : undefined
  if (min === undefined && max === undefined) return ''
  const span = `${min ?? '…'} – ${max ?? '…'}`
  return typeof p.step === 'number' ? `${span}, step ${p.step}` : span
}

function whenOf(control: Pick<ControlDefinition, 'when' | 'visibleWhen'>): string {
  const parts: string[] = []
  for (const [key, cond] of Object.entries(control.when ?? {})) {
    if (cond && typeof cond === 'object') {
      const c = cond as Record<string, unknown>
      if (Array.isArray(c.in)) parts.push(`\`${key}\` is ${c.in.map((v) => `\`${String(v)}\``).join(' or ')}`)
      else if ('ne' in c) parts.push(`\`${key}\` isn't \`${String(c.ne)}\``)
      else if ('gt' in c) parts.push(`\`${key}\` > ${String(c.gt)}`)
      else if ('lt' in c) parts.push(`\`${key}\` < ${String(c.lt)}`)
    } else {
      parts.push(`\`${key}\` is \`${String(cond)}\``)
    }
  }
  if (control.visibleWhen) parts.push(`\`${control.visibleWhen.controlId}\` is \`${String(control.visibleWhen.value)}\``)
  return parts.length ? ` Shown when ${parts.join(' and ')}.` : ''
}

function portTable(ports: readonly PortDefinition[]): string {
  if (!ports.length) return 'None.'
  const rows = ports.map((p) => {
    const desc = p.description && p.description !== p.label ? `${p.label}: ${p.description}` : p.label
    const extra = [p.required ? 'required' : '', p.multiple ? 'accepts several wires' : ''].filter(Boolean).join(', ')
    return `| \`${p.id}\` | \`${p.type}\` | ${cell(desc + (extra ? ` (${extra})` : '') + whenOf(p))} |`
  })
  return ['| Port | Type | Description |', '|------|------|-------------|', ...rows].join('\n')
}

function controlTable(controls: readonly ControlDefinition[]): string {
  if (!controls.length) return 'None.'
  const rows = controls.map((c) => {
    const desc = (c.description && c.description !== c.label ? `${c.label}: ${c.description}` : c.label) + whenOf(c)
    return `| \`${c.id}\` | \`${c.type}\` | ${formatValue(c.default, c.type)} | ${cell(rangeOf(c))} | ${cell(desc)} |`
  })
  return ['| Control | Type | Default | Range / options | Description |', '|---------|------|---------|-----------------|-------------|', ...rows].join('\n')
}

interface Located { node: DocNode; file: string; slug: string }

function linkTo(target: Located | undefined, fromFile: string, id: string): string {
  if (!target) return `\`${id}\``
  const href = target.file === fromFile ? `#${target.slug}` : `./${target.file}#${target.slug}`
  return `[${target.node.definition.name}](${href})`
}

function renderNode(entry: Located, byId: ReadonlyMap<string, Located>, notes: string | undefined): string {
  const d = entry.node.definition
  const out = [`## ${d.name}`, '', prose(d.description) || '*(no description)*']

  if (d.info) {
    out.push('', '### Info', '', prose(d.info.overview))
    if (d.info.tips?.length) out.push('', '**Tips:**', ...d.info.tips.map((t) => `- ${prose(t)}`))
    if (d.info.pairsWith?.length) {
      out.push('', `**Works well with:** ${d.info.pairsWith.map((id) => linkTo(byId.get(id), entry.file, id)).join(', ')}`)
    }
  }

  const props: [string, string][] = [
    ['ID', `\`${d.id}\``],
    ['Icon', `\`${d.icon}\``],
    ['Version', d.version],
    ['Platforms', d.platforms.join(', ')],
  ]
  if (d.alsoIn?.length) props.push(['Also listed in', d.alsoIn.map((c) => `[${c}](./${c}.md)`).join(', ')])
  if (d.requires?.length) props.push(['Requires', d.requires.map((r) => `\`${String(r)}\``).join(', ')])
  if (d.connections?.length) props.push(['Connections', d.connections.map((c) => `\`${c.protocol}\``).join(', ')])
  if (entry.node.deferred) props.push(['Async', 'yes (results arrive on a later frame)'])
  if (d.tags?.length) props.push(['Tags', cell(d.tags.join(', '))])
  out.push('', '| Property | Value |', '|----------|-------|', ...props.map(([k, v]) => `| **${k}** | ${v} |`))

  out.push('', '### Inputs', '', portTable(d.inputs))
  out.push('', '### Outputs', '', portTable(d.outputs))
  out.push('', '### Controls', '', controlTable(d.controls))
  if (notes) out.push('', `<!-- notes: ${d.id} -->`, notes.trim(), '<!-- /notes -->')
  out.push('', '---', '')
  return out.join('\n')
}

/** Splits a hand-written (pre-generator) category file into intro, outro and per-node notes. */
function splitLegacy(text: string, notes: Map<string, string>): { intro: string; outro: string } {
  const sections = text.split(/^(?=## )/m)
  const intro: string[] = []
  const outro: string[] = []
  let seenNode = false
  for (const section of sections) {
    const id = section.startsWith('## ') ? ID_ROW_RE.exec(section)?.[1] : undefined
    if (!id) {
      if (seenNode) outro.push(section)
      else intro.push(section)
      continue
    }
    seenNode = true
    const extra = section
      .split(/^(?=### )/m)
      .slice(1)
      .filter((sub) => !GENERATED_SUBSECTIONS.has(sub.slice(4).split('\n')[0].trim()))
      .join('')
      .replace(/\n-{3,}\s*$/, '')
      .trim()
    if (extra) notes.set(id, notes.has(id) ? `${notes.get(id)}\n\n${extra}` : extra)
  }
  return { intro: intro.join(''), outro: outro.join('') }
}

function defaultIntro(cat: DocCategory): string {
  // Drop-in categories give their icon as a component: only a name is worth printing.
  const icon = typeof cat.icon === 'string' ? `\n**Icon:** \`${cat.icon}\`` : ''
  return `# ${cat.label} Category\n\n> ${cat.label} nodes in LATCH.\n\n**Category Color:** \`${cat.color}\`${icon}\n\n---\n`
}

/** The first blockquote line of a category file's intro: its one-line description. */
export function categoryBlurb(intro: string): string {
  return /^> (.+)$/m.exec(intro)?.[1].trim() ?? ''
}

export function generateNodeDocs(input: NodeDocsInput): NodeDocsOutput {
  const warnings: string[] = []
  const catById = new Map(input.categories.map((c) => [c.id, c]))
  const fileOf = (category: string) => `${category}.md`

  // Notes from every file's generated region (or from legacy sections), keyed by node id.
  const notes = new Map<string, string>()
  const parts = new Map<string, { intro: string; outro: string }>()
  for (const [file, text] of Object.entries(input.files)) {
    if (!text || file === 'README.md') continue
    const begin = text.indexOf(BEGIN_MARKER)
    const end = text.indexOf(END_MARKER)
    if (begin >= 0 && end > begin) {
      for (const m of text.slice(begin, end).matchAll(NOTES_RE)) notes.set(m[1], m[2])
      parts.set(file, { intro: text.slice(0, begin), outro: text.slice(end + END_MARKER.length) })
    } else if (ID_ROW_RE.test(text)) {
      parts.set(file, splitLegacy(text, notes))
    }
  }

  const sorted = [...input.nodes].sort((a, b) =>
    a.definition.name.localeCompare(b.definition.name, 'en', { sensitivity: 'base' }) || a.definition.id.localeCompare(b.definition.id),
  )
  const byCategory = new Map<string, DocNode[]>()
  for (const node of sorted) {
    const list = byCategory.get(node.definition.category) ?? []
    list.push(node)
    byCategory.set(node.definition.category, list)
  }

  const byId = new Map<string, Located>()
  for (const [category, nodes] of byCategory) {
    const used = new Map<string, number>()
    for (const node of nodes) {
      const base = slugOf(node.definition.name)
      const n = used.get(base) ?? 0
      used.set(base, n + 1)
      byId.set(node.definition.id, { node, file: fileOf(category), slug: n ? `${base}-${n}` : base })
    }
  }
  for (const id of notes.keys()) if (!byId.has(id)) warnings.push(`notes for unknown node "${id}" dropped`)

  const ordered = [
    ...input.categories.filter((c) => byCategory.has(c.id)),
    ...[...byCategory.keys()].filter((id) => !catById.has(id)).sort().map((id) => ({ id, label: id, icon: 'box', color: '#6B7280' })),
  ]

  const files: Record<string, string> = {}
  const blurbs = new Map<string, string>()
  for (const cat of ordered) {
    const file = fileOf(cat.id)
    const { intro, outro } = parts.get(file) ?? { intro: defaultIntro(cat), outro: '' }
    blurbs.set(cat.id, categoryBlurb(intro))
    const body = (byCategory.get(cat.id) ?? [])
      .map((node) => renderNode(byId.get(node.definition.id)!, byId, notes.get(node.definition.id)))
      .join('\n')
    const tail = outro.trim() ? `\n${outro.trim()}\n` : ''
    files[file] = `${intro.trimEnd()}\n\n${BEGIN_MARKER}\n\n${body}${END_MARKER}\n${tail}`
  }

  const readme = input.files['README.md']
  if (readme) {
    const begin = readme.indexOf(README_BEGIN)
    const end = readme.indexOf(README_END)
    if (begin >= 0 && end > begin) {
      const catalog = renderCatalog(ordered, byCategory, byId, blurbs)
      files['README.md'] = `${readme.slice(0, begin)}${README_BEGIN}\n\n${catalog}\n${readme.slice(end)}`
    }
  }
  return { files, warnings }
}

function renderCatalog(
  ordered: readonly DocCategory[],
  byCategory: ReadonlyMap<string, DocNode[]>,
  byId: ReadonlyMap<string, Located>,
  blurbs: ReadonlyMap<string, string>,
): string {
  const total = [...byCategory.values()].reduce((sum, list) => sum + list.length, 0)
  const out = ['## Quick Navigation', '', '| Category | Nodes | Description |', '|----------|-------|-------------|']
  for (const cat of ordered) {
    out.push(`| [${cat.label}](./${cat.id}.md) | ${byCategory.get(cat.id)?.length ?? 0} | ${cell(blurbs.get(cat.id) ?? '')} |`)
  }
  out.push('', `**Total: ${total} nodes in ${ordered.length} categories.**`, '', '## Node Categories', '')
  for (const cat of ordered) {
    out.push(`### [${cat.label}](./${cat.id}.md)`, '', '| Node | Description |', '|------|-------------|')
    for (const node of byCategory.get(cat.id) ?? []) {
      const loc = byId.get(node.definition.id)!
      out.push(`| [${node.definition.name}](./${loc.file}#${loc.slug}) | ${cell(node.definition.description)} |`)
    }
    out.push('')
  }
  return out.join('\n')
}
