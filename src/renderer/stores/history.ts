import { defineStore } from 'pinia'
import { markRaw, type Raw } from 'vue'
import type { Node, Edge } from '@vue-flow/core'

export interface FlowSnapshot {
  // Type-level Raw<> (see FlowState in stores/flows.ts): keeps ref()/Pinia UnwrapRef from
  // recursing into Vue Flow's generics (TS2589 on Vue >= 3.5.4x).
  nodes: Raw<Node>[]
  edges: Raw<Edge>[]
  timestamp: number
}

/**
 * Snapshots are immutable deep copies, so they are stored `markRaw`: Vue doesn't deep-proxy
 * large node arrays, and the `Raw<>` type stops Pinia's UnwrapRef from recursing into Vue
 * Flow's Node/Edge generics (TS2589 "excessively deep" on Vue >= 3.5.4x).
 */
export interface HistoryEntry {
  flowId: string
  before: Raw<FlowSnapshot>
  after: Raw<FlowSnapshot>
  description: string
}

interface HistoryState {
  // Per-flow history stacks
  undoStacks: Map<string, HistoryEntry[]>
  redoStacks: Map<string, HistoryEntry[]>
  maxHistorySize: number
  // Track if we're currently undoing/redoing to prevent recording those changes
  isUndoingOrRedoing: boolean
}

export const useHistoryStore = defineStore('history', {
  state: (): HistoryState => ({
    undoStacks: new Map(),
    redoStacks: new Map(),
    maxHistorySize: 20,
    isUndoingOrRedoing: false,
  }),

  getters: {
    canUndo: (state) => (flowId: string): boolean => {
      const stack = state.undoStacks.get(flowId)
      return stack ? stack.length > 0 : false
    },

    canRedo: (state) => (flowId: string): boolean => {
      const stack = state.redoStacks.get(flowId)
      return stack ? stack.length > 0 : false
    },

    undoStackSize: (state) => (flowId: string): number => {
      return state.undoStacks.get(flowId)?.length ?? 0
    },

    redoStackSize: (state) => (flowId: string): number => {
      return state.redoStacks.get(flowId)?.length ?? 0
    },

    lastUndoDescription: (state) => (flowId: string): string | null => {
      const stack = state.undoStacks.get(flowId)
      if (!stack || stack.length === 0) return null
      return stack[stack.length - 1].description
    },

    lastRedoDescription: (state) => (flowId: string): string | null => {
      const stack = state.redoStacks.get(flowId)
      if (!stack || stack.length === 0) return null
      return stack[stack.length - 1].description
    },
  },

  actions: {
    /**
     * Record a state change for undo/redo
     */
    recordChange(
      flowId: string,
      before: FlowSnapshot,
      after: FlowSnapshot,
      description: string
    ) {
      // Don't record if we're currently undoing/redoing
      if (this.isUndoingOrRedoing) return

      // Get or create undo stack
      let undoStack = this.undoStacks.get(flowId)
      if (!undoStack) {
        undoStack = []
        this.undoStacks.set(flowId, undoStack)
      }

      // Add entry
      const entry: HistoryEntry = {
        flowId,
        before: markRaw(before),
        after: markRaw(after),
        description,
      }
      undoStack.push(entry)

      // Trim if exceeds max size
      if (undoStack.length > this.maxHistorySize) {
        undoStack.splice(0, undoStack.length - this.maxHistorySize) // also after the limit drops
      }

      // Clear redo stack on new change
      this.redoStacks.set(flowId, [])
    },

    /**
     * Undo the last change and return the state to restore
     */
    undo(flowId: string): FlowSnapshot | null {
      return this.undoEntry(flowId)?.before ?? null
    },

    /** Undo's step: the entry taken off the undo stack (and put on the redo stack), or null. */
    undoEntry(flowId: string): HistoryEntry | null {
      const undoStack = this.undoStacks.get(flowId)
      if (!undoStack || undoStack.length === 0) return null

      const entry = undoStack.pop()!

      // Add to redo stack
      let redoStack = this.redoStacks.get(flowId)
      if (!redoStack) {
        redoStack = []
        this.redoStacks.set(flowId, redoStack)
      }
      redoStack.push(entry)

      return entry
    },

    /**
     * Redo the last undone change and return the state to restore
     */
    redo(flowId: string): FlowSnapshot | null {
      return this.redoEntry(flowId)?.after ?? null
    },

    /** Redo's step: the entry taken off the redo stack (and put back on the undo stack), or null. */
    redoEntry(flowId: string): HistoryEntry | null {
      const redoStack = this.redoStacks.get(flowId)
      if (!redoStack || redoStack.length === 0) return null

      const entry = redoStack.pop()!

      // Add back to undo stack
      let undoStack = this.undoStacks.get(flowId)
      if (!undoStack) {
        undoStack = []
        this.undoStacks.set(flowId, undoStack)
      }
      undoStack.push(entry)

      return entry
    },

    /**
     * Set the undo/redo flag
     */
    setUndoingOrRedoing(value: boolean) {
      this.isUndoingOrRedoing = value
    },

    /**
     * Clear history for a specific flow
     */
    clearHistory(flowId: string) {
      this.undoStacks.delete(flowId)
      this.redoStacks.delete(flowId)
    },

    /**
     * Clear all history
     */
    clearAllHistory() {
      this.undoStacks.clear()
      this.redoStacks.clear()
    },
  },
})

/**
 * Create a snapshot of the current flow state
 */
export function createSnapshot(nodes: Node[], edges: Edge[]): FlowSnapshot {
  return {
    nodes: JSON.parse(JSON.stringify(nodes)),
    edges: JSON.parse(JSON.stringify(edges)),
    timestamp: Date.now(),
  }
}

type Item = { id: string } & Record<string, unknown>
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)))
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** `item` with each field that differs between `from` and `to` set as in `to` (a node's data key by key). */
function stepFields(item: Item, from: Item, to: Item): Item {
  const out: Item = { ...item }
  for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (k === 'id') continue
    if (k === 'data' && isRecord(from.data) && isRecord(to.data)) {
      const data: Record<string, unknown> = { ...(isRecord(item.data) ? item.data : {}) }
      for (const dk of new Set([...Object.keys(from.data), ...Object.keys(to.data)])) {
        if (same(from.data[dk], to.data[dk])) continue
        if (dk in to.data) data[dk] = copy(to.data[dk])
        else delete data[dk]
      }
      out.data = data
    } else if (!same(from[k], to[k])) {
      if (k in to) out[k] = copy(to[k])
      else delete out[k]
    }
  }
  return out
}

/**
 * The list as it is now, with only the step from `from` to `to` applied: what the step removes goes,
 * what it adds comes back (after the item it followed), what it changes changes field by field.
 * Anything else, changed since or never recorded, stays as it is.
 */
function stepList(current: readonly Item[], from: readonly Item[], to: readonly Item[]): Item[] {
  const fromById = new Map(from.map((x) => [x.id, x]))
  const toById = new Map(to.map((x) => [x.id, x]))
  const out: Item[] = []
  for (const item of current) {
    const f = fromById.get(item.id)
    const t = toById.get(item.id)
    if (f && !t) continue
    out.push(f && t && !same(f, t) ? stepFields(item, f, t) : item)
  }
  to.forEach((t, i) => {
    if (fromById.has(t.id) || out.some((x) => x.id === t.id)) return
    let at = 0
    for (let j = i - 1; j >= 0; j--) {
      const k = out.findIndex((x) => x.id === to[j].id)
      if (k !== -1) { at = k + 1; break }
    }
    out.splice(at, 0, copy(t))
  })
  return out
}

/**
 * Apply one recorded step (undo: after → before; redo: before → after) to the flow as it is now,
 * changing only what the step changed: edits since then that history never recorded (a scene
 * recall, an engine write-back, a control moved by MIDI) are kept. A node removed since isn't
 * brought back, and no wire is left without both its ends.
 */
export function applyStep(nodes: readonly Node[], edges: readonly Edge[], from: FlowSnapshot, to: FlowSnapshot): { nodes: Node[]; edges: Edge[] } {
  const nextNodes = stepList(copy(nodes) as unknown as Item[], from.nodes as unknown as Item[], to.nodes as unknown as Item[]) as unknown as Node[]
  const ids = new Set(nextNodes.map((n) => n.id))
  const nextEdges = (stepList(copy(edges) as unknown as Item[], from.edges as unknown as Item[], to.edges as unknown as Item[]) as unknown as Edge[])
    .filter((e) => ids.has(e.source) && ids.has(e.target))
  return { nodes: nextNodes, edges: nextEdges }
}
