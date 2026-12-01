/**
 * Sunrise and sunset (node parity plan, 1.3), the one adapter around `suncalc`. Times are local
 * decimal hours (18.5 = 18:30), so they compare directly with a clock's hour + minute / 60; null
 * where the sun doesn't rise or set that day (polar day or night). Cached per day and place.
 */
import { getTimes } from 'suncalc'

export interface SunTimes {
  sunrise: number | null
  sunset: number | null
}

let cacheKey = ''
let cached: SunTimes = { sunrise: null, sunset: null }

const toHours = (d: Date | null): number | null =>
  d && !Number.isNaN(d.getTime()) ? d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600 : null

export function sunTimes(date: Date, latitude: number, longitude: number): SunTimes {
  const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}|${latitude}|${longitude}`
  if (key !== cacheKey) {
    // Noon of the local day, so the result is that day's sunrise and sunset.
    const noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12)
    const t = getTimes(noon, latitude, longitude)
    cached = { sunrise: toHours(t.sunrise), sunset: toHours(t.sunset) }
    cacheKey = key
  }
  return cached
}

/** The moment of `event` on the local day of `date`, or null where the sun doesn't rise or set that day. */
export function sunEventAt(date: Date, latitude: number, longitude: number, event: 'sunrise' | 'sunset'): Date | null {
  const noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12)
  const at = getTimes(noon, latitude, longitude)[event]
  return at && !Number.isNaN(at.getTime()) ? at : null
}
