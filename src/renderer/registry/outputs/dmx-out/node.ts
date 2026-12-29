import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { INTERFACES } from './dmx'
import { chooseInterface } from './interface'

const definition: NodeDefinition = {
  id: 'dmx-out',
  name: 'DMX Out',
  version: '1.0.0',
  category: 'outputs',
  alsoIn: ['connectivity'],
  description: 'Lights over a USB DMX interface (ENTTEC, DMXKing): one universe of 512 channels.',
  icon: 'lightbulb',
  platforms: ['web', 'electron'],
  requires: ['serial'],
  inputs: [
    { id: 'channels', type: 'array', label: 'Channels', description: 'Levels from Start address on, or a whole universe from DMX Fixture' },
    { id: 'blackout', type: 'boolean', label: 'Blackout', description: 'While on, every channel is 0' },
  ],
  outputs: [
    { id: 'connected', type: 'boolean', label: 'Connected' },
    { id: 'universe', type: 'array', label: 'Universe', description: 'The 512 levels being sent' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'interface', type: 'select', label: 'Interface', default: 'enttec-pro', props: { options: INTERFACES } },
    { id: 'address', type: 'number', label: 'Start Address', default: 1, props: { min: 1, max: 512, step: 1 } },
    { id: 'range', type: 'select', label: 'Levels', default: '255', props: { options: [{ value: '255', label: '0–255' }, { value: '1', label: '0–1' }] } },
    { id: 'rate', type: 'number', label: 'Frames per Second', default: 40, props: { min: 1, max: 44, step: 1 }, description: 'Up to 44; Open DMX sends at most 30' },
    { id: 'blackoutOnStop', type: 'toggle', label: 'Blackout on Stop', default: true },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'choose', label: 'Choose interface…' }] },
      { widgets: [{ type: 'select', bind: 'interface', label: 'Interface' }] },
      { widgets: [{ type: 'number', bind: 'address', label: 'Start' }, { type: 'select', bind: 'range', label: 'Levels' }] },
      { widgets: [{ type: 'number', bind: 'rate', label: 'Rate' }, { type: 'toggle', bind: 'blackoutOnStop', label: 'Blackout on Stop' }] },
      { widgets: [{ type: 'readout', bind: 'connected', source: 'output', label: 'Connected' }] },
    ],
  },
  tags: ['dmx', 'dmx512', 'lighting', 'lights', 'enttec', 'dmxking', 'fixture', 'stage', 'installation', 'serial', 'usb'],
  info: {
    overview:
      'Sends one DMX universe through a USB DMX interface: an ENTTEC DMX USB Pro or a compatible one, a DMXKing ultraDMX Pro (either port), or an ENTTEC Open DMX. Press Choose interface… once; the choice lasts until the page reloads. Levels go out at the chosen rate whether or not they change, as fixtures expect, and Stop sends a blackout.',
    tips: [
      'Wire DMX Fixture nodes in a chain (Universe to Universe) into Channels to light several fixtures by colour and dimmer instead of channel numbers.',
      'A list of numbers lands from Start address on: [255, 0, 0] at address 1 is channel 1 full, 2 and 3 off.',
      'Choose Levels 0–1 to wire sliders and LFOs straight in.',
      'Chrome and Edge have Web Serial; so does the desktop app. Safari and Firefox do not.',
    ],
    pairsWith: ['dmx-fixture', 'slider', 'lfo', 'color'],
  },
}

export default defineNode({ definition, actions: { choose: chooseInterface } })
