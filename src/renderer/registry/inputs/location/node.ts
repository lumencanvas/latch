import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'

interface LocationWatch {
  watchId: number | null
  precise: boolean
  fix: { latitude: number; longitude: number; accuracy: number; altitude: number | null; speed: number | null } | null
  /** Fixes received so far, to fire Updated once per new fix. */
  fixes: number
  reported: number
  error: string | null
}

/** One position watch per node, cleared on Stop and when the node is deleted. */
export const locationState = defineNodeState<LocationWatch>({
  label: 'location',
  dispose: (s) => {
    if (s.watchId !== null) navigator.geolocation?.clearWatch(s.watchId)
  },
})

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

const describeError = (e: GeolocationPositionError) =>
  e.code === 1 ? 'not allowed (allow location for this site in the browser)' : e.code === 2 ? 'position unavailable' : 'timed out, still trying'

function startWatch(s: LocationWatch): void {
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined
  if (!geo) {
    s.error = 'this browser has no location'
    return
  }
  s.watchId = geo.watchPosition(
    (p) => {
      const c = p.coords
      s.fix = { latitude: c.latitude, longitude: c.longitude, accuracy: c.accuracy, altitude: c.altitude, speed: c.speed }
      s.fixes++
      s.error = null
    },
    (e) => {
      s.error = describeError(e)
    },
    { enableHighAccuracy: s.precise, maximumAge: 30000, timeout: 60000 },
  )
}

const executor = (ctx: ExecutionContext) => {
  const precise = ctx.bool('precise', false)
  let s = locationState.get(ctx.nodeId)
  if (s && s.precise !== precise) {
    // Changing Precise restarts the watch with the new setting, keeping the last fix meanwhile.
    const fix = s.fix
    locationState.delete(ctx.nodeId)
    s = undefined
    locationState.set(ctx.nodeId, (s = { watchId: null, precise, fix, fixes: 0, reported: 0, error: null }))
    startWatch(s)
  }
  if (!s) {
    locationState.set(ctx.nodeId, (s = { watchId: null, precise, fix: null, fixes: 0, reported: 0, error: null }))
    startWatch(s)
  }
  const updated = s.fixes !== s.reported
  s.reported = s.fixes
  const f = s.fix
  return new Map<string, unknown>([
    ['latitude', f?.latitude ?? 0],
    ['longitude', f?.longitude ?? 0],
    ['accuracy', f?.accuracy ?? -1],
    ['altitude', f?.altitude ?? -1],
    ['speed', f?.speed ?? -1],
    ['updated', updated ? TRIGGER : 0],
    ['status', s.error ?? (f ? 'located' : 'waiting for a position')],
  ])
}

export default defineNode({ definition, executor, requires: ['geolocation'] })
