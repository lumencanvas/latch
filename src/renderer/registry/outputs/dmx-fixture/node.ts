import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { parseColor } from '@/services/visual/fxUniforms'
import { CHANNELS, address, layoutWidth, parseLayout, writeFixture } from '../dmx-out/dmx'

/**
 * DMX Fixture (installations plan, 1.12.0): one or more identical fixtures by colour, dimmer and
 * position instead of channel numbers. The layout is the fixture's channel list from its manual
 * (`d r g b`, `p t d r g b w`). Fixtures chain: each takes the universe the one before made and
 * adds its own channels, and the last goes into DMX Out.
 */

const NUMBER = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

const definition: NodeDefinition = {
  id: 'dmx-fixture',
  name: 'DMX Fixture',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['data'],
  description: 'A light (or a row of the same lights) by colour and dimmer, written into a DMX universe for DMX Out.',
  icon: 'lamp',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'universe', type: 'array', label: 'Universe', description: 'The universe so far, from another DMX Fixture; empty if none' },
    { id: 'color', type: 'data', label: 'Color', description: '"#rrggbb" or [r, g, b] 0–1, for every fixture' },
    { id: 'colors', type: 'array', label: 'Colors', description: 'One colour per fixture (repeats if shorter); replaces Color' },
    { id: 'dimmer', type: 'number', label: 'Dimmer', description: '0–1', default: 1 },
    { id: 'white', type: 'number', label: 'White', description: '0–1, for a w channel' },
    { id: 'pan', type: 'number', label: 'Pan', description: '0–1' },
    { id: 'tilt', type: 'number', label: 'Tilt', description: '0–1' },
    { id: 'strobe', type: 'number', label: 'Strobe', description: '0–1, for an s channel' },
  ],
  outputs: [
    { id: 'universe', type: 'array', label: 'Universe', description: 'The universe with these fixtures in: to DMX Out or the next fixture' },
    { id: 'next', type: 'number', label: 'Next Address', description: 'The first channel after these fixtures' },
  ],
  controls: [
    { id: 'layout', type: 'text', label: 'Channels', default: 'r g b', description: 'From the manual: d dimmer, r g b w, s strobe, p t pan/tilt (P T 16-bit), a number for a fixed value, - unused' },
    { id: 'address', type: 'number', label: 'Address', default: 1, props: { min: 1, max: 512, step: 1 } },
    { id: 'count', type: 'number', label: 'Fixtures', default: 1, props: { min: 1, max: 512, step: 1 } },
    { id: 'color', type: 'color', label: 'Color', default: '#ffffff' },
  ],
  tags: ['dmx', 'fixture', 'par', 'rgb', 'rgbw', 'moving head', 'lighting', 'lights', 'patch'],
  info: {
    overview:
      "Writes one fixture, or several identical ones side by side, into a DMX universe. Type the fixture's channels as its manual lists them, for example `r g b` for an RGB par or `d r g b w` for a dimmer and RGBW one, and its address. Chain fixtures into DMX Out.",
    tips: [
      'With no d in the layout, Dimmer scales the colour, so an RGB-only fixture still dims.',
      'For an LED bar of 8 RGB cells, use `r g b` with Fixtures 8 and wire a list of 8 colours into Colors.',
      'A fixture in a mode chosen by a channel (often the first): write that value as a number, e.g. `0 r g b`.',
      'Next address is where the next fixture in a chain can start.',
    ],
    pairsWith: ['dmx-out', 'color', 'color-ramp', 'lfo'],
  },
}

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

export default defineNode({ definition, executor })
