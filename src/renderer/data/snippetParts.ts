import type { FlowSnippet } from './flow-snippets'

/** What the longer example flows are put together with, so they stay readable. */

type SnippetNode = FlowSnippet['nodes'][number]
type SnippetEdge = FlowSnippet['edges'][number]

export const node = (id: string, type: string, x: number, y: number, data: Record<string, unknown> = {}): SnippetNode =>
  ({ id, type, position: { x, y }, data })

/** Wires as `'from.port > to.port'` strings, numbered in order. */
export function wires(...specs: string[]): SnippetEdge[] {
  return specs.map((spec, i) => {
    const [from, to] = spec.split('>').map((s) => s.trim())
    const [source, sourceHandle] = from.split('.')
    const [target, targetHandle] = to.split('.')
    return { id: `se-${i + 1}`, source, sourceHandle, target, targetHandle }
  })
}
