/**
 * Node actions (node parity plan, E5): named functions a node's `button` widget calls straight
 * from its click handler. Browsers allow permission prompts, pickers, fullscreen and new windows
 * only inside a user gesture, so an action runs synchronously in the click (a trigger port would
 * only be read on the next frame, outside the gesture, and never while the flow is stopped).
 * Actions come from `NodeSpec.actions` and are registered when the registry assembles; they work
 * whether or not the flow is playing. An action should make its gesture-gated call before its
 * first `await`. It may return a short message, which the button shows next to itself ("Motion
 * allowed"), so a click always visibly does something.
 */
export type NodeAction = (
  nodeId: string,
  /** The node's current control values, as the panel shows them (empty when not given). */
  controls?: Readonly<Record<string, unknown>>,
) => Promise<string | void> | string | void

const actionsByType = new Map<string, Readonly<Record<string, NodeAction>>>()

export function registerNodeActions(nodeType: string, actions: Readonly<Record<string, NodeAction>>): void {
  actionsByType.set(nodeType, actions)
}

export function getNodeActionIds(nodeType: string): string[] {
  return Object.keys(actionsByType.get(nodeType) ?? {})
}

/**
 * Run an action now, synchronously up to its first await, and return a promise that settles
 * when it finishes. Rejects for an unknown action, or with the action's own error.
 */
export function runNodeAction(
  nodeType: string,
  actionId: string,
  nodeId: string,
  controls: Readonly<Record<string, unknown>> = {},
): Promise<string | void> {
  const action = actionsByType.get(nodeType)?.[actionId]
  if (!action) return Promise.reject(new Error(`No action "${actionId}" on ${nodeType}`))
  try {
    return Promise.resolve(action(nodeId, controls))
  } catch (err) {
    return Promise.reject(err)
  }
}
