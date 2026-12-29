/**
 * A node's buttons: what a press runs (`runNodeAction`), which are still at it, and what each said.
 */
import { reactive, ref } from 'vue'
import { runNodeAction } from '@/engine/nodeActions'

export function useNodeActions(node: () => { type: string; nodeId: string; values: Record<string, unknown> }) {
  const pending = reactive(new Set<string>())
  const errors = reactive<Record<string, string>>({})
  const messages = reactive<Record<string, string>>({})
  const last = ref('')

  /**
   * Call it in the click itself, with no `await` before: permission prompts, pickers, fullscreen and
   * windows need the person's own press, which lasts for that task only. It works while the flow is stopped.
   */
  function run(id: string): void {
    delete errors[id]
    delete messages[id]
    last.value = id
    pending.add(id)
    const { type, nodeId, values } = node()
    runNodeAction(type, id, nodeId, values)
      .then((message) => {
        if (typeof message === 'string' && message) messages[id] = message
      })
      .catch((err: unknown) => {
        errors[id] = err instanceof Error ? err.message : String(err)
      })
      .finally(() => pending.delete(id))
  }

  /** What the button pressed last said, if it's one of these. */
  function lastSaid(ids: string[]): { text: string; error: boolean } | null {
    const id = last.value
    if (!ids.includes(id)) return null
    if (errors[id]) return { text: errors[id], error: true }
    return messages[id] ? { text: messages[id], error: false } : null
  }

  return { pending, errors, messages, run, lastSaid }
}
