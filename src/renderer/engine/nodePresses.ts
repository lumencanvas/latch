/**
 * Buttons on a node's face that do what a trigger input does (Generate, Speak, Play…): the node's
 * action records a press, and its executor takes it on the next frame as if the trigger had fired.
 * Per node, so a press on a deleted or stopped node is dropped with it.
 */
import { defineNodeState } from './nodeState'

const presses = defineNodeState<Set<string>>({ label: 'node-presses' })

/** A button was pressed (from a node action, in the UI). */
export function press(nodeId: string, name: string): void {
  presses.getOrCreate(nodeId, () => new Set()).add(name)
}

/**
 * A press for a node that acts on it as it runs: made while the flow plays. Stopped, it isn't made (the
 * next Play would act on it). The answer is what the button says.
 */
export async function pressWhilePlaying(nodeId: string, name: string, said: string, stopped: string): Promise<string> {
  const { useRuntimeStore } = await import('@/stores/runtime')
  if (!useRuntimeStore().isRunning) return stopped
  press(nodeId, name)
  return said
}

/** The presses waiting for a node's next frame (the native port's vector recorder keeps them). */
export function pendingPresses(nodeId: string): string[] {
  return [...(presses.get(nodeId) ?? [])]
}

/** Whether `name` was pressed since the last frame; reading it clears it. */
export function takePress(nodeId: string, name: string): boolean {
  const s = presses.get(nodeId)
  if (!s?.has(name)) return false
  s.delete(name)
  return true
}

/** The nodes with a press waiting (the browser's Rust core takes its own nodes' presses). */
export function pressedNodes(): string[] {
  const out: string[] = []
  for (const [id, s] of presses.entries()) if (s.size) out.push(id)
  return out
}
