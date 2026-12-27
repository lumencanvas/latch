/**
 * Node presets and scenes (node parity plan, 2.3), kept in the active flow (saved with it and in
 * its file). Presets are per node type; scenes snapshot what the Control Panel sets: its tiles'
 * controls and the exposed ones (`sceneControls`). A
 * morph between two scenes writes through the runtime override layer (E12) while it moves and
 * commits to the flow once, on release.
 */
import { defineStore } from 'pinia'
import { nanoid } from 'nanoid'
import { useFlowsStore } from './flows'
import { useNodesStore } from './nodes'
import { useControlPanelStore } from './controlPanel'
import { clearOverride, getOverrides, setOverride } from '@/engine/overrides'
import { captureScene, isPresettable, morphScenes, presetKey, presetPatch, presetValues, safeSceneRow, type NodePreset, type Scene } from '@/utils/presets'
import { connectScenes } from '@/services/scenes'
import { effectiveControls } from '@/utils/effectiveControls'
import { hostsSubflow } from '@/engine/expandGraph'
import { hasPanelTile, tileControls } from '@/utils/controlPanelTiles'
import type { NodeDefinition } from './nodes'

/**
 * A node's definition with every control it has (its own too: a Subflow node's parameters, a
 * Shader's uniforms), and the key its presets are kept under: the type, or for a node running a
 * subflow the type and that subflow, since each subflow has its own parameters.
 */
function presetTarget(data: Record<string, unknown> | undefined): { def: NodeDefinition; key: string } | undefined {
  const type = data?.nodeType
  const def = typeof type === 'string' ? useNodesStore().getDefinition(type) : undefined
  if (!def || !data) return undefined
  const hosts = hostsSubflow(type)
  const sub = hosts && typeof data.subflowId === 'string' && data.subflowId ? data.subflowId : undefined
  // Which subflow runs is what the node is, not a setting: switching it changes its ports and drops
  // their wires, so no preset or scene holds it.
  const controls = effectiveControls(def, data).filter((c) => !(hosts && c.id === 'subflowId'))
  return { def: { ...def, controls }, key: presetKey(def.id, sub) }
}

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

    /** The presets kept under `key` (`presetKeyOf`). */
    presetsFor(key: string): NodePreset[] {
      return useFlowsStore().activeFlow?.presets?.[key] ?? []
    },

    /** Where node `nodeId`'s presets are kept: its type, or its type and subflow. */
    presetKeyOf(nodeId: string): string | undefined {
      const node = useFlowsStore().activeFlow?.nodes.find((n) => n.id === nodeId)
      return presetTarget(node?.data as Record<string, unknown> | undefined)?.key
    },

    /** Whether node `nodeId` has any control a preset can hold. */
    canPreset(nodeId: string): boolean {
      const node = useFlowsStore().activeFlow?.nodes.find((n) => n.id === nodeId)
      const t = presetTarget(node?.data as Record<string, unknown> | undefined)
      return !!t && t.def.controls.some((c) => isPresettable(c, t.def.id))
    },

    /** Save node `nodeId`'s current values as a preset named `name` (replacing one of that name). */
    savePreset(nodeId: string, name: string): boolean {
      const flows = useFlowsStore()
      const flow = flows.activeFlow
      const node = flow?.nodes.find((n) => n.id === nodeId)
      const t = presetTarget(node?.data as Record<string, unknown> | undefined)
      const clean = name.trim()
      if (!flow || !node || !t || !clean) return false
      const list = (flow.presets ??= {})[t.key] ?? []
      const preset = { name: clean, values: presetValues(t.def, node.data as Record<string, unknown>) }
      flow.presets[t.key] = [...list.filter((p) => p.name !== clean), preset]
      flow.dirty = true
      return true
    },

    recallPreset(nodeId: string, name: string): boolean {
      const flows = useFlowsStore()
      const node = flows.activeFlow?.nodes.find((n) => n.id === nodeId)
      const t = presetTarget(node?.data as Record<string, unknown> | undefined)
      const preset = t ? this.presetsFor(t.key).find((p) => p.name === name) : undefined
      if (!node || !t || !preset) return false
      flows.updateNodeData(nodeId, presetPatch(t.def, preset))
      return true
    },

    renamePreset(key: string, from: string, to: string): boolean {
      const flow = useFlowsStore().activeFlow
      const list = flow?.presets?.[key]
      const clean = to.trim()
      if (!flow || !list || !clean || list.some((p) => p.name === clean)) return false
      const p = list.find((x) => x.name === from)
      if (!p) return false
      p.name = clean
      flow.dirty = true
      return true
    },

    deletePreset(key: string, name: string): void {
      const flow = useFlowsStore().activeFlow
      const list = flow?.presets?.[key]
      if (!flow || !list) return
      const next = list.filter((p) => p.name !== name)
      if (next.length) flow.presets![key] = next
      else delete flow.presets![key]
      flow.dirty = true
    },

    // ── Scenes ─────────────────────────────────────────────────────────────────

    scenes(): Scene[] {
      return useFlowsStore().activeFlow?.scenes ?? []
    },

    /**
     * The controls a scene of the active flow saves: those its Control Panel tiles set (a Slider's
     * value, an XY Pad's X and Y…; not a hidden tile's) and the exposed ones. Scenes used to save only the exposed
     * controls, so recalling one left the panel's own faders and pads where they were.
     */
    sceneControls(): Array<{ nodeId: string; controlId: string }> {
      const flow = useFlowsStore().activeFlow
      if (!flow) return []
      const nodes = useNodesStore()
      const panel = useControlPanelStore()
      // A tile hidden from the panel isn't the panel's to set.
      const hidden = new Set(panel.tilesIn(flow.id).filter((l) => l.hidden).map((l) => l.nodeId))
      const out: Array<{ nodeId: string; controlId: string }> = []
      for (const n of flow.nodes) {
        const type = n.data?.nodeType as string
        const def = nodes.getDefinition(type)
        if (!hasPanelTile(type, def) || hidden.has(n.id)) continue
        for (const controlId of tileControls(type, def)) out.push({ nodeId: n.id, controlId })
      }
      const ids = new Set(flow.nodes.map((n) => n.id))
      for (const e of panel.exposedIn(flow.id)) if (ids.has(e.nodeId)) out.push(e)
      return out
    },

    /** Snapshot what the active flow's Control Panel sets (`sceneControls`) as a scene. */
    saveScene(name: string): Scene | null {
      const flow = useFlowsStore().activeFlow
      const clean = name.trim()
      if (!flow || !clean) return null
      const byId = new Map(flow.nodes.map((n) => [n.id, n]))
      const values = captureScene(this.sceneControls(), (nodeId, controlId) => {
        const data = byId.get(nodeId)?.data as Record<string, unknown> | undefined
        const t = presetTarget(data)
        const control = t?.def.controls.find((c) => c.id === controlId)
        if (!data || !t || !control) return undefined
        return { value: data[controlId] ?? control.default, control, nodeType: t.def.id }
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
      const out: Scene['values'] = {}
      for (const [nodeId, row] of Object.entries(values)) {
        const node = flow?.nodes.find((n) => n.id === nodeId)
        const safe = safeSceneRow(presetTarget(node?.data as Record<string, unknown> | undefined)?.def, row)
        if (Object.keys(safe).length) out[nodeId] = safe
      }
      return out
    },

    /** Write scene values to the nodes' saved controls (presettable controls only). */
    writeValues(values: Scene['values']): void {
      const flows = useFlowsStore()
      for (const [nodeId, row] of Object.entries(values)) {
        const node = flows.activeFlow?.nodes.find((n) => n.id === nodeId)
        const patch = safeSceneRow(presetTarget(node?.data as Record<string, unknown> | undefined)?.def, row)
        if (Object.keys(patch).length) flows.updateNodeData(nodeId, patch)
      }
    },

    /** Show the controls `t` of the way from scene `aId` to `bId`, without writing the flow. */
    morph(aId: string, bId: string, t: number): void {
      const a = this.scenes().find((s) => s.id === aId)
      const b = this.scenes().find((s) => s.id === bId)
      if (!a || !b) return
      const flow = useFlowsStore().activeFlow
      for (const [nodeId, row] of Object.entries(morphScenes(a, b, t))) {
        const node = flow?.nodes.find((n) => n.id === nodeId)
        const safe = safeSceneRow(presetTarget(node?.data as Record<string, unknown> | undefined)?.def, row)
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
