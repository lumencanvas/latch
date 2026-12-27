import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import declaration from '@/registry/inputs/location/node'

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

export default defineNode({ ...declaration, executor })
