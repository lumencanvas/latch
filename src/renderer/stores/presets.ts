/**
 * Node presets and scenes (node parity plan, 2.3), kept in the active flow (saved with it and in
 * its file). Presets are per node type; scenes snapshot the Control Panel's exposed controls. A
 * morph between two scenes writes through the runtime override layer (E12) while it moves and
 * commits to the flow once, on release.
 */
import { defineStore } from 'pinia'
import { nanoid } from 'nanoid'
import { useFlowsStore } from './flows'
import { useNodesStore } from './nodes'
import { useControlPanelStore } from './controlPanel'
import { clearOverride, getOverrides, setOverride } from '@/engine/overrides'
import { captureScene, morphScenes, presetPatch, presetValues, safeSceneRow, type NodePreset, type Scene } from '@/utils/presets'
import { connectScenes } from '@/services/scenes'

/** Overrides the panel's morph has set, so release can commit and clear exactly those. */
const morphKeys = new Map<string, Set<string>>()

export const usePresetsStore = defineStore('presets', {
  actions: {
    /** Plug the active flow's scenes into the store-free scenes service (for Scene Morph). */
    connect() {
      connectScenes(
        () => useFlowsStore().activeFlow?.scenes ?? [],
        (values) => this.writeValues(values),
        (values) => this.safeValues(values),
      )
    },

    // ── Node presets ───────────────────────────────────────────────────────────

    presetsFor(nodeType: string): NodePreset[] {
      return useFlowsStore().activeFlow?.presets?.[nodeType] ?? []
    },

    /** Save node `nodeId`'s current values as a preset named `name` (replacing one of that name). */
    savePreset(nodeId: string, name: string): boolean {
      const flows = useFlowsStore()
      const flow = flows.activeFlow
      const node = flow?.nodes.find((n) => n.id === nodeId)
      const type = node?.data?.nodeType as string | undefined
      const def = type ? useNodesStore().getDefinition(type) : undefined
      const clean = name.trim()
      if (!flow || !node || !def || !clean) return false
      const list = (flow.presets ??= {})[def.id] ?? []
      const preset = { name: clean, values: presetValues(def, node.data as Record<string, unknown>) }
      flow.presets[def.id] = [...list.filter((p) => p.name !== clean), preset]
      flow.dirty = true
      return true
    },

    recallPreset(nodeId: string, name: string): boolean {
      const flows = useFlowsStore()
      const node = flows.activeFlow?.nodes.find((n) => n.id === nodeId)
      const type = node?.data?.nodeType as string | undefined
      const def = type ? useNodesStore().getDefinition(type) : undefined
      const preset = type ? this.presetsFor(type).find((p) => p.name === name) : undefined
      if (!node || !def || !preset) return false
      flows.updateNodeData(nodeId, presetPatch(def, preset))
      return true
    },

    renamePreset(nodeType: string, from: string, to: string): boolean {
      const flow = useFlowsStore().activeFlow
      const list = flow?.presets?.[nodeType]
      const clean = to.trim()
      if (!flow || !list || !clean || list.some((p) => p.name === clean)) return false
      const p = list.find((x) => x.name === from)
      if (!p) return false
      p.name = clean
      flow.dirty = true
      return true
    },

    deletePreset(nodeType: string, name: string): void {
      const flow = useFlowsStore().activeFlow
      const list = flow?.presets?.[nodeType]
      if (!flow || !list) return
      const next = list.filter((p) => p.name !== name)
      if (next.length) flow.presets![nodeType] = next
      else delete flow.presets![nodeType]
      flow.dirty = true
    },

    // ── Scenes ─────────────────────────────────────────────────────────────────

    scenes(): Scene[] {
      return useFlowsStore().activeFlow?.scenes ?? []
    },

    /** Snapshot the exposed controls of the active flow as a scene. */
    saveScene(name: string): Scene | null {
      const flow = useFlowsStore().activeFlow
      const clean = name.trim()
      if (!flow || !clean) return null
      const nodes = useNodesStore()
      const byId = new Map(flow.nodes.map((n) => [n.id, n]))
      const exposed = useControlPanelStore().exposedIn(flow.id).filter((e) => byId.has(e.nodeId))
      const values = captureScene(exposed, (nodeId, controlId) => {
        const data = byId.get(nodeId)?.data as Record<string, unknown> | undefined
        const def = data ? nodes.getDefinition(data.nodeType as string) : undefined
        const control = def?.controls.find((c) => c.id === controlId)
        if (!data || !def || !control) return undefined
        return { value: data[controlId] ?? control.default, control, nodeType: def.id }
      })
      const existing = flow.scenes?.find((s) => s.name === clean)
      const scene: Scene = { id: existing?.id ?? nanoid(8), name: clean, values }
      flow.scenes = [...(flow.scenes ?? []).filter((s) => s.id !== scene.id), scene]
      flow.dirty = true
      return scene
    },

    recallScene(id: string): boolean {
      const scene = this.scenes().find((s) => s.id === id)
      if (!scene) return false
      this.releaseMorph(false)
      this.writeValues(scene.values)
      return true
    },

    renameScene(id: string, name: string): boolean {
      const flow = useFlowsStore().activeFlow
      const clean = name.trim()
      const scene = flow?.scenes?.find((s) => s.id === id)
      if (!flow || !scene || !clean) return false
      scene.name = clean
      flow.dirty = true
      return true
    },

    deleteScene(id: string): void {
      const flow = useFlowsStore().activeFlow
      if (!flow?.scenes) return
      flow.scenes = flow.scenes.filter((s) => s.id !== id)
      if (!flow.scenes.length) delete flow.scenes
      flow.dirty = true
    },

    /** Scene values limited to controls a scene may set, by each node's definition. */
    safeValues(values: Scene['values']): Scene['values'] {
      const flow = useFlowsStore().activeFlow
      const nodes = useNodesStore()
      const out: Scene['values'] = {}
      for (const [nodeId, row] of Object.entries(values)) {
        const node = flow?.nodes.find((n) => n.id === nodeId)
        const safe = safeSceneRow(node ? nodes.getDefinition(node.data?.nodeType as string) : undefined, row)
        if (Object.keys(safe).length) out[nodeId] = safe
      }
      return out
    },

    /** Write scene values to the nodes' saved controls (presettable controls only). */
    writeValues(values: Scene['values']): void {
      const flows = useFlowsStore()
      const nodes = useNodesStore()
      for (const [nodeId, row] of Object.entries(values)) {
        const node = flows.activeFlow?.nodes.find((n) => n.id === nodeId)
        const def = node ? nodes.getDefinition(node.data?.nodeType as string) : undefined
        const patch = safeSceneRow(def, row)
        if (Object.keys(patch).length) flows.updateNodeData(nodeId, patch)
      }
    },

    /** Show the controls `t` of the way from scene `aId` to `bId`, without writing the flow. */
    morph(aId: string, bId: string, t: number): void {
      const a = this.scenes().find((s) => s.id === aId)
      const b = this.scenes().find((s) => s.id === bId)
      if (!a || !b) return
      const nodes = useNodesStore()
      const flow = useFlowsStore().activeFlow
      for (const [nodeId, row] of Object.entries(morphScenes(a, b, t))) {
        const node = flow?.nodes.find((n) => n.id === nodeId)
        const safe = safeSceneRow(node ? nodes.getDefinition(node.data?.nodeType as string) : undefined, row)
        for (const [controlId, value] of Object.entries(safe)) {
          setOverride(nodeId, controlId, value)
          let keys = morphKeys.get(nodeId)
          if (!keys) morphKeys.set(nodeId, (keys = new Set()))
          keys.add(controlId)
        }
      }
    },

    /** End a morph: write where it stopped to the flow (commit) or snap back, and clear the overrides. */
    releaseMorph(commit = true): void {
      if (!morphKeys.size) return
      const values: Scene['values'] = {}
      if (commit) {
        // The overrides hold where the morph stopped.
        for (const [nodeId, keys] of morphKeys) {
          for (const k of keys) {
            const v = overrideValue(nodeId, k)
            if (v !== undefined) (values[nodeId] ??= {})[k] = v
          }
        }
      }
      for (const [nodeId, keys] of morphKeys) for (const k of keys) clearOverride(nodeId, k)
      morphKeys.clear()
      if (commit) this.writeValues(values)
    },
  },
})

function overrideValue(nodeId: string, controlId: string): unknown {
  return getOverrides(nodeId)?.get(controlId)
}
