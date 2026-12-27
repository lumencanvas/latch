import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext } from '@/engine/ExecutionEngine'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { acquireMotion, getMotion, getMotionPermission } from '@/services/input/motion'
import declaration from '@/registry/inputs/device-motion/node'

/** Per node: the sensor hold and when the last shake fired. Released on Stop and on delete. */
export const motionNodeState = defineNodeState<{ release: () => void; lastShake: number; events: number }>({
  label: 'device-motion',
  dispose: (s) => s.release(),
})

const executor = (ctx: ExecutionContext) => {
  // Start from the readings seen so far: one left over from an earlier run isn't a new shake. No
  // shake yet: the first counts however soon it comes (from 0, one in the page's first 400 ms didn't).
  const s = motionNodeState.getOrCreate(ctx.nodeId, () => ({ release: acquireMotion(), lastShake: -Infinity, events: getMotion().events }))
  const m = getMotion()
  const magnitude = Math.hypot(m.accelX, m.accelY, m.accelZ)
  const now = performance.now()
  // Only a new reading can be a shake (the last one stays in state), and one shake per 400 ms:
  // a single shake crosses the threshold for several readings in a row.
  const fresh = m.events !== s.events
  s.events = m.events
  const shake = fresh && magnitude > ctx.num('shakeThreshold', 15) && now - s.lastShake > 400
  if (shake) s.lastShake = now
  const permission = getMotionPermission()
  const status =
    permission === 'denied' ? 'not allowed (allow it in the browser settings)'
      : permission === 'unknown' ? 'tap Allow motion'
        : m.events > 0 ? 'listening' : 'waiting for motion (no sensor on this device?)'
  return new Map<string, unknown>([
    ['tiltX', m.tiltX],
    ['tiltY', m.tiltY],
    ['heading', m.heading],
    ['accelX', m.accelX],
    ['accelY', m.accelY],
    ['accelZ', m.accelZ],
    ['rotationRate', m.rotationRate],
    ['shake', shake ? TRIGGER : 0],
    ['status', status],
  ])
}

export default defineNode({ ...declaration, executor })
