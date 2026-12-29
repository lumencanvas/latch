/**
 * The public LLM reference (node parity plan, 1.5): one plain-text document with everything a
 * language model needs to write LATCH flows for someone, generated from the node definitions so it
 * can't drift from the code. Written to `docs/LLM_REFERENCE.md`, which the site serves as
 * `/llms-full.txt` (`scripts/llmReference.ts`), with a short `/llms.txt` index (the llms.txt convention). The staleness test is
 * `tests/unit/docs/llmReference.test.ts`; `npm run docs:llm` rewrites the files. Pure: no file or
 * registry access here.
 */
import type { ControlDefinition, NodeDefinition, PortDefinition } from '@/stores/nodes'
import { formatValue } from './nodeDocs'

/** What each capability requirement asks of the person, in plain words. */
export const REQUIREMENT_TEXT: Readonly<Record<string, string>> = {
  serial: 'a serial device (USB) and the desktop app or a browser with Web Serial',
  midi: 'a MIDI device and the desktop app or a browser with Web MIDI',
  bluetooth: 'a Bluetooth device and a browser with Web Bluetooth (Chrome, Edge)',
  webgpu: 'WebGPU (Chrome, Edge, or the desktop app)',
  camera: 'a camera or microphone and permission to use it',
  deviceMotion: 'a phone or tablet with motion sensors (iPhone asks with an Allow motion button)',
  screenCapture: 'permission to share a screen, window or tab',
  windowManagement: 'permission to place windows on other displays',
  webHid: 'a HID device (e.g. a Stream Deck) and a browser with WebHID',
  webXr: 'a VR or AR headset and a browser with WebXR',
  fileSystemAccess: 'a browser that can open and save files and folders (Chrome, Edge)',
  mediaRecorder: 'a browser that can record media',
  wakeLock: 'a browser or the desktop app that can keep the screen awake',
  geolocation: 'permission to use the device\'s location (browser only)',
}

export interface LlmRefNode {
  definition: NodeDefinition
  /** Capability requirements declared on the spec (`defineNode({ requires })`), merged with the definition's. */
  requires?: readonly string[]
  /** The node's data version (the spec's `version`), when past 1. */
  version?: number
}

export interface LlmRefExample {
  id: string
  title: string
  description: string
  /** A complete v2 `.latch` document. */
  doc: unknown
}

export interface LlmRefInput {
  nodes: readonly LlmRefNode[]
  /** Categories in palette order. */
  categories: ReadonlyArray<{ id: string; label: string }>
  dataTypes: readonly string[]
  /** Can an output of type `from` connect to an input of type `to`? */
  compatible: (from: string, to: string) => boolean
  /** Capability requirement ids with what they need, e.g. camera → "a camera and permission". */
  requirements: Readonly<Record<string, string>>
  examples: readonly LlmRefExample[]
  formatVersion: number
  siteUrl: string
}

const oneLine = (s: string) => s.replace(/\s*\r?\n\s*/g, ' ').trim()

/** Long option lists (instrument banks) are cut to this many, with a count of the rest. */
const MAX_OPTIONS = 16

function optionsOf(c: ControlDefinition): string[] {
  if (c.props?.optionsFrom === 'sharedPictures') return ['`""` (the first another app shares)', 'an app and its picture\'s name, `"Arena: Composition"`']
  if (c.props?.optionsFrom === 'subflows') return ['the id of a subflow in the same file (a flow with `"kind": "subflow"`)']
  const all = (c.props?.options ?? []) as Array<string | { value: unknown; label?: string }>
  const opts = all.slice(0, MAX_OPTIONS)
  const more = all.length > MAX_OPTIONS ? [`and ${all.length - MAX_OPTIONS} more (see the control in the app)`] : []
  return [...opts.map((o) => (typeof o === 'string' ? `\`${o}\`` : o.label && o.label !== String(o.value) ? `\`${String(o.value)}\` (${o.label})` : `\`${String(o.value)}\``)), ...more]
}

function defaultOf(c: ControlDefinition): string {
  const v = c.default
  if (typeof v === 'string' && (v.includes('\n') || v.length > 80)) {
    return `(${v.split('\n').length}-line text; see the app)`
  }
  return formatValue(v, c.type)
}

/** A `when` condition in words: `kind = walk`, `preset is not ""`, `mode is a or b`. */
function whenText(key: string, cond: unknown): string {
  const show = (v: unknown) => (v === '' ? '""' : String(v))
  if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
    const c = cond as { in?: unknown[]; ne?: unknown; gt?: unknown; lt?: unknown }
    if (Array.isArray(c.in)) return `${key} is ${c.in.map(show).join(' or ')}`
    if ('ne' in c) return `${key} is not ${show(c.ne)}`
    if ('gt' in c) return `${key} > ${show(c.gt)}`
    if ('lt' in c) return `${key} < ${show(c.lt)}`
  }
  return `${key} = ${show(cond)}`
}

function controlLine(c: ControlDefinition): string {
  const bits: string[] = [c.type]
  if (c.default !== undefined) bits.push(`default ${defaultOf(c)}`)
  const p = (c.props ?? {}) as { min?: number; max?: number; step?: number; multiline?: boolean }
  if (typeof p.min === 'number' || typeof p.max === 'number') bits.push(`${p.min ?? '…'} to ${p.max ?? '…'}`)
  if (c.type === 'select') {
    const opts = optionsOf(c)
    if (opts.length) bits.push(`one of ${opts.join(', ')}`)
  }
  if (p.multiline) bits.push('multi-line')
  const when = c.when ?? (c.visibleWhen ? { [c.visibleWhen.controlId]: c.visibleWhen.value } : undefined)
  if (when && typeof when === 'object') {
    const conds = Object.entries(when as Record<string, unknown>).map(([k, v]) => whenText(k, v))
    if (conds.length) bits.push(`used when ${conds.join(' and ')}`)
  }
  const desc = c.description ? `: ${oneLine(c.description)}` : ''
  return `  - \`${c.id}\` (${bits.join('; ')})${desc}`
}

function portLine(p: PortDefinition): string {
  return `  - \`${p.id}\` ${p.type}${p.multiple ? ' (takes several wires)' : ''}${p.description ? `: ${oneLine(p.description)}` : ''}`
}

function nodeBlock(n: LlmRefNode, requirements: LlmRefInput['requirements']): string {
  const d = n.definition
  // The overview when there is one (it says more), else the one-line description.
  const about = d.info?.overview && d.info.overview.length > d.description.length ? d.info.overview : d.description
  const out: string[] = [`### \`${d.id}\` (${d.name})`, '', oneLine(about)]
  const notes: string[] = []
  const requires = [...new Set([...(d.requires ?? []), ...(n.requires ?? [])])]
  if (requires.length) notes.push(`Needs ${requires.map((r) => requirements[r] ?? r).join('; ')}.`)
  if (d.alsoIn?.length) notes.push(`Also listed under ${d.alsoIn.map((c) => `\`${c}\``).join(', ')} in the palette.`)
  if (d.platforms.length === 1) notes.push(d.platforms[0] === 'electron' ? 'Desktop app only.' : 'Browser only (not in the desktop app).')
  if (d.connections?.length) notes.push('Uses a saved connection (set up in the Connection Manager; pick it in the node\'s connection control).')
  if (n.version && n.version > 1) notes.push(`Data version ${n.version}: write \`"version": ${n.version}\` on this node (a lower one would have its controls converted as old data).`)
  if (notes.length) out.push('', notes.join(' '))
  out.push('')
  out.push(d.inputs.length ? `- Inputs:\n${d.inputs.map(portLine).join('\n')}` : '- Inputs: none')
  out.push(d.outputs.length ? `- Outputs:\n${d.outputs.map(portLine).join('\n')}` : '- Outputs: none')
  if (d.controls.length) out.push(`- Controls:\n${d.controls.map(controlLine).join('\n')}`)
  if (d.info?.tips?.length) out.push(`- Tips:\n${d.info.tips.map((t) => `  - ${oneLine(t)}`).join('\n')}`)
  return out.join('\n')
}

function compatibilityTable(input: LlmRefInput): string {
  const rows = input.dataTypes.map((from) => {
    const to = input.dataTypes.filter((t) => t !== from && input.compatible(from, t))
    return `| \`${from}\` | ${to.map((t) => `\`${t}\``).join(', ') || '(only itself)'} |`
  })
  return ['| Output type | Also connects to (besides the same type) |', '|---|---|', ...rows].join('\n')
}

function intro(input: LlmRefInput): string {
  const count = input.nodes.length
  return `# LATCH: reference for language models

LATCH (Live Art Tool for Creative Humans) is an open-source, node-based environment for live visuals,
sound, interaction and devices. It runs in the browser at ${input.siteUrl} and as a desktop app. A
*flow* is a graph of nodes joined by wires; pressing Play runs it every frame.

This document is generated from LATCH's own node definitions. It describes the flow file format,
how wires and values behave, all ${count} built-in nodes, and complete example flows. With it, a
model can write a flow that someone pastes into LATCH and plays.

## How to hand a flow to someone

Write one JSON document in the format below. They can:

- paste it on the LATCH canvas (Ctrl/Cmd+V), or use Flows → Paste flow JSON;
- or save it as \`name.latch.json\` (Import takes \`.json\` files; it's what LATCH's own export writes)
  and use Flows → Import.

It opens as a new tab. LATCH shows a summary of anything that runs code or uses the network before
it runs. Then they press Play.

An agent that can call tools can instead build the flow live in the person's open LATCH tab through
its WebMCP tools (search nodes, add and wire them, set controls, play, read values), once the person
turns agent access on: https://github.com/lumencanvas/latch/blob/main/docs/AGENT_ACCESS.md

## Flow file format (version ${input.formatVersion})

\`\`\`json
{
  "format": "latch-flow",
  "formatVersion": ${input.formatVersion},
  "flow": {
    "id": "my-flow",
    "name": "My flow",
    "kind": "main",
    "nodes": [
      { "id": "lfo1", "type": "lfo", "version": 1, "controls": { "frequency": 0.5 } },
      { "id": "scope1", "type": "oscilloscope", "version": 1, "controls": {} }
    ],
    "edges": [
      { "id": "e1", "from": "lfo1:value", "to": "scope1:signal" }
    ]
  },
  "layout": {
    "nodes": {
      "lfo1": { "x": 0, "y": 0 },
      "scope1": { "x": 320, "y": 0 }
    }
  }
}
\`\`\`

Rules:

- \`nodes[].type\` is a node id from the reference below. \`nodes[].id\` is yours: unique, and only
  letters, digits, \`_\` and \`-\` (no \`:\`).
- \`controls\` holds control values by control id. Leave a control out to use its default. Use the
  value types shown (numbers as numbers, toggles as \`true\`/\`false\`, selects as one of the listed
  option values, colours as \`"#rrggbb"\` unless a control shows an \`[r, g, b]\` default).
- An edge goes from an **output** port to an **input** port: \`"from": "<nodeId>:<outputId>"\`,
  \`"to": "<nodeId>:<inputId>"\`. An output can feed many inputs; an input takes one wire unless it
  is marked "takes several wires" (a 3D scene's \`objects\`).
- A wired input replaces the control of the same id where one exists, every frame.
- \`layout.nodes\` places each node on the canvas (pixels). About 320 px between columns and 200–400
  px between rows keeps nodes from overlapping. A \`label\` there renames a node on the canvas.
- \`version\` is the node's data version: 1, unless the node's entry below gives another.
- Unknown node types are kept as placeholders and wires to unknown ports are dropped, so check every
  id against this reference.

## How values move

- **Every frame** (about 60 times a second while playing) each node runs once, in wire order, and
  reads its inputs' latest values.
- **Triggers** are events: a trigger output is \`1\` for one frame and \`0\` otherwise, and trigger
  inputs react to the change from low to high. Two triggers on back-to-back frames read as one.
- **Textures** (images on the GPU) flow between visual nodes; a chain of effects ends in
  \`main-output\` to be seen. **Audio** ports carry live sound; end audio chains in \`audio-output\` to
  be heard. **Video** ports carry a playing video element (camera, video file); most visual effects
  take a \`texture\`, which camera and video nodes also output.
- Numbers flow freely: map ranges with \`map-range\` or \`remap\`, smooth with \`smooth\`, and
  display any value with \`monitor\`.
- Positions in visuals are 0–1 with the origin at the bottom left, like shader coordinates.

### Port types

${input.dataTypes.map((t) => `\`${t}\``).join(', ')}. An input of type \`any\` accepts everything.

${compatibilityTable(input)}

### Nodes with extra ports

- \`shader\` runs GLSL from its \`code\` control (Shadertoy-style \`mainImage\`, with \`iTime\`,
  \`iResolution\`, \`iMouse\`, \`iChannel0\`–\`iChannel3\`). Each \`uniform float u_name;\` in the code
  becomes a number input; list them in the node's controls as
  \`"_dynamicInputs": [{ "id": "u_name", "type": "number", "label": "Name" }]\` so wires to them load.
- \`dispatch\` declares its outputs in \`"_dynamicOutputs"\` the same way.

## Things that commonly go wrong

- Wiring to a control id that has no input port: only the inputs listed for a node can be wired.
- Forgetting the end of a chain: visuals need \`main-output\`, sound needs \`audio-output\`.
- Feeding a \`video\` port into a \`texture\` input: use the camera's \`texture\` output instead.
- Expecting a trigger held at 1 to fire every frame: it fires once, on the rise.
- Camera, microphone, MIDI, Bluetooth and network nodes need permission or hardware; say so to the
  person and offer a version without them when you can.
`
}

function exampleBlock(e: LlmRefExample): string {
  return [`### ${e.title}`, '', oneLine(e.description), '', '```json', JSON.stringify(e.doc, null, 2), '```'].join('\n')
}

export function generateLlmReference(input: LlmRefInput): string {
  const byCat = new Map<string, LlmRefNode[]>()
  for (const n of input.nodes) {
    const list = byCat.get(n.definition.category) ?? []
    list.push(n)
    byCat.set(n.definition.category, list)
  }
  const order = [...input.categories.map((c) => c.id), ...[...byCat.keys()].filter((k) => !input.categories.some((c) => c.id === k)).sort()]
  const sections: string[] = []
  const index: string[] = []
  for (const cat of order) {
    const nodes = (byCat.get(cat) ?? []).slice().sort((a, b) => a.definition.id.localeCompare(b.definition.id))
    if (!nodes.length) continue
    const label = input.categories.find((c) => c.id === cat)?.label ?? cat
    index.push(`- **${label}** (\`${cat}\`): ${nodes.map((n) => `\`${n.definition.id}\``).join(', ')}`)
    sections.push(`## ${label} nodes (\`${cat}\`)\n\n${nodes.map((n) => nodeBlock(n, input.requirements)).join('\n\n')}`)
  }
  return [
    intro(input),
    `## Example flows\n\nComplete flows from LATCH's example gallery, in the file format above.\n\n${input.examples.map(exampleBlock).join('\n\n')}`,
    `## All nodes by category\n\n${index.join('\n')}`,
    ...sections,
    '',
  ].join('\n\n').replace(/\n{3,}/g, '\n\n')
}

/** A gallery snippet as a v2 document: controls from its data, positions into the layout. */
export function snippetToDoc(
  snippet: {
    id: string
    name: string
    description: string
    nodes: ReadonlyArray<{ id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> }>
    edges: ReadonlyArray<{ id: string; source: string; sourceHandle: string; target: string; targetHandle: string }>
  },
  formatVersion: number,
  /** Each node type's data version (the spec's `version`); 1 when not given. */
  versionOf: (type: string) => number = () => 1,
): Record<string, unknown> {
  const layout: Record<string, { x: number; y: number; label?: string }> = {}
  const nodes = snippet.nodes.map((n) => {
    const controls: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(n.data)) if (k !== 'label') controls[k] = v
    layout[n.id] = { x: n.position.x, y: n.position.y }
    if (typeof n.data.label === 'string') layout[n.id].label = n.data.label
    return { id: n.id, type: n.type, version: versionOf(n.type), controls }
  })
  return {
    format: 'latch-flow',
    formatVersion,
    flow: {
      id: snippet.id,
      name: snippet.name,
      kind: 'main',
      description: snippet.description,
      nodes,
      edges: snippet.edges.map((e) => ({ id: e.id, from: `${e.source}:${e.sourceHandle}`, to: `${e.target}:${e.targetHandle}` })),
    },
    layout: { nodes: layout },
  }
}

/** The short `/llms.txt` index: what LATCH is and where the full reference is. */
export function generateLlmsIndex(input: LlmRefInput): string {
  return `# LATCH

> Open-source, node-based environment for live visuals, sound, interaction and devices, in the
> browser and as a desktop app. Flows are JSON graphs of ${input.nodes.length} built-in nodes that
> people paste or import and then play.

## Docs

- [Full reference for language models](${input.siteUrl}/llms-full.txt): the flow file format, how
  values and wires behave, every node with its ports and controls, and example flows. Read this
  to write flows.
- [Driving LATCH from an agent (WebMCP)](https://github.com/lumencanvas/latch/blob/main/docs/AGENT_ACCESS.md):
  build flows live in someone's open tab with tools, once they turn agent access on.
- [Source and docs](https://github.com/lumencanvas/latch)

## Node catalog

One line per node: its id (the \`type\` in a flow file) and what it does. Ports and controls are in
the full reference.

${catalog(input)}
`
}

function catalog(input: LlmRefInput): string {
  const lines: string[] = []
  for (const cat of input.categories) {
    const nodes = input.nodes.filter((n) => n.definition.category === cat.id).sort((a, b) => a.definition.id.localeCompare(b.definition.id))
    if (!nodes.length) continue
    lines.push(`\n### ${cat.label}\n`)
    for (const n of nodes) lines.push(`- \`${n.definition.id}\`: ${oneLine(n.definition.description)}`)
  }
  const known = new Set(input.categories.map((c) => c.id))
  const rest = input.nodes.filter((n) => !known.has(n.definition.category))
  if (rest.length) {
    lines.push('\n### Other\n')
    for (const n of rest) lines.push(`- \`${n.definition.id}\`: ${oneLine(n.definition.description)}`)
  }
  return lines.join('\n').trim()
}
