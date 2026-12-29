/** This node's own scenarios for the vector grid (see tests/helpers/vectorScenarios.ts). */
import { defineVectors, type Step } from '../../../../../tests/helpers/vectorScenarios'

/** Frames at these instants (`Date.now()`), on these controls and wired inputs. */
const at = (instants: number[], controls: Record<string, unknown> = {}, inputs: Record<string, unknown> = {}): Step[] =>
  instants.map((dateNow) => ({ inputs, controls, dateNow }))

/** `n` instants `dt` ms apart from `from`. */
const every = (from: number, dt: number, n: number) => Array.from({ length: n }, (_, i) => from + i * dt)

const sun = (latitude: number, longitude: number) => ({ sun: true, latitude, longitude })

// Places for sun times: London, Svalbard (polar day and night), Sydney, Quito, the South Pole,
// both sides of the date line, and Null Island.
const PLACES: Array<[number, number]> = [[51.5, -0.13], [78.2, 15.6], [-33.87, 151.21], [-0.18, -78.47], [-90, 0], [90, 0], [-41.3, 180], [52, -180], [0, 0], [64.15, -21.94]]
const DAYS = [Date.UTC(2026, 5, 21, 9), Date.UTC(2026, 11, 21, 21), Date.UTC(2026, 2, 20, 3), Date.UTC(2026, 8, 23, 15), Date.UTC(1900, 0, 1, 12), Date.UTC(2100, 6, 4), Date.UTC(1700, 3, 1, 6), Date.UTC(3000, 10, 11, 18)]

export default defineVectors({
  sequences: [
    // The second, minute and hour turning over (with New York's spring-forward, 07:00 UTC, in it).
    at(every(Date.UTC(2026, 2, 8, 6, 59, 58, 400), 700, 6)),
    // The year, and a leap day, turning over; a date before 1970.
    at([Date.UTC(2025, 11, 31, 23, 59, 59, 500), Date.UTC(2026, 0, 1, 0, 0, 0, 499), Date.UTC(2024, 1, 29, 23, 59, 59, 999), Date.UTC(2024, 2, 1), Date.UTC(1969, 6, 20, 20, 17, 40, 1)]),
    // The same second twice: no tick.
    at([Date.UTC(2026, 11, 16, 9, 30, 15, 100), Date.UTC(2026, 11, 16, 9, 30, 15, 900), Date.UTC(2026, 11, 16, 9, 30, 16)]),
    // Sun times through the year and the centuries, per place.
    ...PLACES.map(([lat, lon]) => at(DAYS, sun(lat, lon))),
    // Wired latitude and longitude win over the controls; turning sun times off and on.
    at(DAYS.slice(0, 2), sun(0, 0), { latitude: 40.71, longitude: -74.01 }),
    [...at(DAYS.slice(0, 1), sun(51.5, -0.13)), ...at(DAYS.slice(1, 2), { sun: false, latitude: 51.5 }), ...at(DAYS.slice(2, 3), sun(51.5, -0.13))],
    // Text and out-of-range places, as a control or a wire would hand them over.
    at(DAYS.slice(0, 2), { sun: true, latitude: '59.9', longitude: '10.75' }),
    at(DAYS.slice(0, 2), { sun: 'true', latitude: 120, longitude: 400 }),
  ],
})
