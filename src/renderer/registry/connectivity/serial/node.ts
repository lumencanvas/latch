import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { DELIVER_CONTROL } from '@/engine/inbox'

const definition: NodeDefinition = {
  id: 'serial',
  name: 'Serial Port',
  version: '1.0.0',
  category: 'connectivity',
  description: 'Serial port communication (Web Serial API)',
  icon: 'usb',
  platforms: ['web', 'electron'],
  requires: ['serial'],
  inputs: [
    { id: 'send', type: 'string', label: 'Send' },
  ],
  outputs: [
    { id: 'data', type: 'string', label: 'Raw Data' },
    { id: 'line', type: 'string', label: 'Line', description: 'The line delivered this frame (Deliver: the latest, or every line in turn)' },
    { id: 'value', type: 'number', label: 'Value' },
    { id: 'received', type: 'trigger', label: 'Received', description: 'Pulses for each line delivered (in Latest, once a frame when any arrived)' },
    { id: 'lines', type: 'array', label: 'Lines', description: 'Every complete line since the last frame, oldest first' },
    { id: 'dropped', type: 'number', label: 'Dropped', description: 'Lines lost because the queue was full (Every message)' },
    { id: 'connected', type: 'boolean', label: 'Connected' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'baudRate', type: 'select', label: 'Baud Rate', default: 9600, props: { options: [9600, 19200, 38400, 57600, 115200] } },
    { id: 'connect', type: 'toggle', label: 'Connect', default: false },
    DELIVER_CONTROL,
  ],
  tags: ['serial', 'usb', 'uart', 'arduino', 'port', 'hardware'],
  info: {
    overview: 'Communicates with hardware over a serial port using the Web Serial API. Received data is available as raw bytes, parsed lines, or a numeric value. Common uses include reading from Arduino boards, microcontrollers, and other serial peripherals.',
    tips: [
      'Select 115200 baud when working with modern Arduino boards that default to that speed.',
      'Use the Line output for line-delimited protocols like those from many sensor boards; Lines has every line that arrived since the last frame.',
      'Send text commands through the Send input to control serial devices interactively.',
    ],
    pairsWith: ['json-parse', 'expression', 'monitor', 'console', 'trigger'],
  },
}

export default defineNode({ definition })
