/** Every built-in node's TypeScript executor, for an engine a test makes. */
import { executors } from '@latch/engine-ts'
import type { NodeExecutorFn } from '@/engine/ExecutionEngine'
import { nodeSpecs } from '@/registry/nodeRegistry'

export const builtinExecutors: Readonly<Record<string, NodeExecutorFn>> = {
  ...Object.fromEntries(Object.entries(nodeSpecs).flatMap(([type, spec]) => (spec.executor ? [[type, spec.executor]] : []))),
  ...executors,
}
