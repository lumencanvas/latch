/**
 * The services nodes share, recorded for the native port: sunrise and sunset
 * (`services/time/sun.ts`, on suncalc) for Clock and Schedule, and Schedule's next time
 * (`services/time/schedule.ts`, cron on croner) in zones with awkward clock changes. Written to
 * `<LATCH_VECTORS>/_services/{sun,schedule}.json`; latch-nodes' `tests/services.rs` replays them.
 * Only runs with LATCH_VECTORS=<dir>.
 */
import { describe, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { createExecutionContext } from '@/engine/ExecutionEngine'
import { sunEventAt, sunTimes } from '@/services/time/sun'
import { __setWakeDepsForTest } from '@/services/time/schedule'
import schedule from '@latch/engine-ts/nodes/timing/schedule'
import { encodeValue, VECTOR_FORMAT } from '../../helpers/vectorRecorder'

const dir = process.env.LATCH_VECTORS

/**
 * Zones whose local day is far from UTC's (+12:45, -3:30, +5:45), as the local day picks which
 * sunrise; then each month of a year, the solstices of other centuries, and the ends of the
 * calendar, at every latitude (past the poles too, as a wire can send) and a spread of longitudes.
 */
const SUN_ZONES = ['UTC', 'Pacific/Chatham', 'America/St_Johns', 'Asia/Kathmandu']
const SUN_DAYS = [
  ...Array.from({ length: 12 }, (_, m) => Date.UTC(2026, m, 1 + 2 * m, 4 * m)),
  Date.UTC(1900, 5, 21, 12), Date.UTC(1950, 11, 21), Date.UTC(1999, 11, 31, 23, 59), Date.UTC(2100, 2, 20, 6), Date.UTC(1, 0, 1, 12), Date.UTC(9999, 11, 31), Date.UTC(-2000, 5, 1),
]
const SUN_LATITUDES = [-120, -90, -89.9, -80, -70, -66.56, -60, -45, -30, -15, -0.5, 0, 0.5, 15, 30, 45, 60, 66.56, 70, 80, 89.9, 90, 120]
const SUN_LONGITUDES = [-400, -180, -100.5, -0.13, 0, 77.6, 151.21, 180, 400]

describe.skipIf(!dir)('sun times', () => {
  it('writes the table', () => {
    const before = process.env.TZ
    const time = (d: Date | null) => encodeValue(d ? d.getTime() : null)
    try {
      const zones = SUN_ZONES.map((zone) => {
        process.env.TZ = zone
        // sunTimes keeps its last answer by local date and place, not zone: ask about somewhere
        // else first, so the first row isn't the last zone's.
        sunTimes(new Date(0), 1, 1)
        const rows = []
        for (const t of SUN_DAYS) {
          for (const lat of SUN_LATITUDES) {
            for (const lng of SUN_LONGITUDES) {
              const date = new Date(t)
              const hours = sunTimes(date, lat, lng)
              rows.push({
                t: encodeValue(t),
                lat: encodeValue(lat),
                lng: encodeValue(lng),
                sunrise: time(sunEventAt(date, lat, lng, 'sunrise')),
                sunset: time(sunEventAt(date, lat, lng, 'sunset')),
                hours: [encodeValue(hours.sunrise), encodeValue(hours.sunset)],
              })
            }
          }
        }
        return { zone: Intl.DateTimeFormat().resolvedOptions().timeZone, rows }
      })
      const out = path.join(dir!, '_services')
      fs.mkdirSync(out, { recursive: true })
      fs.writeFileSync(path.join(out, 'sun.json'), JSON.stringify({ format: VECTOR_FORMAT, zones }))
    } finally {
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    }
  })
})

/**
 * Zones whose clocks change awkwardly: at 02:00 and 01:00 both ways, by half an hour (Lord Howe),
 * at midnight (Santiago, where 00:00 is skipped), at +12:45 (Chatham); and two that don't change.
 */
const SCHEDULE_ZONES = ['UTC', 'America/New_York', 'Europe/London', 'Australia/Lord_Howe', 'Asia/Kathmandu', 'America/St_Johns', 'Pacific/Chatham', 'America/Santiago']
/** Times a clock change skips or repeats, midnight, weekdays and weekends; cron at those hours; sun events, one shifted a whole half day. */
const SCHEDULE_CONTROLS: Array<Record<string, unknown>> = [
  { times: '02:30' }, { times: '01:30' }, { times: '00:00' }, { times: '00:30, 23:30:15', days: 'weekdays' }, { times: '12:00', days: 'weekends' },
  { mode: 'cron', cron: '30 2 * * *' }, { mode: 'cron', cron: '0 * * * *' }, { mode: 'cron', cron: '0 0 * * *' }, { mode: 'cron', cron: '30 1 * * 0' }, { mode: 'cron', cron: '*/45 * * * * *' }, { mode: 'cron', cron: '0 0 L * *' },
  { mode: 'sun', event: 'sunset', offset: -30, latitude: 51.5, longitude: -0.13 },
  { mode: 'sun', event: 'sunrise', latitude: -33.87, longitude: 151.21, days: 'weekdays' },
  { mode: 'sun', event: 'sunrise', offset: 720, latitude: 64.15, longitude: -21.94 },
  // A place read to the metre, which the node rounds to 0.001°: on 5 July 2026 (UTC) that moves
  // sunset across a minute.
  { mode: 'sun', event: 'sunset', latitude: 66.00049, longitude: 15.00049 },
]
/** Instants in every zone: a Friday, New Year's Eve, a leap day's eve, the morning of 5 July. */
const SCHEDULE_NOWS = [Date.UTC(2026, 11, 11, 12), Date.UTC(2026, 11, 31, 23, 59, 30), Date.UTC(2028, 1, 28, 12), Date.UTC(2026, 6, 5, 6)]

describe.skipIf(!dir)('schedule in time zones', () => {
  it('writes the table', () => {
    const before = process.env.TZ
    const now = vi.spyOn(Date, 'now')
    __setWakeDepsForTest({ now: () => Date.now(), setTimeout: () => null, clearTimeout: () => {}, keepAwake: async () => () => {} })
    let id = 0
    try {
      const zones = SCHEDULE_ZONES.map((zone) => {
        process.env.TZ = zone
        // Around this zone's clock changes in 2026: before, just either side, after.
        const offset = (t: number) => new Date(t).getTimezoneOffset()
        const changes: number[] = []
        for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 3_600_000) if (offset(t) !== offset(t + 3_600_000)) changes.push(t + 3_600_000)
        const nows = [...SCHEDULE_NOWS, ...changes.flatMap((t) => [t - 3 * 3_600_000, t - 60_000, t + 60_000, t + 2 * 3_600_000])]
        const rows = nows.flatMap((t) =>
          SCHEDULE_CONTROLS.map((controls) => {
            now.mockReturnValue(t)
            const ctx = createExecutionContext({ nodeId: `schedule-${id++}`, inputs: new Map(), controls: new Map(Object.entries(controls)), definition: schedule.definition, deltaTime: 0, totalTime: 0, frameCount: 0 })
            const out = schedule.executor(ctx) as Map<string, unknown>
            return { now: encodeValue(t), controls, out: Object.fromEntries([...out].map(([k, v]) => [k, encodeValue(v)])) }
          }),
        )
        return { zone: Intl.DateTimeFormat().resolvedOptions().timeZone, rows }
      })
      const out = path.join(dir!, '_services')
      fs.mkdirSync(out, { recursive: true })
      fs.writeFileSync(path.join(out, 'schedule.json'), JSON.stringify({ format: VECTOR_FORMAT, tz: process.versions.tz, zones }))
    } finally {
      now.mockRestore()
      __setWakeDepsForTest(null)
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    }
  })
})
