/**
 * Record motion (node parity plan 8.3): right-click a control → Record motion, move it, Stop; the
 * movement loops while the flow plays. Motions belong to the flow (`flow.motions`, saved with it).
 *
 * Playing: each frame, every motion's value goes into the runtime override layer (E12), like a
 * MIDI knob, so the store, autosave and undo aren't touched 60 times a second; the control's saved
 * value is left as it was, and comes back on Stop. Recording reads the control's live value each
 * frame (its override, else its saved value), so a drag in the panel, a MIDI knob or an agent all
 * record the same way.
 */
import { defineStore } from 'pinia'
import { watch } from 'vue'
import { nanoid } from 'nanoid'
import { useFlowsStore, type FlowState } from './flows'
import { useRuntimeStore } from './runtime'
import { useBindingsStore } from './bindings'
import { clearOverride, getOverrides, setOverride } from '@/engine/overrides'
import { defineLifecycle } from '@/engine/nodeState'
import { MotionRecorder, sampleMotion, type Motion } from '@/services/input/recordMotion'
import { useNodesStore, type ControlDefinition } from './nodes'

interface RecordingTarget { nodeId: string; controlId: string }

/** A motion with what the Mappings panel shows. */
export interface MotionRow {
  motion: Motion
  node: string
  control: string
  /** The node or control is gone, or no longer records. */
  missing: boolean
}

interface MotionsState {
  recording: RecordingTarget | null
  /** The control has moved since Record (the loop has begun). */
  recordingStarted: boolean
}

// Runtime pieces (not reactive state).
let recorder: MotionRecorder | null = null
let raf = 0
let started = false
/** The flow was running at the last frame (a start resets every loop to its top). */
let wasRunning = false
/** When each motion's loop began (seconds, performance clock); set as it starts playing. */
const origins = new Map<string, number>()
/** Controls this store is overriding now, to clear them when they stop playing. */
const playing = new Set<string>()
const key = (nodeId: string, controlId: string) => `${nodeId}\u0000${controlId}`
const now = () => performance.now() / 1000

type FlowWithMotions = FlowState

/** Controls whose movement can be recorded: numbers and switches. */
export function isRecordableControl(c: ControlDefinition): boolean {
  return ['number', 'slider', 'knob', 'float', 'toggle', 'boolean'].includes(c.type)
}
const isSwitch = (c: ControlDefinition) => c.type === 'toggle' || c.type === 'boolean'

export const useMotionsStore = defineStore('motions', {
  state: (): MotionsState => ({ recording: null, recordingStarted: false }),

  getters: {
    motions: (): Motion[] => (useFlowsStore().activeFlow as FlowWithMotions | null)?.motions ?? [],
  },

  actions: {
    motionFor(nodeId: string, controlId: string): Motion | undefined {
      return this.motions.find((m) => m.nodeId === nodeId && m.controlId === controlId)
    },

    /** The control's definition when its movement can be recorded. */
    controlDef(nodeId: string, controlId: string): ControlDefinition | undefined {
      const c = useBindingsStore().controlDef(nodeId, controlId)
      return c && isRecordableControl(c) ? c : undefined
    },

    canRecord(nodeId: string, controlId: string): boolean {
      return !!this.controlDef(nodeId, controlId)
    },

    /** The control's label, for the banner and the panel. */
    controlLabel(nodeId: string, controlId: string): string {
      return useBindingsStore().controlDef(nodeId, controlId)?.label ?? controlId
    },

    /** The Mappings panel's motion rows. */
    rows(): MotionRow[] {
      const flow = useFlowsStore().activeFlow
      const nodes = useNodesStore()
      return this.motions.map((m) => {
        const node = flow?.nodes.find((n) => n.id === m.nodeId)
        const type = node?.data?.nodeType as string | undefined
        const label = (node?.data?.label as string | undefined) ?? (type ? nodes.getDefinition(type)?.name : undefined) ?? 'Deleted node'
        return { motion: m, node: label, control: this.controlLabel(m.nodeId, m.controlId), missing: !this.canRecord(m.nodeId, m.controlId) }
      })
    },

    /** The control's live value as a number (a switch is 0 or 1). */
    value(nodeId: string, controlId: string): number | undefined {
      const def = this.controlDef(nodeId, controlId)
      if (!def) return undefined
      const node = useFlowsStore().activeFlow?.nodes.find((n) => n.id === nodeId)
      const o = getOverrides(nodeId)
      const raw = o?.has(controlId) ? o.get(controlId) : (node?.data as Record<string, unknown> | undefined)?.[controlId] ?? def.default
      if (typeof raw === 'boolean') return raw ? 1 : 0
      const n = typeof raw === 'number' ? raw : Number(raw)
      return Number.isFinite(n) ? n : undefined
    },

    /** Start recording a control; its next moves become the loop (Stop with `stopRecording`). */
    record(nodeId: string, controlId: string): boolean {
      const def = this.controlDef(nodeId, controlId)
      if (!def) return false
      this.cancelRecording()
      // Its old motion stops playing while the new one is made: let go first, so the value it starts
      // from is the control's own, and the release isn't taken for the first move.
      this.release(key(nodeId, controlId))
      const v = this.value(nodeId, controlId)
      if (v === undefined) return false
      const steps = isSwitch(def) || def.props?.step === 1 || (typeof def.props?.step === 'number' && Number.isInteger(def.props.step) && def.props.step >= 1)
      recorder = new MotionRecorder(nodeId, controlId, v, steps)
      this.recording = { nodeId, controlId }
      this.recordingStarted = false
      return true
    },

    /** Keep what was recorded (if the control moved) as the control's motion. */
    stopRecording(t = now()): Motion | null {
      const r = recorder
      const target = this.recording
      recorder = null
      this.recording = null
      this.recordingStarted = false
      if (!r || !target) return null
      const def = this.controlDef(target.nodeId, target.controlId)
      const min = typeof def?.props?.min === 'number' ? def.props.min : 0
      const max = typeof def?.props?.max === 'number' ? def.props.max : 1
      const m = r.finish(t, nanoid(8), max - min)
      if (!m) return null
      const flow = useFlowsStore().activeFlow as FlowWithMotions | null
      if (!flow) return null
      flow.motions = [...(flow.motions ?? []).filter((x) => !(x.nodeId === m.nodeId && x.controlId === m.controlId)), m]
      this.changed(flow)
      // Played on from where the recording began, so the loop carries straight on.
      origins.set(m.id, t - m.length)
      return m
    },

    cancelRecording(): void {
      recorder = null
      this.recording = null
      this.recordingStarted = false
    },

    remove(id: string): void {
      const flow = useFlowsStore().activeFlow as FlowWithMotions | null
      const m = flow?.motions?.find((x) => x.id === id)
      if (!flow || !m) return
      flow.motions = flow.motions!.filter((x) => x.id !== id)
      this.release(key(m.nodeId, m.controlId))
      origins.delete(id)
      this.changed(flow)
    },

    togglePause(id: string): void {
      const flow = useFlowsStore().activeFlow as FlowWithMotions | null
      const m = flow?.motions?.find((x) => x.id === id)
      if (!flow || !m) return
      flow.motions = flow.motions!.map((x) => (x.id === id ? { ...x, paused: !x.paused || undefined } : x))
      if (!m.paused) this.release(key(m.nodeId, m.controlId))
      else origins.delete(id) // resumes from its start
      this.changed(flow)
    },

    changed(flow: FlowWithMotions): void {
      flow.dirty = true
      flow.updatedAt = new Date()
    },

    /** Stop overriding a control (it goes back to its saved value). */
    release(k: string): void {
      if (!playing.has(k)) return
      playing.delete(k)
      const [nodeId, controlId] = k.split('\u0000')
      clearOverride(nodeId, controlId)
    },

    releaseAll(): void {
      for (const k of [...playing]) this.release(k)
      origins.clear()
    },

    /** One frame: record the control being recorded; play every motion while the flow runs. */
    frame(t = now()): void {
      if (recorder && this.recording) {
        const v = this.value(this.recording.nodeId, this.recording.controlId)
        if (v !== undefined) recorder.feed(t, v)
        if (recorder.started && !this.recordingStarted) this.recordingStarted = true
      }
      const run = useRuntimeStore().isRunning
      if (run && !wasRunning) origins.clear() // Play: every loop from its top
      wasRunning = run
      if (!run) return
      const live = new Set<string>()
      for (const m of this.motions) {
        const k = key(m.nodeId, m.controlId)
        if (m.paused || (this.recording && this.recording.nodeId === m.nodeId && this.recording.controlId === m.controlId)) continue
        const def = this.controlDef(m.nodeId, m.controlId)
        if (!def) continue
        if (!origins.has(m.id)) origins.set(m.id, t)
        const v = sampleMotion(m, t - origins.get(m.id)!)
        setOverride(m.nodeId, m.controlId, isSwitch(def) ? v >= 0.5 : v)
        playing.add(k)
        live.add(k)
      }
      for (const k of [...playing]) if (!live.has(k)) this.release(k)
    },

    /** Start recording and playing (once, from App). Returns a function that stops. */
    start(): () => void {
      if (started) return () => {}
      started = true
      // While the flow runs, the engine's frame drives this (beginFrame below), hidden page included;
      // stopped, the page's own frames do (recording a control while nothing plays).
      const loop = () => {
        if (useRuntimeStore().isStopped) this.frame()
        raf = requestAnimationFrame(loop)
      }
      raf = requestAnimationFrame(loop)
      // On Stop the controls go back to their saved values; loops start again from the top on Play.
      // Stop (not Pause) gives the controls back; a paused loop holds and carries on where it was.
      const stopWatch = watch(() => useRuntimeStore().isStopped, (stopped) => { if (stopped) this.releaseAll() }, { flush: 'sync' })
      const flowWatch = watch(() => useFlowsStore().activeFlowId, () => { this.cancelRecording(); this.releaseAll() }, { flush: 'sync' })
      return () => {
        cancelAnimationFrame(raf)
        stopWatch()
        flowWatch()
        this.cancelRecording()
        this.releaseAll()
        started = false
      }
    },
  },
})

// Played from the engine's frame, before any node reads its controls.
defineLifecycle({ label: 'motions', beginFrame: () => { if (started) useMotionsStore().frame() } })

export function __resetMotionsForTest(): void {
  recorder = null
  started = false
  wasRunning = false
  origins.clear()
  playing.clear()
}
