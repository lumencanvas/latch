import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'location',
  name: 'Location',
  version: '1.0.0',
  category: 'inputs',
  description: 'Where this device is: latitude, longitude and how accurate that is.',
  icon: 'map-pin',
  platforms: ['web'],
  inputs: [],
  outputs: [
    { id: 'latitude', type: 'number', label: 'Latitude', description: 'Degrees, north positive' },
    { id: 'longitude', type: 'number', label: 'Longitude', description: 'Degrees, east positive' },
    { id: 'accuracy', type: 'number', label: 'Accuracy', description: 'Metres; the true spot is probably within this distance' },
    { id: 'altitude', type: 'number', label: 'Altitude', description: 'Metres above sea level, where the device knows it (−1 if not)' },
    { id: 'speed', type: 'number', label: 'Speed', description: 'Metres per second while moving, where the device knows it (−1 if not)' },
    { id: 'updated', type: 'trigger', label: 'Updated', description: 'Fires on each new position' },
    { id: 'status', type: 'string', label: 'Status', description: 'waiting, located, or why not' },
  ],
  controls: [
    { id: 'precise', type: 'toggle', label: 'Precise', default: false, description: 'Use GPS where there is one: more accurate, uses more battery' },
  ],
  tags: ['location', 'gps', 'geolocation', 'latitude', 'longitude', 'map', 'where', 'position', 'place'],
  info: {
    overview:
      'Reports where this device is while the flow plays. The browser asks permission the first time. Laptops place themselves from Wi-Fi to within tens or hundreds of metres; phones with Precise on use GPS. The position stays on this device. Not available in the desktop app.',
    tips: [
      'Wire Latitude and Longitude into Clock\'s matching inputs (with Sunrise & sunset on) for sun times where you are.',
      'Check Accuracy before trusting a small move: a new fix can jump by its accuracy.',
    ],
    pairsWith: ['clock', 'compare', 'map-range', 'monitor'],
  },
}

export default defineNode({ definition, requires: ['geolocation'] })
