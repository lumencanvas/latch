/**
 * MIDI learn and key mapping (node parity plan, 2.4): the active flow's bindings, learning a new
 * one, and applying them. The rules (what can be bound, how a message becomes a value) are in
 * `services/input/bindings.ts`.
 *
 * Applying: while the flow plays, a bound control moves through the runtime override layer (E12),
 * so a knob turning 100 times a second doesn't churn the store, autosave or the canvas, and the
 * value is written to the flow once the knob rests. While stopped it is written straight away, so
 * the node shows it. MIDI is listened to only once this page may use it without asking (a flow
 * opening must never prompt); Learn MIDI asks, inside the click.
 */
import { defineStore } from 'pinia'
import { watch } from 'vue'
import { nanoid } from 'nanoid'
import { useFlowsStore } from './flows'
import { useNodesStore, type ControlDefinition, type NodeDefinition } from './nodes'
import { useRuntimeStore } from './runtime'
import { useUIStore } from './ui'
import { clearOverride, getOverrides, setOverride } from '@/engine/overrides'
import { getNodeActionIds, runNodeAction } from '@/engine/nodeActions'
import { MidiOwner } from '@/services/input/midiOwner'
import { getMidiAccess, listenMidi, midiAllowed, onMidiAccess, type MidiListener, type MidiMessage } from '@/services/midi/midi'
import {
  BindingEngine, describeSource, isBindableControl, isTypingTarget, keyRefusal, midiSourceOf, sameSource,
  type BindingSource, type ControlBinding, type PressMode,
} from '@/services/input/bindings'
import { safeDynamicControls } from '@/services/security/flowTrust'

/** How long a knob rests before its value is written to the flow (while playing). */
export const COMMIT_MS = 400

export interface LearnTarget {
  nodeId: string
  controlId: string
  action?: boolean
  /** What may be learned. `any`: a MIDI control or a key, whichever moves first (the panel's map mode). */
  kind: 'midi' | 'key' | 'any'
}

/** A binding with what the Mappings panel shows. */
export interface BindingRow {
  binding: ControlBinding
  source: string
  node: string
  control: string
  /** The node or control is gone, or no longer takes a binding. */
  missing: boolean
}

interface BindingsState {
  learning: LearnTarget | null
  /** Why the last Learn didn't take ('' when fine). */
  learnError: string
  /** MIDI is being listened to. */
  listening: boolean
  /** MIDI devices heard since the page opened, for the device picker. */
  devicesSeen: string[]
  /** This tab applies MIDI mappings (the LATCH tab used last does; see services/input/midiOwner.ts). */
  midiOwnedHere: boolean
}

// Runtime pieces (not reactive state).
let engine: BindingEngine | null = null
let midi: MidiListener | null = null
let started = false
let owner: MidiOwner | null = null
const pendingCommits = new Map<string, ReturnType<typeof setTimeout>>()
const commitKey = (nodeId: string, controlId: string) => `${nodeId}\u0000${controlId}`

function actionLabel(def: NodeDefinition | undefined, id: string): string | undefined {
  for (const row of def?.ui?.rows ?? []) for (const w of row.widgets) if (w.type === 'button' && w.bind === id) return w.label ?? id
  return undefined
}

export const useBindingsStore = defineStore('bindings', {
  state: (): BindingsState => ({ learning: null, learnError: '', listening: false, devicesSeen: [], midiOwnedHere: true }),

  getters: {
    bindings: (): ControlBinding[] => useFlowsStore().activeFlow?.bindings ?? [],
  },

  actions: {
    /** The bindings of one control (or button), for showing that it's mapped. */
    bindingsFor(nodeId: string, controlId: string): ControlBinding[] {
      return this.bindings.filter((b) => b.nodeId === nodeId && b.controlId === controlId)
    },

    /** A control that can take a binding (an action is checked with `canBindAction`). */
    canBind(nodeId: string, controlId: string): boolean {
      return !!this.controlDef(nodeId, controlId)
    },

    canBindAction(nodeId: string, actionId: string): boolean {
      const type = this.nodeType(nodeId)
      return !!type && getNodeActionIds(type).includes(actionId)
    },

    nodeType(nodeId: string): string | undefined {
      const node = useFlowsStore().activeFlow?.nodes.find((n) => n.id === nodeId)
      return node?.data?.nodeType as string | undefined
    },

    /** The control's definition when it can take a binding (dynamic controls included). */
    controlDef(nodeId: string, controlId: string): ControlDefinition | undefined {
      const node = useFlowsStore().activeFlow?.nodes.find((n) => n.id === nodeId)
      const type = node?.data?.nodeType as string | undefined
      if (!node || !type) return undefined
      const def = useNodesStore().getDefinition(type)
      const dyn = safeDynamicControls<ControlDefinition>(type, node.data?._dynamicControls)
      const c = def?.controls.find((x) => x.id === controlId) ?? dyn.find((x) => x.id === controlId)
      return c && isBindableControl(c, type) ? c : undefined
    },

    /** The Mappings panel's rows. */
    rows(): BindingRow[] {
      return this.bindings.map((b) => {
        const missing = b.action ? !this.canBindAction(b.nodeId, b.controlId) : !this.canBind(b.nodeId, b.controlId)
        return { binding: b, source: describeSource(b.source), ...this.namesOf(b), missing }
      })
    },

    /** What a target's node and control are called. */
    namesOf(t: Pick<ControlBinding, 'nodeId' | 'controlId' | 'action'>): { node: string; control: string } {
      const node = useFlowsStore().activeFlow?.nodes.find((n) => n.id === t.nodeId)
      const type = node?.data?.nodeType as string | undefined
      const def = type ? useNodesStore().getDefinition(type) : undefined
      const control = t.action ? actionLabel(def, t.controlId) : def?.controls.find((c) => c.id === t.controlId)?.label
      return { node: (node?.data?.label as string | undefined) ?? def?.name ?? 'Deleted node', control: control ?? t.controlId }
    },

    // ── Editing ────────────────────────────────────────────────────────────────

    /** Add a binding to the active flow; the same source on the same target replaces it. */
    add(target: Omit<LearnTarget, 'kind'>, source: BindingSource): ControlBinding | null {
      const flow = useFlowsStore().activeFlow
      if (!flow) return null
      const binding: ControlBinding = { id: nanoid(8), source, nodeId: target.nodeId, controlId: target.controlId }
      if (target.action) binding.action = true
      const kept = (flow.bindings ?? []).filter((b) => !(sameSource(b.source, source) && b.nodeId === target.nodeId && b.controlId === target.controlId))
      flow.bindings = [...kept, binding]
      this.changed()
      return binding
    },

    remove(id: string): void {
      const flow = useFlowsStore().activeFlow
      if (!flow?.bindings) return
      flow.bindings = flow.bindings.filter((b) => b.id !== id)
      if (!flow.bindings.length) delete flow.bindings
      this.changed()
    },

    /** Change a binding (its press mode, or the MIDI device it listens to: '' = any). */
    update(id: string, patch: { mode?: PressMode; device?: string }): void {
      const flow = useFlowsStore().activeFlow
      const b = flow?.bindings?.find((x) => x.id === id)
      if (!flow || !b) return
      const next: ControlBinding = { ...b, source: { ...b.source } }
      if (patch.mode) next.mode = patch.mode
      if (patch.device !== undefined && next.source.kind === 'midi') next.source.device = patch.device
      flow.bindings = flow.bindings!.map((x) => (x.id === id ? next : x))
      this.changed()
    },

    changed(): void {
      const flows = useFlowsStore()
      if (flows.activeFlow) {
        flows.activeFlow.dirty = true
        flows.activeFlow.updatedAt = new Date()
      }
      engine?.reset()
    },

    // ── Learning ───────────────────────────────────────────────────────────────

    /**
     * Wait for the next knob, pad or key to bind to this control. Call it from the click: Learn
     * MIDI may have to ask for MIDI access, and the browser allows that prompt only in a gesture.
     */
    learn(target: LearnTarget): void {
      this.learnError = ''
      this.learning = target
      if (target.kind === 'key') return
      getMidiAccess().then(() => this.listenMidi(), (e: Error) => {
        if (this.learning !== target) return
        this.learnError = e.message
        if (target.kind === 'any') return // a key still can
        this.learning = null
        useUIStore().notify(e.message, 'error')
      })
    },

    cancelLearn(): void {
      this.learning = null
    },

    // ── Running ────────────────────────────────────────────────────────────────

    /** Start applying bindings (once, from App). Returns a function that stops. */
    start(): () => void {
      if (started) return () => {}
      started = true
      engine = new BindingEngine({
        bindings: () => this.bindings,
        control: (nodeId, controlId) => {
          const def = this.controlDef(nodeId, controlId)
          if (!def) return undefined
          const node = useFlowsStore().activeFlow?.nodes.find((n) => n.id === nodeId)
          const override = getOverrides(nodeId)
          const value = override?.has(controlId) ? override.get(controlId) : (node?.data as Record<string, unknown> | undefined)?.[controlId] ?? def.default
          return { def, value }
        },
        hasAction: (nodeId, actionId) => this.canBindAction(nodeId, actionId),
        write: (nodeId, controlId, value) => this.write(nodeId, controlId, value),
        fire: (nodeId, actionId, gesture) => this.fire(nodeId, actionId, gesture),
      })
      const onKey = (e: KeyboardEvent) => this.onKey(e)
      window.addEventListener('keydown', onKey, true)
      window.addEventListener('keyup', onKey, true)
      // One tab applies MIDI mappings: the one used last.
      const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('latch-midi-mappings') : null
      owner = new MidiOwner(channel, () => { this.midiOwnedHere = !!owner?.mine })
      if (document.hasFocus()) owner.claim()
      else owner.start()
      this.midiOwnedHere = owner.mine
      const onFocus = () => owner?.claim()
      const onHide = () => owner?.release()
      const onShow = (e: PageTransitionEvent) => { if (e.persisted) owner?.resume() }
      window.addEventListener('focus', onFocus)
      window.addEventListener('pagehide', onHide)
      window.addEventListener('pageshow', onShow)
      // Listen to MIDI only if this page may already (never prompt on load).
      void midiAllowed().then((ok) => { if (ok && started) this.listenMidi() })
      // Or as soon as anything gets access (a MIDI In node on Play, Learn MIDI).
      const offAccess = onMidiAccess(() => { if (started) this.listenMidi() })
      // Values still resting go to the flow on Stop and before another flow becomes active.
      const stopWatch = watch(() => useRuntimeStore().isRunning, (running) => { if (!running) this.flushCommits() }, { flush: 'sync' })
      const flowWatch = watch(() => useFlowsStore().activeFlowId, () => { this.flushCommits(); this.learning = null; engine?.reset() }, { flush: 'sync' })
      return () => {
        stopWatch()
        flowWatch()
        offAccess()
        window.removeEventListener('keydown', onKey, true)
        window.removeEventListener('keyup', onKey, true)
        window.removeEventListener('focus', onFocus)
        window.removeEventListener('pagehide', onHide)
        window.removeEventListener('pageshow', onShow)
        owner?.release()
        channel?.close()
        owner = null
        midi?.close()
        midi = null
        this.listening = false
        this.flushCommits()
        engine = null
        started = false
      }
    },

    /** Listen to every MIDI input (bindings pick their device). Safe to call again. */
    listenMidi(): void {
      if (midi || !started) return
      midi = listenMidi('', (m, _at, port) => this.onMidi(m, port))
      this.listening = true
    },

    onMidi(m: MidiMessage, port: string): void {
      if (port && !this.devicesSeen.includes(port)) this.devicesSeen.push(port)
      const learning = this.learning
      if (learning && learning.kind !== 'key') {
        const source = midiSourceOf(m, port)
        if (!source) return // clock, note-offs and the like: keep waiting
        this.learning = null
        const b = this.add(learning, source)
        if (b) useUIStore().notify(`Mapped ${describeSource(b.source)}`, 'success', 2500)
        return
      }
      // Another LATCH tab (the one used last) applies the mappings: this one would only double them.
      if (owner && !owner.mine) return
      engine?.midi(m, port)
    },

    onKey(e: KeyboardEvent): void {
      if (e.repeat) return
      // Learning takes the next key wherever focus is (the control just right-clicked has it).
      const learning = this.learning
      if (!learning && isTypingTarget(e.target)) return
      if (learning) {
        if (e.type !== 'keydown') return
        if (e.code === 'Escape') { this.learning = null; e.preventDefault(); e.stopPropagation(); return }
        if (learning.kind === 'midi') return
        e.preventDefault()
        e.stopPropagation()
        const refusal = keyRefusal(e)
        if (refusal) { this.learnError = refusal; return }
        this.learning = null
        this.learnError = ''
        const label = e.key.length === 1 ? e.key.toUpperCase() : e.key
        const b = this.add(learning, { kind: 'key', code: e.code, label })
        if (b) useUIStore().notify(`Mapped ${describeSource(b.source)}`, 'success', 2500)
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (engine && engine.key(e.code, e.type === 'keydown') > 0) {
        // The key is this binding's: keep it from the editor's shortcuts.
        e.preventDefault()
        e.stopPropagation()
      }
    },

    /** A bound control moved. Playing: override now, write when it rests. Stopped: write now. */
    write(nodeId: string, controlId: string, value: unknown): void {
      const flows = useFlowsStore()
      if (!useRuntimeStore().isRunning) {
        flows.updateNodeData(nodeId, { [controlId]: value })
        return
      }
      setOverride(nodeId, controlId, value)
      const key = commitKey(nodeId, controlId)
      const t = pendingCommits.get(key)
      if (t) clearTimeout(t)
      pendingCommits.set(key, setTimeout(() => this.commit(nodeId, controlId), COMMIT_MS))
    },

    commit(nodeId: string, controlId: string): void {
      pendingCommits.delete(commitKey(nodeId, controlId))
      const o = getOverrides(nodeId)
      if (!o?.has(controlId)) return
      const value = o.get(controlId)
      clearOverride(nodeId, controlId)
      const flows = useFlowsStore()
      if (flows.activeFlow?.nodes.some((n) => n.id === nodeId)) {
        flows.updateNodeData(nodeId, { [controlId]: value })
        return
      }
      // Committed just after another flow became active: write it into the flow it belongs to.
      for (const flow of flows.flows) {
        const node = flow.nodes.find((n) => n.id === nodeId)
        if (!node) continue
        node.data = { ...node.data, [controlId]: value }
        flow.dirty = true
        flow.updatedAt = new Date()
        return
      }
    },

    /** Write every value still waiting (Stop, a flow switch). */
    flushCommits(): void {
      for (const [key, t] of [...pendingCommits]) {
        clearTimeout(t)
        const [nodeId, controlId] = key.split('\u0000')
        this.commit(nodeId, controlId)
      }
    },

    fire(nodeId: string, actionId: string, gesture = true): void {
      const type = this.nodeType(nodeId)
      const node = useFlowsStore().activeFlow?.nodes.find((n) => n.id === nodeId)
      if (!type || !node) return
      runNodeAction(type, actionId, nodeId, (node.data ?? {}) as Record<string, unknown>).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        // Browsers allow pickers, permission prompts and new windows only in a click or key press,
        // which a MIDI message isn't.
        useUIStore().notify(gesture ? message : `${message} (from MIDI: some buttons need a click or a mapped key)`, 'error')
      })
    },
  },
})
