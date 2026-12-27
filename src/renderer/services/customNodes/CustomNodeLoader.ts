/**
 * Custom nodes, loaded when the app starts and again when one changes: in the desktop app from its
 * folder, in the browser app from what was added there. One that doesn't load says why in the app:
 * whoever is writing it is looking at the canvas, not at the console.
 */
import { shallowReactive } from 'vue'
import { defineNode } from '@/engine/defineNode'
import type { NodeExecutorFn } from '@/engine/ExecutionEngine'
import { customNodeStorage } from '@/services/database'
import { getExecutionEngine } from '@/services/engine'
import { setGrantResolver } from '@/services/security/capabilityGrants'
import { useFlowsStore } from '@/stores/flows'
import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import { compileExecutor } from './compiler'
import { readDefinition, type NodePackage } from './packages'
import { folderSource, storedSource, type NodeFiles, type NodeSource } from './sources'
import { validateSpecExtras } from './validator'
import { compileWasmExecutor } from './wasmExecutor'

export interface CustomNode {
  /** Its folder's name, or its id in the browser. */
  name: string
  /** The node, once it has loaded. A later mistake in its files leaves it as it was. */
  definition?: NodeDefinition
  /** Why it didn't load, the last time. */
  error?: string
}

/** One save can touch a folder several times: it's read once that's quiet. */
const SETTLE = 300

class CustomNodeLoader {
  /** Every package there is, by name. */
  readonly nodes = shallowReactive(new Map<string, CustomNode>())
  private source: NodeSource | null = null
  private pendingReloads = new Map<string, ReturnType<typeof setTimeout>>()
  /** The notice up for a package that didn't load, taken down at its next try. */
  private notices = new Map<string, number>()

  /** Load them all and watch for changes. Once, when the app starts. */
  async initialize(): Promise<void> {
    if (this.source) return
    const bridge = window.electronAPI?.isElectron ? window.electronAPI.customNodes : undefined
    this.source = bridge ? folderSource(bridge) : storedSource
    // A stored one was let use what it declares when it was added; the gate has already refused the rest.
    if (!bridge) setGrantResolver(async () => true)
    for (const name of await this.source.list()) await this.loadNode(name)
    await this.source.watch?.((name) => {
      clearTimeout(this.pendingReloads.get(name))
      this.pendingReloads.set(name, setTimeout(() => {
        this.pendingReloads.delete(name)
        void this.reloadNode(name)
      }, SETTLE))
    })
  }

  /** Load a package, in place of the node it was before. One that doesn't load changes nothing. */
  private async loadNode(name: string): Promise<void> {
    const ui = useUIStore()
    const notice = this.notices.get(name)
    if (notice !== undefined) ui.dismissNotification(notice)
    this.notices.delete(name)
    try {
      this.put(name, await this.source!.read(name).then((files) => this.prepare(files)))
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      this.nodes.set(name, { ...this.nodes.get(name), name, error: why })
      this.notices.set(name, ui.notify(`Custom node “${name}” didn't load: ${why}`, 'error', 0))
    }
  }

  /**
   * A package's files as the same spec a built-in is (`defineNode`), so it can declare models and be
   * deferred as one can. Running its code starts here.
   */
  private async prepare({ definition: written, code, wasm }: NodeFiles) {
    const definition = readDefinition(written)
    const executor: NodeExecutorFn = wasm ? await compileWasmExecutor(wasm, definition.id) : compileExecutor(code ?? '', definition.id)
    const spec = defineNode({ definition, executor, ...validateSpecExtras(written) })
    spec.definition.trust = this.source!.trust
    return spec
  }

  private put(name: string, { definition, executor, deferred }: Awaited<ReturnType<CustomNodeLoader['prepare']>>): void {
    const before = [...this.nodes.values()].filter((n) => n.definition && (n.name === name || n.definition.id === definition.id))
    for (const n of before) this.unregister(n)
    useNodesStore().register(definition)
    getExecutionEngine().registerExecutor(definition.id, executor, { deferred })
    this.nodes.set(name, { name, definition })
    for (const n of before) if (n.definition!.id !== definition.id) useFlowsStore().nodeTypeChanged(n.definition!.id, n.definition!.name)
    useFlowsStore().nodeTypeChanged(definition.id)
  }

  private unregister({ name, definition }: CustomNode): void {
    this.nodes.delete(name)
    if (!definition) return
    useNodesStore().unregister(definition.id)
    getExecutionEngine().unregisterExecutor(definition.id)
  }

  /** Take a package away. Its nodes stay in their flows, as placeholders. */
  private drop(name: string): void {
    const node = this.nodes.get(name)
    if (!node) return
    this.unregister(node)
    if (node.definition) useFlowsStore().nodeTypeChanged(node.definition.id, node.definition.name)
  }

  /** A package's files changed, or it's gone. */
  private async reloadNode(name: string): Promise<void> {
    if ((await this.source!.list()).includes(name)) await this.loadNode(name)
    else this.drop(name)
  }

  /**
   * In the browser: add a package that someone has looked at and said yes to, in place of any with its
   * id. One that won't load, or can't be kept, changes nothing, and why is thrown.
   */
  async add({ definition, checked, executor }: NodePackage): Promise<void> {
    const { source = '', wasm } = executor
    const code = wasm ? undefined : executor.file === 'executor.ts' ? await (await import('./stripTypes')).stripTypes(source) : source
    const ready = await this.prepare({ definition, code, wasm })
    await customNodeStorage.save({ id: checked.id, definition, code, wasm, addedAt: new Date() })
    this.put(checked.id, ready)
  }

  /** In the browser: remove one that was added. */
  async remove(id: string): Promise<void> {
    await customNodeStorage.delete(id)
    this.drop(id)
  }
}

let loader: CustomNodeLoader | null = null

export function getCustomNodeLoader(): CustomNodeLoader {
  return (loader ??= new CustomNodeLoader())
}
