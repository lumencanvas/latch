import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { parseColor } from '@/services/visual/fxUniforms'
import { CHANNELS, address, layoutWidth, parseLayout, writeFixture } from '@/registry/outputs/dmx-out/dmx'
import declaration from '@/registry/outputs/dmx-fixture/node'

/**
 * DMX Fixture (installations plan, 1.12.0): one or more identical fixtures by colour, dimmer and
 * position instead of channel numbers. The layout is the fixture's channel list from its manual
 * (`d r g b`, `p t d r g b w`). Fixtures chain: each takes the universe the one before made and
 * adds its own channels, and the last goes into DMX Out.
 */

const NUMBER = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

function executor(ctx: ExecutionContext): Map<string, unknown> {
  const layout = parseLayout(ctx.controls.get('layout') ?? 'r g b')
  const start = address(ctx.controls.get('address'))
  const count = Math.max(1, Math.min(CHANNELS, Math.round(NUMBER(ctx.controls.get('count'), 1))))

  const before = ctx.inputs.get('universe')
  const universe = new Uint8Array(CHANNELS)
  if (Array.isArray(before)) for (let i = 0; i < Math.min(CHANNELS, before.length); i++) universe[i] = Math.max(0, Math.min(255, Math.round(Number(before[i]) || 0)))

  const one = parseColor(ctx.inputs.get('color') ?? ctx.controls.get('color')) ?? [1, 1, 1]
  const list = ctx.inputs.get('colors')
  const colors = Array.isArray(list) ? list.map(parseColor).filter((c): c is [number, number, number] => c !== null) : []
  const width = layoutWidth(layout)
  const levels = {
    dimmer: NUMBER(ctx.inputs.get('dimmer'), 1),
    white: NUMBER(ctx.inputs.get('white'), 0),
    strobe: NUMBER(ctx.inputs.get('strobe'), 0),
    pan: NUMBER(ctx.inputs.get('pan'), 0.5),
    tilt: NUMBER(ctx.inputs.get('tilt'), 0.5),
  }
  if (width > 0) {
    for (let i = 0; i < count; i++) {
      const at = start + i * width
      if (at > CHANNELS) break
      writeFixture(universe, at, layout, { ...levels, rgb: colors.length ? colors[i % colors.length] : one })
    }
  }
  return new Map<string, unknown>([
    ['universe', Array.from(universe)],
    ['next', Math.min(CHANNELS + 1, start + count * width)],
  ])
}

export default defineNode({ ...declaration, executor })
