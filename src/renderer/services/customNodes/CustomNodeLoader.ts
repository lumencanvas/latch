import { useNodesStore, type NodeDefinition } from '@/stores/nodes'
import { useUIStore } from '@/stores/ui'
import type { NodeExecutorFn } from '@/engine/ExecutionEngine'
import { getExecutionEngine } from '@/services/engine'
import { defineNode } from '@/engine/defineNode'
import { validateDefinition, validateSpecExtras, ValidationError, type NodeSpecExtras } from './validator'
import { compileExecutor } from './compiler'
import { compileWasmExecutor } from './wasmExecutor'

/**
 * Assemble a validated custom-node definition + compiled executor into the SAME `defineNode`
 * NodeSpec a built-in uses, stamp the trust tier by ORIGIN, and register it (store + engine).
 * Routing through `defineNode` is what lets a user node tap the declarative `models:` subsystem (a
 * populated select + standardized loading/progress/done/error outputs) and the `deferred`
 * execution hint — one contract for built-in and user nodes. Returns the (possibly model-derived)
 * definition + executor for the loaded-package record.
 *
 * `trust` is assigned HERE by origin (never read from author input); the validator already stripped
 * any author-supplied `trust`/`component`. Model inference itself still runs through the executor,
 * so a custom node that declares `models` gets the UI for free but wires its own inference.
 */
function registerCustomSpec(
  definition: NodeDefinition,
  executor: NodeExecutorFn,
  extras: NodeSpecExtras,
  trust: 'local' | 'community',
): { definition: NodeDefinition; executor: NodeExecutorFn } {
  const spec = defineNode({ definition, executor, ...extras })
  const finalDef = spec.definition
  finalDef.trust = trust
  useNodesStore().register(finalDef)
  getExecutionEngine().registerExecutor(finalDef.id, spec.executor, { deferred: spec.deferred })
  return { definition: finalDef, executor: spec.executor }
}

export interface CustomNodePackage {
  packageName: string
  definition: NodeDefinition
  executor: NodeExecutorFn
  loadedAt: number
}

/**
 * Custom nodes from the desktop app's custom-nodes folder: loaded at the start, and again whenever
 * their files change. A package that doesn't load says why, in the app: whoever is writing it is
 * looking at the canvas, not at the console.
 */
class CustomNodeLoaderService {
  private loadedNodes: Map<string, CustomNodePackage> = new Map()
  private initialized = false
  private pendingReloads: Map<string, ReturnType<typeof setTimeout>> = new Map()
  /** The notice up for a package that didn't load, taken down at its next try. */
  private notices: Map<string, number> = new Map()

  /** The desktop app's bridge to the folder; the browser has none. */
  private get files() {
    return typeof window !== 'undefined' && window.electronAPI?.isElectron ? window.electronAPI.customNodes : undefined
  }

  /** Load every package and watch for changes. Once, when the app starts. */
  async initialize(): Promise<void> {
    if (this.initialized || !this.files) return
    this.initialized = true
    await this.loadAllNodes()
    await this.startWatching()
  }

  async loadAllNodes(): Promise<CustomNodePackage[]> {
    const scan = await this.files?.scanDirectory()
    if (!scan) return []
    if (!scan.success) {
      console.warn('Failed to scan custom-nodes directory:', scan.error)
      return []
    }
    const loaded: CustomNodePackage[] = []
    for (const packageName of scan.packages) {
      const pkg = await this.loadNode(packageName)
      if (pkg) loaded.push(pkg)
    }
    return loaded
  }

  /** Load one package, in place of the node it was before. One that doesn't load changes nothing. */
  async loadNode(packageName: string): Promise<CustomNodePackage | null> {
    if (!this.files) throw new Error('Custom node loading only supported in Electron')
    const notice = this.notices.get(packageName)
    if (notice !== undefined) useUIStore().dismissNotification(notice)
    this.notices.delete(packageName)
    try {
      return await this.load(this.files, packageName)
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      this.notices.set(packageName, useUIStore().notify(`Custom node “${packageName}” didn't load: ${why}`, 'error', 0))
      return null
    }
  }

  private async load(files: NonNullable<typeof this.files>, packageName: string): Promise<CustomNodePackage> {
    const def = await files.readDefinition(packageName)
    if (!def.success || !def.definition) throw new Error(def.error ?? "definition.json can't be read")
    const definition = validateDefinition(def.definition)
    const extras = validateSpecExtras(def.definition)

    // executor.js, executor.ts (its types already stripped) or executor.wasm.
    const exec = await files.readExecutor(packageName)
    if (!exec.success || (exec.code === undefined && exec.wasm === undefined)) throw new Error(exec.error ?? "its executor can't be read")
    const executor = exec.wasm
      ? await compileWasmExecutor(exec.wasm, definition.id)
      : compileExecutor(exec.code ?? '', definition.id)

    for (const [id, pkg] of this.loadedNodes) if (id === definition.id || pkg.packageName === packageName) this.unloadNode(id)

    // Trust is stamped by origin (SECURITY_MODEL step 3): a file dropped in the folder is the user's
    // own (`local`, not gated), whatever its definition.json says (the validator strips it).
    const registered = registerCustomSpec(definition, executor, extras, 'local')
    const pkg: CustomNodePackage = { packageName, ...registered, loadedAt: Date.now() }
    this.loadedNodes.set(registered.definition.id, pkg)
    return pkg
  }

  unloadNode(nodeId: string): void {
    if (!this.loadedNodes.delete(nodeId)) return
    useNodesStore().unregister(nodeId)
    getExecutionEngine().unregisterExecutor(nodeId)
  }

  /**
   * A package's files changed. With a mistake in them the node goes on as it was, and the notice says
   * what's wrong; once the folder is gone, so is the node.
   */
  async reloadNode(packageName: string): Promise<void> {
    const scan = await this.files?.scanDirectory()
    if (scan?.packages.includes(packageName)) await this.loadNode(packageName)
    else for (const [id, pkg] of this.loadedNodes) if (pkg.packageName === packageName) this.unloadNode(id)
  }

  private async startWatching(): Promise<void> {
    const watching = await this.files?.watchDirectory()
    if (!watching?.success) {
      console.warn('Failed to start custom-nodes watcher:', watching?.error)
      return
    }
    // One save can touch a folder several times: reload once it's quiet.
    this.files?.onFileChange(({ packageName }) => {
      clearTimeout(this.pendingReloads.get(packageName))
      this.pendingReloads.set(packageName, setTimeout(() => {
        this.pendingReloads.delete(packageName)
        void this.reloadNode(packageName)
      }, 300))
    })
  }

  /**
   * Load a custom node from raw definition and code (for web mode)
   */
  loadFromCode(definitionJson: string, executorCode: string): CustomNodePackage {
    // Parse definition
    let defObj: unknown
    try {
      defObj = JSON.parse(definitionJson)
    } catch (error) {
      throw new ValidationError('Invalid JSON in definition')
    }

    // Validate definition + the optional defineNode-level fields (deferred/models)
    const definition = validateDefinition(defObj)
    const extras = validateSpecExtras(defObj)

    // Compile executor
    const executor = compileExecutor(executorCode, definition.id)

    // Unload existing if any
    if (this.loadedNodes.has(definition.id)) {
      this.unloadNode(definition.id)
    }

    // Assemble + register. Code loaded from an imported string is community-tier
    // (SECURITY_MODEL step 3) — code you did NOT write, so its capability access is gated.
    // Assigned by origin here, never trusted from the author's definition.json.
    const registered = registerCustomSpec(definition, executor, extras, 'community')

    // Store
    const pkg: CustomNodePackage = {
      packageName: `web:${registered.definition.id}`,
      definition: registered.definition,
      executor: registered.executor,
      loadedAt: Date.now(),
    }
    this.loadedNodes.set(registered.definition.id, pkg)

    return pkg
  }
}

// Singleton instance
let instance: CustomNodeLoaderService | null = null

export function getCustomNodeLoader(): CustomNodeLoaderService {
  if (!instance) {
    instance = new CustomNodeLoaderService()
  }
  return instance
}
