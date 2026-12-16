/**
 * The services nodes share, recorded for the native port: sunrise and sunset
 * (`services/time/sun.ts`, on suncalc) for Clock and Schedule. Written to
 * `<LATCH_VECTORS>/_services/sun.json`; latch-nodes' `tests/services.rs` replays it. Only runs with
 * LATCH_VECTORS=<dir>.
 */
import { describe, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { sunEventAt, sunTimes } from '@/services/time/sun'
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
