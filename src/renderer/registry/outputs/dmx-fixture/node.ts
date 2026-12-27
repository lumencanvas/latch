import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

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

export default defineNode({ definition })
