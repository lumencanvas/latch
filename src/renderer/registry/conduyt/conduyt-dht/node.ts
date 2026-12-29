import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { BOARD_INPUT, ERROR_OUTPUT, COMMON, COMMON_TAGS } from '../shared'

const definition: NodeDefinition = {
  ...COMMON,
  id: 'conduyt-dht',
  name: 'DHT Sensor',
  description: "Reads temperature and humidity from a DHT11 or DHT22, through the board firmware's DHT module.",
  icon: 'thermometer',
  inputs: [BOARD_INPUT],
  outputs: [
    { id: 'temperature', type: 'number', label: 'Temperature (°C)' },
    { id: 'fahrenheit', type: 'number', label: 'Temperature (°F)' },
    { id: 'humidity', type: 'number', label: 'Humidity (%)' },
    { id: 'ready', type: 'boolean', label: 'Ready', description: 'A reading has arrived' },
    ERROR_OUTPUT,
  ],
  controls: [
    { id: 'pin', type: 'number', label: 'Pin', default: 2, props: { min: 0, max: 99, step: 1 } },
    { id: 'type', type: 'select', label: 'Sensor', default: 22, props: { options: [{ value: 22, label: 'DHT22 / AM2302' }, { value: 11, label: 'DHT11' }] } },
  ],
  tags: [...COMMON_TAGS, 'dht', 'dht22', 'dht11', 'temperature', 'humidity', 'weather', 'sensor', 'input'],
  info: {
    overview: "Reads a DHT temperature and humidity sensor on a CONDUYT board every 2 seconds (as often as these sensors allow). Outputs hold the last reading in between.",
    tips: ['Into OLED Text through a Format node for a little weather station.', 'Humidity into Map Range drives visuals that react to breath (breathe on the sensor).'],
    pairsWith: ['conduyt-board', 'conduyt-oled', 'format', 'map-range'],
  },
}

export default defineNode({ definition })
