import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { boardPort, openBoard, toColors, type Board } from '@/services/hardware/conduyt'
import declaration from '@/registry/conduyt/conduyt-board/node'

/** Per node: the open connection (closed on Stop and delete; the chosen port stays for the session). */
export const conduytState = defineNodeState<{ board: Board | null; port: object | undefined; baud: number; erroredAt: number }>({
  label: 'conduyt-board',
  dispose: (s) => { void s.board?.close() },
})

const executor = (ctx: ExecutionContext) => {
  const s = conduytState.getOrCreate(ctx.nodeId, () => ({ board: null, port: undefined, baud: 0, erroredAt: 0 }))
  const baud = Number(ctx.controls.get('baudRate') ?? 115200) || 115200
  const port = boardPort(ctx.nodeId)
  if (s.board && (s.baud !== baud || (port && s.port !== port))) {
    void s.board.close() // the reopen below waits for this close to finish
    s.board = null
  }
  // A failed connection (unplugged, wrong firmware or baud) is tried again every few seconds.
  if (s.board?.status === 'error') {
    if (!s.erroredAt) s.erroredAt = performance.now()
    else if (performance.now() - s.erroredAt > 3000) {
      void s.board.close()
      s.board = null
      s.erroredAt = 0
    }
  }
  if (!s.board && port) {
    s.baud = baud
    s.port = port
    s.board = openBoard(ctx.nodeId, baud)
  }
  const b = s.board
  const legacy = ctx.bool('legacyPins', false)
  if (b?.status === 'connected' && legacy) {
    const out = ctx.inputs.get('out')
    if (out !== undefined) b.setOutput(Math.round(ctx.num('outPin', 13)), ctx.str('outMode', 'digital') === 'pwm' ? 'pwm' : 'digital', typeof out === 'boolean' ? (out ? 1 : 0) : Number(out) || 0)
    const inMode = ctx.str('inMode', 'analog')
    b.setInput(ctx.str('inPin', 'A0').trim(), inMode === 'digital' ? 'digital' : inMode === 'pullup' ? 'pullup' : 'analog')
    const servoPin = Math.round(ctx.num('servoPin', -1))
    if (servoPin >= 0 || ctx.inputs.has('angle')) b.setServo(servoPin, ctx.num('angle', 90))
    const colors = ctx.inputs.get('colors')
    if (colors !== undefined) b.setPixels({ pin: Math.round(ctx.num('pixelPin', -1)), count: Math.round(ctx.num('pixelCount', 8)) }, toColors(colors))
  } else if (b?.status === 'connected') {
    b.unwatch('legacy') // Built-in pins turned off: stop reading the pin
  }
  const raw = b?.input ?? null
  const analog = ctx.str('inMode', 'analog') === 'analog'
  return new Map<string, unknown>([
    ['device', b?.status === 'connected' ? b : null],
    ['datastreams', b?.datastreams.map((d) => d.name) ?? []],
    ['in', raw ?? 0],
    ['inNorm', raw === null ? 0 : analog ? Math.max(0, Math.min(1, raw / 1023)) : raw ? 1 : 0],
    ['connected', b?.status === 'connected'],
    ['board', b?.status === 'connected' ? b.firmware || 'connected' : b?.status === 'connecting' ? 'connecting…' : port ? 'not connected' : 'choose a board'],
    ['modules', b?.modules ?? []],
    ['error', b?.error ?? ''],
  ])
}

export default defineNode({ ...declaration, executor })
