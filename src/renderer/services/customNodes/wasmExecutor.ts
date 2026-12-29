/**
 * A custom node in WebAssembly (`custom-nodes/<package>/executor.wasm`), of any language: Rust
 * through `latch-node-sdk`, or anything that writes this ABI (1), which the native host
 * (native/crates/latch-custom/src/wasm.rs) speaks too:
 *
 * The module imports nothing, and exports
 * - `memory`;
 * - `latch_alloc(len: i32) -> i32`: room for `len` bytes, where the host writes the frame's context;
 * - `latch_run(ptr: i32, len: i32) -> i64`: one frame. The context is at `ptr`, `len` bytes of
 *   UTF-8 JSON: `{nodeId, inputs, controls, overrides?, connectedOutputs, deltaTime, totalTime,
 *   frameCount}` (the ExecutionContext, its maps as objects). It returns where its outputs are,
 *   `(ptr << 32) | len`: a JSON object of output port to value. Anything but an object is no outputs;
 * - optionally `latch_abi() -> i32`, which must be 1.
 *
 * Values cross as JSON.stringify writes them, typed arrays as arrays of numbers; what JSON can't
 * hold (a texture, a blob, an object of a class) arrives as `null`. Each node has its own
 * instance, so the module's memory is the node's state; it's dropped on Stop and on delete. A
 * trap is the node's error, and the next frame starts a fresh instance. (The native host also
 * stops a frame after a second; here, as for an executor.js, nothing does.)
 */
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { CompilationError } from './compiler'

/** The ABI this host speaks. */
export const WASM_ABI = 1

interface Live {
  memory: WebAssembly.Memory
  alloc: (len: number) => number
  run: (ptr: number, len: number) => bigint
}

/** Each node's instance, with the module it's of (a reloaded package has a new one). */
const instances = defineNodeState<{ module: WebAssembly.Module; live: Live }>({ label: 'customWasm' })

async function instantiate(module: WebAssembly.Module): Promise<Live> {
  const instance = await WebAssembly.instantiate(module, {})
  const ex = instance.exports
  if (!(ex.memory instanceof WebAssembly.Memory)) throw new Error('it exports no memory')
  if (typeof ex.latch_alloc !== 'function') throw new Error('it exports no latch_alloc(i32) -> i32 of the ABI\'s type')
  if (typeof ex.latch_run !== 'function') throw new Error('it exports no latch_run(i32, i32) -> i64 of the ABI\'s type')
  if (typeof ex.latch_abi === 'function') {
    const v = (ex.latch_abi as () => number)()
    if (v !== WASM_ABI) throw new Error(`it speaks ABI ${v}; this host speaks ${WASM_ABI}`)
  }
  return {
    memory: ex.memory,
    alloc: ex.latch_alloc as (len: number) => number,
    run: ex.latch_run as (ptr: number, len: number) => bigint,
  }
}

/** A value as JSON may carry it: typed arrays as arrays, what isn't data as `null`. */
export function plainValue(v: unknown): unknown {
  if (v === null || v === undefined) return v
  if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') return null
  if (typeof v !== 'object') return v
  if (ArrayBuffer.isView(v)) return v instanceof DataView ? null : Array.from(v as unknown as ArrayLike<number>)
  if (Array.isArray(v)) return v.map(plainValue)
  const proto: unknown = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return null
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, plainValue(x)]))
}

const plainMap = (m: ReadonlyMap<string, unknown>): Record<string, unknown> =>
  Object.fromEntries([...m].map(([k, v]) => [k, plainValue(v)]))

/** The frame's context as the ABI gives it (the native host writes the same keys, in this order). */
export function wasmContext(ctx: ExecutionContext): string {
  return JSON.stringify({
    nodeId: ctx.nodeId,
    inputs: plainMap(ctx.inputs),
    controls: plainMap(ctx.controls),
    ...(ctx.overrides ? { overrides: plainMap(ctx.overrides) } : {}),
    connectedOutputs: [...(ctx.connectedOutputs ?? [])],
    deltaTime: ctx.deltaTime,
    totalTime: ctx.totalTime,
    frameCount: ctx.frameCount,
  })
}

function frame(live: Live, ctx: ExecutionContext): Map<string, unknown> {
  const input = new TextEncoder().encode(wasmContext(ctx))
  const ptr = live.alloc(input.length) >>> 0
  if (ptr + input.length > live.memory.buffer.byteLength) throw new Error('latch_alloc gave room outside its memory')
  new Uint8Array(live.memory.buffer, ptr, input.length).set(input)
  const packed = BigInt.asUintN(64, live.run(ptr, input.length))
  const at = Number(packed >> 32n)
  const n = Number(packed & 0xffffffffn)
  if (at + n > live.memory.buffer.byteLength) throw new Error("latch_run's outputs are outside its memory")
  let out: unknown
  try {
    out = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(live.memory.buffer, at, n)))
  } catch (e) {
    throw new Error(`latch_run's outputs aren't JSON: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }
  return out !== null && typeof out === 'object' && !Array.isArray(out)
    ? new Map(Object.entries(out as Record<string, unknown>))
    : new Map()
}

/**
 * The executor of an executor.wasm: compiled and checked now (it imports nothing, exports the ABI,
 * and starts), each node instantiated on its first frame.
 */
export async function compileWasmExecutor(bytes: Uint8Array, nodeId: string): Promise<NodeExecutorFn> {
  let module: WebAssembly.Module
  try {
    module = await WebAssembly.compile(bytes as Uint8Array<ArrayBuffer>)
    const imports = WebAssembly.Module.imports(module)
    if (imports.length > 0) {
      throw new Error(
        `it imports ${imports[0].module}.${imports[0].name}: an executor.wasm imports nothing (build it for wasm32-unknown-unknown)`
      )
    }
    await instantiate(module)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new CompilationError(`executor.wasm for node "${nodeId}": ${message}`, error instanceof Error ? error : undefined)
  }
  const run = (live: Live, ctx: ExecutionContext) => {
    try {
      return frame(live, ctx)
    } catch (error) {
      // What a trap left isn't to be trusted: the next frame starts again.
      instances.delete(ctx.nodeId)
      throw error
    }
  }
  return (ctx) => {
    const held = instances.get(ctx.nodeId)
    if (held?.module === module) return run(held.live, ctx)
    return instantiate(module).then((live) => {
      instances.set(ctx.nodeId, { module, live })
      return run(live, ctx)
    })
  }
}
