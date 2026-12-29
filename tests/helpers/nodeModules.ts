/**
 * Every built-in node with its TypeScript executor, by its type, each loaded when it's asked for:
 * the TypeScript engine's (`packages/engine-ts`), or a node.ts that carries its own.
 */
import type { NodeDeclaration, NodeSpec } from '@/engine/defineNode'

const declared = import.meta.glob<NodeDeclaration>('/src/renderer/registry/*/*/node.ts', { import: 'default' })
const kit = import.meta.glob<NodeSpec>('/packages/engine-ts/src/nodes/*/*.ts', { import: 'default' })

async function whole(file: string): Promise<NodeSpec> {
  const { executor, ...declaration } = await declared[file]()
  if (!executor) throw new Error(`${file} has no executor, and packages/engine-ts none for it`)
  return { ...declaration, executor }
}

export const nodeModules: Readonly<Record<string, () => Promise<NodeSpec>>> = {
  ...Object.fromEntries(Object.keys(declared).map((file) => [file.split('/').at(-2) ?? '', () => whole(file)])),
  ...Object.fromEntries(Object.entries(kit).map(([file, load]) => [(file.split('/').at(-1) ?? '').replace('.ts', ''), load])),
}
