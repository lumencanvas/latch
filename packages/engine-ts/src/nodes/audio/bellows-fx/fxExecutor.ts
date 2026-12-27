/** What every bellows effect node runs: one insert effect on its Audio. */
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { resolveFxConfig } from '@/registry/audio/bellows-fx/fxParams'
import { runFx } from './fxManager'

/** `effects`: the bellows effects the node offers. */
export function fxExecutor(effects: readonly string[]): NodeExecutorFn {
  return (ctx: ExecutionContext) => {
    const read = (id: string) => ctx.inputs.get(id) ?? ctx.controls.get(id)
    const cfg = resolveFxConfig(effects, read)
    const audio = runFx(ctx.nodeId, cfg, ctx.inputs.get('audio') ?? null, !!ctx.connectedOutputs?.has('audio'))
    return new Map<string, unknown>([['audio', audio]])
  }
}
